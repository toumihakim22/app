// Écran « Équipe » de l'espace Admin (droits : lib/server/team.ts). Un membre qui a l'accès complet :
// - invite un compte de l'équipe (nom, email, droits) : le compte est créé sans mot de passe et l'invité reçoit un code
//   par email pour le choisir (issueInvitation, services/accounts.ts ; page « Rejoindre l'équipe », #/invitation de
//   /espace), puis il active la double authentification à sa première connexion (facultative sur le staging) ;
// - renvoie l'invitation tant que le mot de passe n'est pas choisi ;
// - change les droits d'un autre membre, le suspend (motif obligatoire ; ses sessions sont fermées et plus rien ne lui
//   est permis, lib/server/auth.ts) ou le réactive.
// Personne ne change ses propres droits ni son statut, et celui qui agit doit avoir encore l'accès complet au moment de
// la décision (relu sous verrou, comme le membre visé) : l'équipe garde donc toujours au moins un membre actif avec
// l'accès complet. Chaque décision est inscrite au journal d'audit (equipe.*), dans la même transaction.
import { asc, eq, inArray } from "drizzle-orm";
import { getDb, isUniqueViolation, schema } from "../db";
import type { Locale } from "../db/schema";
import type { User } from "../auth";
import { adminTwoFactorOptional } from "../config";
import { EmailError } from "../email";
import { audit, type Tx } from "../events";
import { ApiError, badRequest, forbidden, notFound } from "../http";
import { newId } from "../ids";
import { AUDIT_REASON_MIN } from "../audit";
import { BRAND_NAME } from "../../brand";
import { INVITE_MINUTES, TEAM_FORBIDDEN, type TeamRights } from "../team";
import { issueInvitation, normalizeEmail } from "./accounts";

const U = schema.users;
export const MEMBER_NOT_FOUND = "Membre de l'équipe introuvable";
export const TEAM_EMAIL_TAKEN = "Un compte existe déjà avec cet email";
export const NOT_YOURSELF = "Vous ne pouvez pas modifier vos propres droits ni votre statut";
export const ALREADY_JOINED = "Ce membre a déjà choisi son mot de passe : en cas d'oubli, il utilise « Mot de passe oublié ? »";
export const MEMBER_SUSPENDED = "Ce membre est suspendu : réactivez-le d'abord";

/** Membre de l'équipe tel que l'écran « Équipe » le montre. */
export type TeamMember = {
  id: string; name: string; email: string; status: "Actif" | "Suspendu"; rights: TeamRights;
  /** Invitation en attente : le mot de passe n'est pas encore choisi. */
  invited: boolean;
  /** Double authentification activée. */
  twoFactor: boolean;
  joined: string;
  /** Le compte connecté. */
  you: boolean;
};

/** Les comptes de l'équipe, du plus ancien au plus récent (GET /api/admin/team). */
export async function teamMembers(me: Pick<User, "id">): Promise<TeamMember[]> {
  const db = await getDb(), F = schema.twoFactor;
  const rows = await db.select({ u: U, key: F.userId }).from(U).leftJoin(F, eq(F.userId, U.id)).where(eq(U.role, "admin")).orderBy(asc(U.createdAt), asc(U.id));
  return rows.map(({ u, key }) => ({
    id: u.id, name: u.name, email: u.email, status: u.status, rights: u.teamRights ?? null, invited: u.passwordHash === "",
    twoFactor: Boolean(key), joined: u.createdAt.toISOString(), you: u.id === me.id,
  }));
}

