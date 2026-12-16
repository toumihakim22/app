import { randomInt, randomUUID } from "node:crypto";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { getDb, schema } from "../db";
import type { Locale, SignupPayload } from "../db/schema";
import { createSession, endOtherSessions, forgetOtherDevices, openSession, type User } from "../auth";
import { EmailError, sendEmail } from "../email";
import { logActivity } from "../events";
import { badRequest, forbidden } from "../http";
import { newId } from "../ids";
import { OAuthError, type OAuthIdentity, type OAuthMode, type OAuthRole } from "../oauth";
import { hashPassword, verifyPassword } from "../password";
import { rateLimit } from "../rate-limit";
import { EMAIL_SOURCE, afterResponse, captureError } from "../monitoring";
import { mailboxKey, strongEnough, WEAK_NEW_PASSWORD, WEAK_PASSWORD } from "../rules";
import { getSettings } from "../settings";
import { recordConsent } from "./consent";
import { CONSENT_VERSION } from "../legal";
import { referralFields } from "./referrals";
import { BRAND_NAME } from "../../brand";
import { hashCode, sameHash } from "../codes";

const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;
// Empreinte factice : le mot de passe est toujours haché, même sans compte ou sans mot de passe (même durée de réponse).
const DUMMY_HASH = "scrypt$AAAAAAAAAAAAAAAAAAAAAA==$AAAA";
export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/**
 * Limites des codes envoyés à une boîte mail (mailboxKey), toutes demandes confondues : un par minute (double clic,
 * « Renvoyer le code » répété : message dédié) et 5 par heure. Comptées juste avant l'envoi ; pour le mot de passe
 * oublié, avant de savoir si le compte existe (même réponse dans les deux cas).
 */
async function limitCodes(email: string) {
  await rateLimit("codeResend", mailboxKey(email));
  await rateLimit("emailCode", mailboxKey(email));
}

/** « 10 minutes » en arabe : duel, pluriel de 3 à 10, singulier au-delà. */
const arMinutes = (n: number) => (n === 1 ? "دقيقة واحدة" : n === 2 ? "دقيقتين" : n <= 10 ? `${n} دقائق` : `${n} دقيقة`);
/**
 * Email d'un code dans la langue de l'interface de la personne (constat I4 de l'audit final : les codes partaient en
 * français pour tout le monde). Langue envoyée avec la demande ; pour le mot de passe oublié, à défaut, celle du compte.
 * exists : email envoyé, à la place du code, quand on s'inscrit avec une adresse qui a déjà un compte (requestSignup).
 */
export const CODE_EMAIL: Record<Locale, { signup: string; reset: string; text: (code: string, minutes: number) => string; exists: string; existsText: string }> = {
  fr: {
    signup: `Votre code de vérification ${BRAND_NAME}`,
    reset: `Réinitialisation de votre mot de passe ${BRAND_NAME}`,
    text: (code, minutes) => `Votre code : ${code}\n\nIl expire dans ${minutes} minutes. Si vous n'êtes pas à l'origine de cette demande, ignorez cet email.`,
    exists: `Vous avez déjà un compte ${BRAND_NAME}`,
    existsText: `Quelqu'un a demandé à créer un compte ${BRAND_NAME} avec cette adresse email, mais elle a déjà un compte.\n\nSi c'est vous, connectez-vous avec cette adresse. Mot de passe perdu : choisissez « Mot de passe oublié » sur la page de connexion. Compte créé avec Google, Apple ou Discord : utilisez le même bouton.\n\nSi vous n'êtes pas à l'origine de cette demande, ignorez cet email : votre compte n'a pas changé.`,
  },
  en: {
    signup: `Your ${BRAND_NAME} verification code`,
    reset: `Reset your ${BRAND_NAME} password`,
    text: (code, minutes) => `Your code: ${code}\n\nIt expires in ${minutes} minutes. If you did not make this request, you can ignore this email.`,
    exists: `You already have a ${BRAND_NAME} account`,
    existsText: `Someone asked to create a ${BRAND_NAME} account with this email address, but it already has an account.\n\nIf it was you, log in with this address. Lost your password? Choose “Forgot password” on the login page. Account created with Google, Apple or Discord? Use the same button.\n\nIf you did not make this request, you can ignore this email: your account has not changed.`,
  },
  ar: {
    signup: `رمز التحقق الخاص بك على ${BRAND_NAME}`,
    reset: `إعادة تعيين كلمة المرور على ${BRAND_NAME}`,
    text: (code, minutes) => `رمزك: ${code}\n\nتنتهي صلاحيته بعد ${arMinutes(minutes)}. إذا لم تطلب هذا الرمز، فتجاهل هذه الرسالة.`,
    exists: `لديك حساب بالفعل على ${BRAND_NAME}`,
    existsText: `طلب أحدهم إنشاء حساب على ${BRAND_NAME} بهذا البريد الإلكتروني، لكنّ هذا البريد مرتبط بحساب موجود بالفعل.\n\nإذا كنت أنت، فسجّل الدخول بهذا البريد. نسيت كلمة المرور؟ اختر «نسيت كلمة المرور» في صفحة تسجيل الدخول. أنشأت حسابك عبر Google أو Apple أو Discord؟ استخدم الزر نفسه.\n\nإذا لم تطلب ذلك، فتجاهل هذه الرسالة: لم يتغيّر شيء في حسابك.`,
  },
};