const DAYS = Math.round(INVITE_MINUTES / 1440);
/** Email d'invitation dans la langue de l'interface de la personne qui invite. url : la page « Rejoindre l'équipe ». */
const INVITE_EMAIL: Record<Locale, (p: { name: string; by: string; email: string; url: string; code: string; twoFactor: boolean }) => [string, string]> = {
  fr: (p) => [`Invitation dans l'équipe ${BRAND_NAME}`, `Bonjour ${p.name},\n\n${p.by} vous invite dans l'équipe ${BRAND_NAME}.\n\n`
    + `Pour choisir votre mot de passe, ouvrez ${p.url} puis saisissez votre adresse email (${p.email}), ce code et le mot de passe de votre choix.\n\n`
    + `Votre code : ${p.code}\n\nIl expire dans ${DAYS} jours. Ensuite, demandez-en un nouveau avec « Mot de passe oublié ? » sur la page de connexion.\n\n`
    + (p.twoFactor ? "À votre première connexion, vous activerez la double authentification : installez d'abord une application d'authentification sur votre téléphone (Google Authenticator, Microsoft Authenticator, 2FAS…).\n\n" : "")
    + "Si vous ne vous attendiez pas à cette invitation, ignorez cet email."],
  en: (p) => [`Invitation to the ${BRAND_NAME} team`, `Hello ${p.name},\n\n${p.by} invites you to the ${BRAND_NAME} team.\n\n`
    + `To choose your password, open ${p.url} and enter your email address (${p.email}), this code and the password of your choice.\n\n`
    + `Your code: ${p.code}\n\nIt expires in ${DAYS} days. After that, ask for a new one with “Forgot password?” on the login page.\n\n`
    + (p.twoFactor ? "When you first log in, you will turn on two-factor authentication: first install an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, 2FAS…).\n\n" : "")
    + "If you were not expecting this invitation, you can ignore this email."],
  ar: (p) => [`دعوة للانضمام إلى فريق ${BRAND_NAME}`, `مرحبًا ${p.name}،\n\n${p.by} يدعوك للانضمام إلى فريق ${BRAND_NAME}.\n\n`
    + `لاختيار كلمة المرور، افتح ${p.url} ثم أدخل بريدك الإلكتروني (${p.email}) وهذا الرمز وكلمة المرور التي تختارها.\n\n`
    + `رمزك: ${p.code}\n\nتنتهي صلاحيته بعد ${DAYS} أيام. بعد ذلك، اطلب رمزًا جديدًا عبر «نسيت كلمة المرور؟» في صفحة تسجيل الدخول.\n\n`
    + (p.twoFactor ? "عند أول تسجيل دخول، ستفعّل المصادقة الثنائية: ثبّت أولًا تطبيق مصادقة على هاتفك (Google Authenticator أو Microsoft Authenticator أو 2FAS…).\n\n" : "")
    + "إذا لم تكن تنتظر هذه الدعوة، فتجاهل هذه الرسالة."],
};

/**
 * Envoie l'invitation (code valable INVITE_MINUTES). → { emailSent, devCode } : emailSent faux si l'email n'est pas parti
 * (service d'email en panne, ou un code déjà envoyé à cette boîte il y a moins d'une minute) ; devCode : le code, en
 * développement sans service d'email seulement.
 */
async function sendInvitation(member: { name: string; email: string }, by: Pick<User, "name">, locale: Locale, origin: string) {
  const write = INVITE_EMAIL[locale] ?? INVITE_EMAIL.fr;
  const url = `${origin.replace(/\/+$/, "")}/espace#/invitation`;
  const mail = (code: string) => write({ name: member.name, by: by.name, email: member.email, url, code, twoFactor: !adminTwoFactorOptional() });
  const devCode = await issueInvitation(member.email, locale, INVITE_MINUTES, mail);
  return { emailSent: true, ...(devCode ? { devCode } : {}) };
}

/** Invitation envoyée après la création du compte : un échec d'envoi n'annule pas l'ajout (« Renvoyer l'invitation »). */
async function trySendInvitation(...args: Parameters<typeof sendInvitation>) {
  try {
    return await sendInvitation(...args);
  } catch (err) {
    if (err instanceof EmailError || (err instanceof ApiError && err.status === 429)) return { emailSent: false };
    throw err;
  }
}

/**
 * Invite un compte dans l'équipe (POST /api/admin/team) : compte de l'équipe créé sans mot de passe, avec ces droits et la
 * langue de l'interface de la personne qui invite ; invitation envoyée par email. Une adresse qui a déjà un compte, de
 * n'importe quel rôle, est refusée.
 */
export async function inviteMember(actor: User, input: { name: string; email: string; rights: TeamRights; locale?: Locale }, origin: string) {
  const db = await getDb(), email = normalizeEmail(input.email), name = input.name.trim(), locale = input.locale ?? "fr";
  const [taken] = await db.select({ id: U.id }).from(U).where(eq(U.email, email));
  if (taken) throw badRequest(TEAM_EMAIL_TAKEN);
  const id = newId();
  try {
    await db.transaction(async (tx) => {
      await stillFull(tx, actor);
      await tx.insert(U).values({ id, role: "admin", email, name, passwordHash: "", teamRights: input.rights, locale });
      await audit(tx, actor, "equipe.invitation", { type: "compte", id }, { details: { rights: input.rights ?? "complet" } });
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw badRequest(TEAM_EMAIL_TAKEN);
    throw err;
  }
  return { id, ...(await trySendInvitation({ name, email }, actor, locale, origin)) };
}

/** Celui qui agit, relu sous verrou : encore actif avec l'accès complet (deux membres ne peuvent pas se retirer l'un l'autre). */
async function stillFull(tx: Tx, actor: Pick<User, "id">) {
  const [me] = await tx.select({ status: U.status, rights: U.teamRights, role: U.role }).from(U).where(eq(U.id, actor.id)).for("update");
  if (!me || me.role !== "admin" || me.status !== "Actif" || me.rights !== null) throw forbidden(TEAM_FORBIDDEN);
}

/**
 * Membre visé (un autre compte de l'équipe) et celui qui agit, verrouillés dans l'ordre de leurs identifiants (deux
 * décisions croisées ne s'attendent pas l'une l'autre sans fin).
 */
async function lockPair(tx: Tx, actor: Pick<User, "id">, id: string) {
  if (id === actor.id) throw badRequest(NOT_YOURSELF);
  const rows = await tx.select().from(U).where(inArray(U.id, [actor.id, id].sort())).orderBy(asc(U.id)).for("update");
  const member = rows.find((u) => u.id === id);
  if (!member || member.role !== "admin") throw notFound(MEMBER_NOT_FOUND);
  await stillFull(tx, actor);
  return member;
}

/** Renvoie l'invitation (POST /api/admin/team/[id]/invitation) : membre actif qui n'a pas encore choisi son mot de passe. */
export async function resendInvitation(actor: User, id: string, locale: Locale | undefined, origin: string) {
  const db = await getDb();
  const member = await db.transaction(async (tx) => lockPair(tx, actor, id));
  if (member.passwordHash) throw badRequest(ALREADY_JOINED);
  if (member.status !== "Actif") throw badRequest(MEMBER_SUSPENDED);
  return sendInvitation(member, actor, locale ?? member.locale, origin);
}

/** Droits d'un autre membre (PATCH /api/admin/team/[id], { rights }) : accès complet (null) ou ses domaines. */
export async function setMemberRights(actor: User, id: string, rights: TeamRights) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const member = await lockPair(tx, actor, id);
    const before = member.teamRights ?? null;
    if (JSON.stringify(before) === JSON.stringify(rights)) return;
    await tx.update(U).set({ teamRights: rights }).where(eq(U.id, id));
    await audit(tx, actor, "equipe.droits", { type: "compte", id }, { details: { before: before ?? "complet", after: rights ?? "complet" } });
  });
}

/**
 * Suspend un autre membre (motif obligatoire ; ses sessions sont fermées, il ne peut plus se connecter) ou le réactive
 * (PATCH /api/admin/team/[id], { status, reason }).
 */
export async function setMemberStatus(actor: User, id: string, status: "Actif" | "Suspendu", reason?: string) {
  const note = reason?.trim() ?? "";
  if (status === "Suspendu" && note.length < AUDIT_REASON_MIN) throw badRequest(`Indiquez le motif de la suspension (${AUDIT_REASON_MIN} caractères minimum)`);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const member = await lockPair(tx, actor, id);
    if (member.status === status) return;
    await tx.update(U).set({ status }).where(eq(U.id, id));
    if (status === "Suspendu") await tx.delete(schema.sessions).where(eq(schema.sessions.userId, id));
    await audit(tx, actor, status === "Actif" ? "equipe.reactive" : "equipe.suspendu", { type: "compte", id }, { reason: note || null, details: { before: member.status } });
  });
}