/** En développement sans service d'email, le code revient à l'interface pour tester sans boîte mail (issueCode). */
const codesOnScreen = () => process.env.NODE_ENV !== "production" && !process.env.RESEND_API_KEY;

/**
 * Code enregistré puis envoyé par email. Email non parti : le code jamais reçu est effacé (« Code expiré, demandez-en un
 * nouveau ») et l'échec est suivi (GET /api/health), sans l'adresse ni le contenu de l'email. Inscription : l'erreur
 * remonte (503 « L'email n'a pas pu être envoyé ») au lieu d'un faux succès. Mot de passe oublié (`discreet`) : l'email
 * part après la réponse et un échec ne remonte pas, pour que ni la réponse ni sa durée ne révèlent qu'un compte existe
 * (constat M6 de l'audit : un 503 n'arrivait qu'aux adresses inscrites) ; la page dit « Si un compte existe… ».
 * Inscription d'une adresse qui a déjà un compte (`taken`) : le code est enregistré comme pour une nouvelle adresse mais
 * jamais envoyé ; l'email dit à son titulaire qu'il a déjà un compte. Le même travail est fait dans les deux cas.
 */
async function issueCode(email: string, purpose: "signup" | "reset", payload: SignupPayload | null, locale: Locale = "fr",
  { discreet = false, taken = false, minutes = CODE_MINUTES, mail }: { discreet?: boolean; taken?: boolean; minutes?: number; mail?: (code: string) => [string, string] } = {}) {
  const db = await getDb();
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const values = { email, purpose, codeHash: hashCode(email, purpose, code), payload, attempts: 0, expiresAt: new Date(Date.now() + minutes * 60_000) };
  const where = and(eq(schema.emailCodes.email, email), eq(schema.emailCodes.purpose, purpose), eq(schema.emailCodes.codeHash, values.codeHash));
  await db.insert(schema.emailCodes).values(values).onConflictDoUpdate({ target: [schema.emailCodes.email, schema.emailCodes.purpose], set: values });
  const texts = CODE_EMAIL[locale] ?? CODE_EMAIL.fr;
  const [subject, text] = mail ? mail(code) : taken ? [texts.exists, texts.existsText] : [texts[purpose], texts.text(code, minutes)];
  const send = async () => {
    try {
      await sendEmail(email, subject, text, { idempotencyKey: `code-${randomUUID()}` });
    } catch (err) {
      await captureError(EMAIL_SOURCE, err instanceof EmailError ? new Error(err.detail) : err);
      await db.delete(schema.emailCodes).where(where);
      if (!discreet) throw err;
    }
  };
  if (discreet) await afterResponse(send);
  else await send();
  // En développement uniquement, le code est renvoyé à l'interface pour pouvoir tester sans boîte mail.
  return codesOnScreen() && !taken ? code : undefined;
}

/**
 * Consomme un code, sans course possible entre deux requêtes simultanées (constat de l'audit du 14 décembre) :
 * 1. l'essai est compté d'abord, en une seule requête (attempts + 1 tant que le code vit et que la limite n'est pas
 *    atteinte) : des essais envoyés en même temps ne peuvent pas dépasser MAX_ATTEMPTS ;
 * 2. un bon code est ensuite effacé par une requête qui exige la même empreinte : si deux requêtes arrivent avec le bon
 *    code, une seule l'efface et passe, l'autre reçoit « Code expiré ».
 * L'empreinte est un HMAC (lib/server/codes.ts), comparé à temps constant.
 */
async function consumeCode(email: string, purpose: "signup" | "reset", code: string) {
  const db = await getDb();
  const T = schema.emailCodes;
  const where = and(eq(T.email, email), eq(T.purpose, purpose));
  const [row] = await db.update(T).set({ attempts: sql`${T.attempts} + 1` })
    .where(and(where, lt(T.attempts, MAX_ATTEMPTS), gt(T.expiresAt, new Date()))).returning();
  if (!row) {
    const [left] = await db.select({ attempts: T.attempts, expiresAt: T.expiresAt }).from(T).where(where);
    if (left && left.expiresAt > new Date() && left.attempts >= MAX_ATTEMPTS) throw badRequest("Trop d'essais, demandez un nouveau code");
    throw badRequest("Code expiré, demandez-en un nouveau");
  }
  if (!sameHash(row.codeHash, hashCode(email, purpose, code))) throw badRequest("Code incorrect");
  const [consumed] = await db.delete(T).where(and(where, eq(T.codeHash, row.codeHash))).returning();
  if (!consumed) throw badRequest("Code expiré, demandez-en un nouveau");
  return consumed;
}

async function emailTaken(email: string) {
  const db = await getDb();
  const [row] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email));
  return Boolean(row);
}

/**
 * ref : code de parrainage du lien d'inscription, gardé avec la demande et vérifié à la création du compte (verifySignup).
 * Conditions acceptées et âge minimum attesté (cases obligatoires, signupSchema) : gardés avec la demande, avec l'âge
 * minimum du moment et la langue de l'interface, puis enregistrés à la création du compte (table consents).
 * Adresse qui a déjà un compte (fin du constat M6 de l'audit) : même réponse, mêmes limites, même erreur si l'email ne
 * part pas et même travail (empreinte du mot de passe, code enregistré, email envoyé avant la réponse) que pour une
 * nouvelle adresse ; son titulaire reçoit, à la place du code, un email qui lui dit comment se connecter (issueCode,
 * taken), dans la langue de l'interface ou, à défaut, celle de son compte. En développement, où le code s'affiche à
 * l'écran, le message « Un compte existe déjà avec cet email » reste : il n'y a rien à protéger.
 */
export async function requestSignup(input: { role: "clipper" | "agence"; name: string; contact?: string; email: string; country: string; password: string; ref?: string; locale?: Locale }) {
  const settings = await getSettings();
  if (!settings.signupsOpen || settings.maintenance) throw forbidden("Les inscriptions sont momentanément fermées");
  const email = normalizeEmail(input.email);
  if (!strongEnough(input.password)) throw badRequest(WEAK_PASSWORD);
  const [holder] = await (await getDb()).select({ locale: schema.users.locale }).from(schema.users).where(eq(schema.users.email, email));
  if (holder && codesOnScreen()) throw badRequest("Un compte existe déjà avec cet email");
  const payload: SignupPayload = { role: input.role, name: input.name.trim(), contact: input.contact?.trim() || null, country: input.country, passwordHash: await hashPassword(input.password), ref: input.role === "clipper" ? input.ref ?? null : null,
    consent: { version: CONSENT_VERSION, minAge: settings.minAge, at: new Date().toISOString(), locale: input.locale ?? "fr" } };
  await limitCodes(email);
  const devCode = await issueCode(email, "signup", payload, input.locale ?? holder?.locale, { taken: Boolean(holder) });
  return { email, devCode };
}

export async function verifySignup(emailInput: string, code: string) {
  const email = normalizeEmail(emailInput);
  const row = await consumeCode(email, "signup", code);
  const p = row.payload as SignupPayload;
  if (await emailTaken(email)) throw badRequest("Un compte existe déjà avec cet email");
  const db = await getDb();
  const id = newId();
  await db.transaction(async (tx) => {
    // Clipper : son code de parrainage, et son parrain si le code du lien est valable (sinon ignoré, comme le code d'un
    // compte de la même boîte mail).
    const referral = await referralFields(tx, { id, role: p.role, email }, p.ref);
    // Clipper : profil « en attente d'examen » par l'équipe dès sa création, sans rien bloquer (lib/server/clipper-review.ts).
    await tx.insert(schema.users).values({ id, role: p.role, email, passwordHash: p.passwordHash, name: p.name, contact: p.contact, country: p.country, verification: p.role === "clipper" ? "pending" : "none", ...referral });
    // Demande faite avant l'enregistrement des acceptations (sans consent) : l'écran des conditions les demandera.
    if (p.consent) await recordConsent(tx, id, { method: "inscription", version: p.consent.version, minAge: p.consent.minAge, locale: p.consent.locale, at: new Date(p.consent.at) });
    await logActivity(tx, p.role === "agence" ? "🏢" : "👤", `${p.name} s'est inscrit${p.role === "agence" ? " (agence)" : ""}.`);
  });
  await createSession(id);
  return id;
}

export async function login(emailInput: string, password: string) {
  const db = await getDb();
  const email = normalizeEmail(emailInput);
  const [user] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  // On vérifie un mot de passe même si le compte n'existe pas, pour ne pas révéler les emails inscrits.
  // Un compte créé avec Google, Apple ou Discord n'a pas de mot de passe (empreinte vide) tant qu'il n'en a pas défini.
  const ok = await verifyPassword(password, user?.passwordHash || DUMMY_HASH);
  if (!user || !user.passwordHash || !ok) throw badRequest("Email ou mot de passe incorrect");
  if (user.status === "Suspendu") throw forbidden("Votre compte est suspendu. Contactez le support.");
  const settings = await getSettings();
  if (settings.maintenance && user.role !== "admin") throw forbidden(`${BRAND_NAME} est en maintenance, réessayez plus tard`);
  await openSession(user);
  return user;
}

/**
 * Connexion avec Google, Apple ou Discord (identité vérifiée par lib/server/oauth.ts) :
 * 1. compte déjà relié à ce compte du fournisseur ;
 * 2. sinon compte LOOP de la même adresse email (vérifiée par le fournisseur), relié au passage ;
 * 3. sinon, en mode inscription, nouveau compte sans mot de passe avec le rôle choisi (il pourra en définir un dans Paramètres).
 * Mêmes règles que la connexion par mot de passe (suspension, maintenance) et que l'inscription (inscriptions fermées).
 * Les administrateurs se connectent uniquement avec leur mot de passe. ref : code de parrainage gardé dans le cookie du
 * parcours, pris en compte seulement à la création d'un compte clipper (comme l'inscription par email).
 */
export async function oauthSignIn(identity: OAuthIdentity, mode: OAuthMode, role: OAuthRole, ref?: string | null): Promise<User> {
  const db = await getDb();
  const settings = await getSettings();
  const email = normalizeEmail(identity.email);
  const A = schema.oauthAccounts;
  const [linked] = await db.select({ user: schema.users }).from(A).innerJoin(schema.users, eq(A.userId, schema.users.id))
    .where(and(eq(A.provider, identity.provider), eq(A.subject, identity.subject)));
  let user: User | undefined = linked?.user ?? (await db.select().from(schema.users).where(eq(schema.users.email, email)))[0];
  if (user) {
    if (user.role === "admin") throw new OAuthError("admin");
    if (user.status === "Suspendu") throw new OAuthError("suspended");
    if (settings.maintenance) throw new OAuthError("maintenance");
    if (!linked) await db.insert(A).values({ provider: identity.provider, subject: identity.subject, userId: user.id, email }).onConflictDoNothing();
  } else {
    if (mode === "login") throw new OAuthError("no_account");
    if (settings.maintenance) throw new OAuthError("maintenance");
    if (!settings.signupsOpen) throw new OAuthError("signups_closed");
    const name = (identity.name.trim() || email.split("@")[0]).slice(0, 80);
    const id = newId();
    user = await db.transaction(async (tx) => {
      const referral = await referralFields(tx, { id, role, email }, ref);
      const [created] = await tx.insert(schema.users).values({ id, role, email, passwordHash: "", name, country: "Algérie", verification: role === "clipper" ? "pending" : "none", ...referral }).returning();
      await tx.insert(A).values({ provider: identity.provider, subject: identity.subject, userId: id, email });
      await logActivity(tx, role === "agence" ? "🏢" : "👤", `${name} s'est inscrit${role === "agence" ? " (agence)" : ""}.`);
      return created;
    });
  }
  await createSession(user.id);
  return user;
}

/**
 * Invitation dans l'équipe (services/team.ts) : un code « mot de passe oublié » valable `minutes`, envoyé avec le texte
 * de l'invitation (mail : objet et texte, le code en paramètre). Le membre choisit son mot de passe avec ce code (POST
 * /api/auth/reset), comme après « Mot de passe oublié ? », qui lui en donne un nouveau si celui-ci a expiré. Mêmes
 * limites par boîte mail que les autres codes. Email non parti : code effacé et erreur (EmailError). En développement
 * sans service d'email, le code est renvoyé (comme pour l'inscription).
 */
export async function issueInvitation(email: string, locale: Locale, minutes: number, mail: (code: string) => [string, string]) {
  await limitCodes(email);
  return issueCode(email, "reset", null, locale, { minutes, mail });
}

/** locale : langue de l'interface (email du code) ; à défaut, la langue mémorisée sur le compte. */
export async function requestPasswordReset(emailInput: string, locale?: Locale) {
  const email = normalizeEmail(emailInput);
  // Réponse identique que le compte existe ou non : les limites des codes de la boîte mail sont comptées avant de le
  // savoir, et l'email part après la réponse sans que son échec la change (issueCode, discreet).
  await limitCodes(email);
  const [user] = await (await getDb()).select({ locale: schema.users.locale }).from(schema.users).where(eq(schema.users.email, email));
  if (!user) return { devCode: undefined };
  return { devCode: await issueCode(email, "reset", null, locale ?? user.locale, { discreet: true }) };
}

export async function resetPassword(emailInput: string, code: string, password: string) {
  const email = normalizeEmail(emailInput);
  if (!strongEnough(password)) throw badRequest(WEAK_PASSWORD);
  await consumeCode(email, "reset", code);
  const db = await getDb();
  const [user] = await db.update(schema.users).set({ passwordHash: await hashPassword(password) }).where(eq(schema.users.email, email)).returning();
  await db.delete(schema.sessions).where(eq(schema.sessions.userId, user.id));
  await forgetOtherDevices(user.id);
  // Compte de l'équipe : session en attente du code de la double authentification, comme après la connexion.
  await openSession(user);
  return user;
}

/**
 * Changement de mot de passe depuis les paramètres. `current` est exigé si le compte a déjà un mot de passe ;
 * un compte créé avec Google, Apple ou Discord définit ainsi son premier mot de passe.
 * Les sessions ouvertes sur les autres appareils sont fermées ; celle-ci reste ouverte.
 */
export async function changePassword(userId: string, current: string, next: string) {
  const db = await getDb();
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
  if (user.passwordHash && !(await verifyPassword(current, user.passwordHash))) throw badRequest("Mot de passe actuel incorrect");
  if (!strongEnough(next)) throw badRequest(WEAK_NEW_PASSWORD);
  await db.update(schema.users).set({ passwordHash: await hashPassword(next) }).where(eq(schema.users.id, userId));
  await endOtherSessions(userId);
  await forgetOtherDevices(userId);
}
