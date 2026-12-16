// Logique métier de la version autonome : la copie fidèle de lib/server/services/*.ts (mêmes contrôles,
// mêmes messages, mêmes effets), sur la base locale. Les règles de calcul viennent de lib/server/rules.ts.
import type { CampaignStatus, CapScope, Handles, Locale, Role, SignupPayload } from "../../lib/server/db/schema";
import { GRADIENTS, PLATFORM_HOSTS } from "../../lib/server/gradients";
import { fundingMove, gainMoves, rechargeMove, refundMove, withdrawalMoves } from "../../lib/server/ledger";
import { link } from "../../lib/server/links";
import { AUDIT_REASON_MIN } from "../../lib/server/audit";
import {
  CLIPPER_ANSWER_CLOSED, CLIPPER_ONLY, clipperAnsweredText, clipperDecisionActivity, clipperDecisionError, clipperDecisionNotice, clipperReviewStatus, type ClipperDecision,
} from "../../lib/server/clipper-review";
import {
  amountChangedText, belowMin, clipRisk, endRefund, EXPECTED_COST_MISSING, feeExceedsAmount, fundingChangedText, fundingCost, HANDLE_INVALID, handlesAfterRemove, handlesAfterVerify, hasWithdrawalRisk,
  instantFee, instantFeeTooHighText, isHighRisk, isTeamCampaign, keepsWeekReading, normalizeHandle, OWNERSHIP_UNCONFIRMED, ownershipConfirmedNote, ownershipConfirmedText, ownershipDecision, ownershipPayable,
  payoutChangedText, payoutDelta, RISK_UNCONFIRMED, RISK_WINDOW_DAYS, riskAcceptedText, sentence, SOCIAL_ALREADY_VERIFIED, SOCIAL_NOT_FOUND, SOCIAL_TAKEN, socialLinkError, socialRemovedText,
  socialVerifiedExistsText, socialVerifiedText, strongEnough, topUpCost, utcDay, validateCampaignNumbers, videoKeyOf, viewsFor, WEAK_NEW_PASSWORD, WEAK_PASSWORD, WITHDRAWAL_ACCOUNT_MISSING,
  WITHDRAWAL_FEE_TOO_HIGH, WITHDRAWAL_RISK_UNCONFIRMED, withdrawalRiskAcceptedText, withdrawalRiskDetail, withdrawalRisks,
} from "../../lib/server/rules";
import { IMAGE_DATA_URL, type OAuthProvider } from "../../lib/server/validation";
import {
  ApiError, badRequest, conflict, forbidden, getSettings, insertCampaign, insertPublication, insertTransaction, insertUser, logActivity,
  newId, newRef, newSocialCode, notFound, notify, notifyRole, randomInt, recordMoves, type CampaignRow, type PubRow, type Store, type TxRow, type UserRow,
} from "./db";
import { issueDocument } from "./documents";
import { hashPassword, sha256Hex, verifyPassword } from "./password";
import { referrerFor, rewardReferral } from "./referrals";
import { BRAND_NAME } from "../../lib/brand";

/** Contexte d'une requête : la copie de travail de la base et l'enregistrement immédiat (hors transaction). */
export type Ctx = { db: Store; commit: () => void };

const fmt = (n: number) => `${n.toLocaleString("fr-FR").replace(/ | /g, " ")} DA`;

// ---------- Images (lib/server/media.ts) ----------

// Signature des formats acceptés : le contenu doit correspondre au type annoncé par la data URL.
const MAGIC: Record<string, (b: Uint8Array) => boolean> = {
  jpeg: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  png: (b) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x),
  webp: (b) => String.fromCharCode(...b.subarray(0, 4)) === "RIFF" && String.fromCharCode(...b.subarray(8, 12)) === "WEBP",
};

/**
 * Nouvelle valeur d'une colonne image (photo de profil, couverture d'agence, photo de campagne), mêmes règles que
 * storeImage sur le serveur : undefined garde l'image actuelle, "" ou null la retire, la valeur actuelle la garde ;
 * une nouvelle image est une data URL JPEG, PNG ou WebP dont le contenu correspond au type annoncé. Hors ligne,
 * la data URL elle-même est enregistrée ; une adresse « /api/media/… » (image du serveur) n'existe pas ici.
 */
export function storeImage(value: string | null | undefined, current: string | null): string | null {
  if (value === undefined) return current;
  if (value === "" || value === null) return null;
  if (value === current) return current;
  const type = IMAGE_DATA_URL.exec(value)?.[1];
  if (!type) throw badRequest("Image invalide");
  const start = value.indexOf(",") + 1;
  let head: Uint8Array;
  try {
    head = Uint8Array.from(atob(value.slice(start, start + 16)), (ch) => ch.charCodeAt(0));
  } catch {
    throw badRequest("Image invalide (JPEG, PNG ou WebP)");
  }
  if (!MAGIC[type](head)) throw badRequest("Image invalide (JPEG, PNG ou WebP)");
  return value;
}

// ---------- Sessions (lib/server/auth.ts) ----------

const SESSION_DAYS = 30;

export function createSession(db: Store, userId: string) {
  db.session = { userId, expiresAt: Date.now() + SESSION_DAYS * 86_400_000 };
}

export function destroySession(db: Store) {
  db.session = null;
}

export function currentUser(db: Store): UserRow | null {
  const s = db.session;
  if (!s || s.expiresAt <= Date.now()) return null;
  return db.users.find((u) => u.id === s.userId) ?? null;
}

export function requireUser(db: Store, ...roles: Role[]): UserRow {
  const user = currentUser(db);
  if (!user) throw new ApiError(401, "Veuillez vous connecter");
  if (user.status !== "Actif" && user.role !== "admin") throw forbidden("Votre compte est suspendu");
  if (roles.length && !roles.includes(user.role)) throw forbidden();
  return user;
}

const userOf = (db: Store, id: string) => db.users.find((u) => u.id === id)!;

// ---------- Comptes (accounts.ts) ----------

const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const hashCode = (email: string, code: string) => sha256Hex(`${email}:${code}`);
const normalizeEmail = (email: string) => email.trim().toLowerCase();
const emailTaken = (db: Store, email: string) => db.users.some((u) => u.email === email);

/** Crée le code à 6 chiffres. Aucun email n'est envoyé : le code est renvoyé à l'interface, comme en développement. */
async function issueCode(db: Store, email: string, purpose: "signup" | "reset", payload: SignupPayload | null) {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const values = { email, purpose, codeHash: await hashCode(email, code), payload, attempts: 0, expiresAt: Date.now() + CODE_MINUTES * 60_000 };
  const row = db.emailCodes.find((r) => r.email === email && r.purpose === purpose);
  if (row) Object.assign(row, values);
  else db.emailCodes.push({ ...values, createdAt: Date.now() });
  return code;
}

// Comme sur le serveur, ces écritures ne sont pas dans une transaction : elles restent même si la requête échoue.
async function consumeCode({ db, commit }: Ctx, email: string, purpose: "signup" | "reset", code: string) {
  const row = db.emailCodes.find((r) => r.email === email && r.purpose === purpose);
  if (!row || row.expiresAt < Date.now()) throw badRequest("Code expiré, demandez-en un nouveau");
  if (row.attempts >= MAX_ATTEMPTS) throw badRequest("Trop d'essais, demandez un nouveau code");
  if (row.codeHash !== (await hashCode(email, code))) {
    row.attempts += 1;
    commit();
    throw badRequest("Code incorrect");
  }
  db.emailCodes.splice(db.emailCodes.indexOf(row), 1);
  commit();
  return row;
}

/**
 * ref : code de parrainage du lien d'inscription, vérifié à la création du compte (verifySignup). Adresse déjà inscrite :
 * message explicite, comme le serveur en développement (le code s'affiche toujours à l'écran ici : rien à protéger).
 */
export async function requestSignup({ db }: Ctx, input: { role: "clipper" | "agence"; name: string; contact?: string; email: string; country: string; password: string; ref?: string }) {
  const settings = getSettings(db);
  if (!settings.signupsOpen || settings.maintenance) throw forbidden("Les inscriptions sont momentanément fermées");
  const email = normalizeEmail(input.email);
  if (emailTaken(db, email)) throw badRequest("Un compte existe déjà avec cet email");
  if (!strongEnough(input.password)) throw badRequest(WEAK_PASSWORD);
  const payload: SignupPayload = { role: input.role, name: input.name.trim(), contact: input.contact?.trim() || null, country: input.country, passwordHash: await hashPassword(input.password), ref: input.role === "clipper" ? input.ref ?? null : null };
  const devCode = await issueCode(db, email, "signup", payload);
  return { email, devCode };
}

export async function verifySignup(ctx: Ctx, emailInput: string, code: string) {
  const { db } = ctx;
  const email = normalizeEmail(emailInput);
  const row = await consumeCode(ctx, email, "signup", code);
  const p = row.payload as SignupPayload;
  if (emailTaken(db, email)) throw badRequest("Un compte existe déjà avec cet email");
  const id = newId();
  // Clipper : son code de parrainage (insertUser) et son parrain si le code du lien est valable (sinon ignoré).
  insertUser(db, { id, role: p.role, email, passwordHash: p.passwordHash, name: p.name, contact: p.contact, country: p.country, referredBy: referrerFor(db, { id, role: p.role, email }, p.ref) });
  logActivity(db, p.role === "agence" ? "🏢" : "👤", `${p.name} s'est inscrit${p.role === "agence" ? " (agence)" : ""}.`);
  createSession(db, id);
  return id;
}

const NO_USER_HASH = "sha256$AAAAAAAAAAAAAAAAAAAAAA==$AAAA";

export async function login({ db }: Ctx, emailInput: string, password: string) {
  const email = normalizeEmail(emailInput);
  const user = db.users.find((u) => u.email === email);
  // On vérifie un mot de passe même si le compte n'existe pas, ou s'il n'en a pas (créé avec Google, Apple ou Discord).
  const ok = await verifyPassword(password, user?.passwordHash || NO_USER_HASH);
  if (!user || !user.passwordHash || !ok) throw badRequest("Email ou mot de passe incorrect");
  if (user.status === "Suspendu") throw forbidden("Votre compte est suspendu. Contactez le support.");
  if (getSettings(db).maintenance && user.role !== "admin") throw forbidden(`${BRAND_NAME} est en maintenance, réessayez plus tard`);
  createSession(db, user.id);
  return user;
}

export async function requestPasswordReset({ db }: Ctx, emailInput: string) {
  const email = normalizeEmail(emailInput);
  // Réponse identique que le compte existe ou non.
  if (!emailTaken(db, email)) return { devCode: undefined };
  return { devCode: await issueCode(db, email, "reset", null) };
}

export async function resetPassword(ctx: Ctx, emailInput: string, code: string, password: string) {
  const { db } = ctx;
  const email = normalizeEmail(emailInput);
  if (!strongEnough(password)) throw badRequest(WEAK_PASSWORD);
  await consumeCode(ctx, email, "reset", code);
  const user = db.users.find((u) => u.email === email)!;
  user.passwordHash = await hashPassword(password);
  if (db.session?.userId === user.id) destroySession(db);
  createSession(db, user.id);
}

export async function changePassword({ db }: Ctx, userId: string, current: string, next: string) {
  const user = userOf(db, userId);
  // Un compte créé avec Google, Apple ou Discord n'a pas encore de mot de passe : il en définit un sans « current ».
  if (user.passwordHash && !(await verifyPassword(current, user.passwordHash))) throw badRequest("Mot de passe actuel incorrect");
  if (!strongEnough(next)) throw badRequest(WEAK_NEW_PASSWORD);
  user.passwordHash = await hashPassword(next);
}

/**
 * Connexion Google, Apple ou Discord simulée (POST /api/auth/oauth/demo) : aucun échange avec le fournisseur, le
 * compte est identifié par « demo:<email> ». Même résolution et mêmes contrôles, dans le même ordre, que le serveur
 * (oauthSignIn, lib/server/services/accounts.ts) : compte déjà relié, sinon compte existant avec cet email (relié au
 * passage), sinon création avec le rôle choisi si mode « signup ». Les messages sont ceux que l'app affiche en ligne
 * pour les mêmes cas (codes oauth_error, web/src/auth.js). ref : code de parrainage, pris en compte à la création d'un clipper.
 */
export function oauthDemo({ db }: Ctx, input: { provider: OAuthProvider; name: string; email: string; role: "clipper" | "agence"; mode: "login" | "signup"; ref?: string }) {
  const settings = getSettings(db);
  const email = normalizeEmail(input.email), subject = `demo:${email}`;
  const linked = db.oauth.find((a) => a.provider === input.provider && a.subject === subject);
  let user = (linked && db.users.find((u) => u.id === linked.userId)) || db.users.find((u) => u.email === email);
  const maintenance = `${BRAND_NAME} est en maintenance, réessayez plus tard.`;
  if (user) {
    if (user.role === "admin") throw forbidden("Les comptes administrateurs se connectent avec leur mot de passe.");
    if (user.status === "Suspendu") throw forbidden("Ce compte est suspendu.");
    if (settings.maintenance) throw forbidden(maintenance);
  } else {
    if (input.mode !== "signup") throw badRequest(`Aucun compte ${BRAND_NAME} n'est associé à cette adresse. Inscrivez-vous d'abord.`);
    if (settings.maintenance) throw forbidden(maintenance);
    if (!settings.signupsOpen) throw forbidden("Les inscriptions sont fermées pour le moment.");
    // Aucun mot de passe (passwordHash vide) : l'utilisateur pourra en définir un dans ses paramètres.
    const id = newId();
    user = insertUser(db, { id, role: input.role, email, passwordHash: "", name: input.name.trim(), country: "Algérie", referredBy: referrerFor(db, { id, role: input.role, email }, input.ref) });
    logActivity(db, input.role === "agence" ? "🏢" : "👤", `${user.name} s'est inscrit${input.role === "agence" ? " (agence)" : ""}.`);
  }
  if (!linked || linked.userId !== user.id) {
    if (linked) db.oauth.splice(db.oauth.indexOf(linked), 1);
    db.oauth.push({ provider: input.provider, subject, userId: user.id, email, createdAt: Date.now() });
  }
  createSession(db, user.id);
  return user;
}

// ---------- Campagnes (campaigns.ts) ----------

export type CampaignInput = {
  title: string; brand?: string; category: string; rate: number; budget: number; minPayout: number; maxPayout: number;
  /** Plafond par clip, toutes plateformes confondues (par défaut), ou par plateforme (voir payoutDelta). */
  capScope?: CapScope;
  emoji: string; platforms: string[]; rules: string[]; image?: string | null;
};

function getCampaign(db: Store, id: string) {
  const c = db.campaigns.find((x) => x.id === id);
  if (!c) throw notFound("Campagne introuvable");
  return c;
}

/** Une agence crée une campagne : elle attend la validation de l'équipe. L'admin peut publier directement. */
export function createCampaign({ db }: Ctx, user: UserRow, input: CampaignInput) {
  const settings = getSettings(db);
  const error = validateCampaignNumbers(input, settings.minBudget);
  if (error) throw badRequest(error);
  const n = db.campaigns.length;
  const isAdmin = user.role === "admin";
  if (isAdmin && !input.brand?.trim()) throw badRequest("Indiquez la marque");
  const image = storeImage(input.image, null);
  const id = newId();
  insertCampaign(db, {
    id, ownerId: isAdmin ? null : user.id, brand: isAdmin ? input.brand!.trim() : user.name,
    title: input.title.trim(), category: input.category, rate: input.rate, budget: input.budget,
    minPayout: input.minPayout, maxPayout: input.maxPayout, capScope: input.capScope ?? "clip", emoji: input.emoji,
    platforms: input.platforms, rules: input.rules, gradient: GRADIENTS[n % GRADIENTS.length], image,
    status: isAdmin ? "Active" : "En attente", commissionRate: isAdmin ? 0 : settings.commissionRate,
  });
  if (isAdmin) {
    notifyRole(db, "clipper", "🎯", `Nouvelle campagne : ${input.title.trim()} (${input.rate} DA /1K).`, link.clipperCampaign(id));
    logActivity(db, "🎯", `Campagne « ${input.title.trim()} » publiée.`);
  } else {
    notify(db, user.id, "⏳", `Votre campagne « ${input.title.trim()} » est en cours de vérification.`, link.agencyCampaign(id));
    notifyRole(db, "admin", "🏢", `${user.name} a soumis la campagne « ${input.title.trim()} ».`, link.adminCampaign(id));
    logActivity(db, "🏢", `${user.name} a soumis la campagne « ${input.title.trim()} ».`);
  }
  return id;
}

/**
 * L'agence modifie sa campagne tant que l'équipe ne l'a pas examinée (« En attente »), ou la corrige après un refus :
 * elle repart alors en vérification (« En attente »), sans le motif du refus. La marque reste le nom de l'agence
 * et le dégradé ne change pas.
 */
export function updateCampaign({ db }: Ctx, user: UserRow, id: string, input: CampaignInput) {
  const settings = getSettings(db);
  const c = getCampaign(db, id);
  if (c.ownerId !== user.id) throw forbidden();
  // Jamais une campagne qui a été financée (prélèvement à l'approbation) : son budget est engagé.
  if ((c.status !== "En attente" && c.status !== "Refusée") || c.reserved !== 0 || c.spent !== 0) throw badRequest("Cette campagne ne peut plus être modifiée");
  const error = validateCampaignNumbers(input, settings.minBudget);
  if (error) throw badRequest(error);
  const image = storeImage(input.image, c.image);
  const title = input.title.trim(), relaunch = c.status === "Refusée";
  Object.assign(c, {
    title, category: input.category, rate: input.rate, budget: input.budget, minPayout: input.minPayout, maxPayout: input.maxPayout,
    capScope: input.capScope ?? "clip", emoji: input.emoji, platforms: input.platforms, rules: input.rules, image,
    // Pas encore financée : la commission prélevée à l'approbation est celle affichée à l'agence dans le formulaire (réglage actuel).
    commissionRate: settings.commissionRate, updatedAt: Date.now(),
  } satisfies Partial<CampaignRow>);
  if (relaunch) {
    c.status = "En attente";
    c.reviewNote = null;
    notify(db, user.id, "⏳", `Votre campagne « ${title} » a été relancée : elle est en cours de vérification.`, link.agencyCampaign(id));
    notifyRole(db, "admin", "✏️", `${user.name} a modifié et relancé la campagne « ${title} ».`, link.adminCampaign(id));
    logActivity(db, "✏️", `${user.name} a modifié et relancé la campagne « ${title} ».`);
  } else {
    notifyRole(db, "admin", "✏️", `${user.name} a modifié la campagne « ${title} ».`, link.adminCampaign(id));
    logActivity(db, "✏️", `${user.name} a modifié la campagne « ${title} ».`);
  }
}

/**
 * L'agence annule sa campagne avant la vérification (« En attente ») ou supprime une campagne refusée.
 * Jamais une campagne financée ou qui a déjà payé des clips.
 */
export function deleteCampaign({ db }: Ctx, user: UserRow, id: string) {
  const c = getCampaign(db, id);
  if (c.ownerId !== user.id) throw forbidden();
  if ((c.status !== "En attente" && c.status !== "Refusée") || c.reserved !== 0 || c.spent !== 0) throw badRequest("Cette campagne ne peut pas être supprimée");
  // Comme les clés étrangères du serveur : membres et clips supprimés avec la campagne, transactions détachées.
  const pubIds = new Set(db.publications.filter((p) => p.campaignId === id).map((p) => p.id));
  db.campaigns = db.campaigns.filter((x) => x.id !== id);
  db.members = db.members.filter((m) => m.campaignId !== id);
  db.publications = db.publications.filter((p) => p.campaignId !== id);
  db.snapshots = db.snapshots.filter((x) => !pubIds.has(x.publicationId));
  db.appeals = db.appeals.filter((a) => !pubIds.has(a.publicationId));
  for (const t of db.transactions) if (t.publicationId && pubIds.has(t.publicationId)) t.publicationId = null;
  // Les notifications déjà reçues sur cette campagne mènent désormais à la liste des campagnes.
  for (const n of db.notifications) {
    if (n.link === link.agencyCampaign(id)) n.link = "#/agence/campagnes";
    else if (n.link === link.adminCampaign(id)) n.link = "#/admin/campagnes";
  }
  if (c.status === "En attente") {
    notifyRole(db, "admin", "🗑️", `${user.name} a annulé la campagne « ${c.title} » avant sa vérification.`, "#/admin/campagnes");
    logActivity(db, "🗑️", `${user.name} a annulé la campagne « ${c.title} » avant sa vérification.`);
  } else logActivity(db, "🗑️", `${user.name} a supprimé la campagne refusée « ${c.title} ».`);
}

/**
 * Changements de statut : approbation (budget + commission prélevés sur le crédit de l'agence),
 * refus motivé (seulement avant l'approbation), pause, reprise, fin (le budget non consommé et sa commission
 * sont rendus à l'agence).
 */
export function setCampaignStatus({ db }: Ctx, user: UserRow, id: string, next: CampaignStatus, { reason, expectedCost }: { reason?: string; expectedCost?: number } = {}) {
  const row = getCampaign(db, id), c = { ...row };
  const isAdmin = user.role === "admin";
  if (!isAdmin) {
    if (c.ownerId !== user.id) throw forbidden();
    const allowed = (c.status === "Active" && next === "En pause") || (c.status === "En pause" && next === "Active");
    if (!allowed) throw badRequest("Action impossible sur cette campagne");
  }
  if (c.status === next) return;
  // Refus : seulement avant l'approbation (une campagne en ligne se termine, ce qui rend son budget), avec un motif.
  const motive = reason?.trim() ?? "";
  if (next === "Refusée") {
    if (c.status !== "En attente") throw badRequest("Seule une campagne en attente peut être refusée");
    if (motive.length < 3) throw badRequest("Indiquez le motif du refus");
  }
  if (c.status === "Terminée" || c.status === "Refusée") throw badRequest("Cette campagne est close");
  // Une campagne en attente est approuvée (et financée à ce moment-là) ou refusée : jamais mise en pause ou terminée,
  // sinon une reprise la mettrait en ligne sans prélever son budget sur le crédit de l'agence.
  if (c.status === "En attente" && next !== "Active" && next !== "Refusée") throw badRequest("Action impossible sur cette campagne");
  // Approbation : le montant débité affiché dans la confirmation de l'équipe doit être celui d'aujourd'hui.
  if (isAdmin && c.status === "En attente" && next === "Active") {
    const cost = c.ownerId ? fundingCost(c.budget, c.commissionRate) : 0;
    if (expectedCost === undefined) throw badRequest(EXPECTED_COST_MISSING);
    if (expectedCost !== cost) throw conflict(fundingChangedText(cost, expectedCost));
  }

  const patch: Partial<CampaignRow> = { status: next };
  if (next === "Refusée") Object.assign(patch, { reviewNote: motive, updatedAt: Date.now() });
  // Mise en ligne : seules les vidéos publiées après sont acceptées (contrôle de propriété des clips).
  if (c.status === "En attente" && next === "Active") Object.assign(patch, { reviewNote: null, startedAt: c.startedAt ?? Date.now() });
  if (isAdmin && c.status === "En attente" && next === "Active" && c.ownerId) {
    const cost = fundingCost(c.budget, c.commissionRate);
    const owner = userOf(db, c.ownerId);
    if (owner.credit < cost) throw badRequest(`Crédit de l'agence insuffisant : ${fmt(cost)} nécessaires (budget + ${c.commissionRate} % de commission), ${fmt(owner.credit)} disponibles`);
    owner.credit -= cost;
    recordMoves(db, [fundingMove("financement", { id: c.id, ownerId: owner.id }, cost, user.id)]);
    patch.reserved = cost;
  }
  if (next === "Terminée" && c.ownerId && c.reserved > 0) {
    const refund = endRefund(c);
    if (refund > 0) {
      userOf(db, c.ownerId).credit += refund;
      recordMoves(db, [refundMove({ id: c.id, ownerId: c.ownerId }, refund, user.id)]);
      patch.reserved = c.reserved - refund;
      notify(db, c.ownerId, "💰", `${fmt(refund)} non consommés sur « ${c.title} » ont été rendus à votre crédit.`, link.agencyBudget(c.id));
    }
  }
  Object.assign(row, patch);

  if (isAdmin) {
    const verb: Record<string, string> = { Active: c.status === "En attente" ? "a été approuvée et est en ligne" : "est de nouveau active", "En pause": "a été mise en pause", "Terminée": "est terminée" };
    const text = next === "Refusée" ? `Votre campagne « ${c.title} » a été refusée : ${sentence(motive)}` : `Votre campagne « ${c.title} » ${verb[next] ?? "a changé de statut"}.`;
    notify(db, c.ownerId, next === "Active" ? "✅" : "⚠️", text, link.agencyCampaign(c.id));
  }
  if (c.status === "En attente" && next === "Active") notifyRole(db, "clipper", "🎯", `Nouvelle campagne : ${c.title} (${c.rate} DA /1K).`, link.clipperCampaign(c.id));
  logActivity(db, "🎯", `Campagne « ${c.title} » : ${c.status} → ${next}.`);
}

/** L'agence ajoute du budget. Si la campagne est déjà financée, le montant et sa commission (topUpCost) sont prélevés sur son crédit. */
export function addBudget({ db }: Ctx, user: UserRow, id: string, amount: number) {
  const c = getCampaign(db, id);
  if (c.ownerId !== user.id) throw forbidden();
  if (c.status === "Terminée" || c.status === "Refusée") throw badRequest("Cette campagne est close");
  if (c.status === "En attente") {
    c.budget += amount;
    return;
  }
  const cost = topUpCost(c.budget, amount, c.commissionRate);
  const owner = userOf(db, user.id);
  if (owner.credit < cost) throw badRequest(`Crédit insuffisant : ${fmt(cost)} nécessaires (commission incluse)`);
  owner.credit -= cost;
  c.budget += amount;
  c.reserved += cost;
  recordMoves(db, [fundingMove("complement", { id: c.id, ownerId: user.id }, cost, user.id)]);
  logActivity(db, "💰", `${user.name} a ajouté ${fmt(amount)} au budget de « ${c.title} ».`);
}

export function setMembership({ db }: Ctx, userId: string, campaignId: string, patch: { joined?: boolean; favorite?: boolean }) {
  const c = getCampaign(db, campaignId);
  if (patch.joined && c.status !== "Active") throw badRequest("Cette campagne n'accepte pas de nouveaux clippers");
  const m = db.members.find((x) => x.campaignId === campaignId && x.userId === userId);
  if (!m) db.members.push({ campaignId, userId, joined: patch.joined ?? false, favorite: patch.favorite ?? false, createdAt: Date.now() });
  else {
    if (patch.joined !== undefined) m.joined = patch.joined;
    if (patch.favorite !== undefined) m.favorite = patch.favorite;
  }
}

export function setTop({ db }: Ctx, id: string, top: boolean) {
  const c = db.campaigns.find((x) => x.id === id);
  if (c) c.top = top;
}

// ---------- Clips (clips.ts) ----------

/**
 * Un clip publié sur une ou plusieurs plateformes de la campagne : un lien par plateforme, chacun enregistré comme
 * une publication (vues, examen et paiement propres), reliées par le même identifiant de lot. Tous les liens sont
 * vérifiés avant d'enregistrer quoi que ce soit, dont le compte : vérifié par le clipper sur cette plateforme, et le
 * même quand le lien le nomme (socialLinkError), et l'identifiant de la vidéo (videoKeyOf) : la même vidéo n'est acceptée
 * qu'une fois, quelle que soit la forme du lien. Sans API des plateformes, la propriété de la vidéo est simulée
 * (ownershipDecision : « simulated », comme le serveur en mode simulé). Le score de risque part de l'âge des comptes
 * (« Compte récent »).
 */
export function submitClip({ db }: Ctx, user: UserRow, input: { campaignId: string; title: string; links: { platform: string; url: string }[] }) {
  const c = db.campaigns.find((x) => x.id === input.campaignId);
  if (!c) throw notFound("Campagne introuvable");
  if (c.status !== "Active") throw badRequest("Cette campagne n'accepte plus de clips");
  const member = db.members.find((m) => m.campaignId === c.id && m.userId === user.id && m.joined);
  if (!member) throw badRequest("Rejoignez la campagne avant de soumettre un clip");
  // Comptes sociaux vérifiés du clipper (Profil → Comptes sociaux), par plateforme.
  const verified = new Map(db.social.filter((a) => a.userId === user.id && a.status === "verified").map((a) => [a.platform, a.handle]));
  const links = input.links.map(({ platform, url: raw }) => {
    if (!c.platforms.includes(platform)) throw badRequest(`Cette campagne n'accepte pas ${platform}`);
    let url: URL | null = null;
    try {
      url = new URL(raw.trim());
    } catch {
      // Lien illisible : même message qu'un lien vers un autre site.
    }
    // Le lien doit pointer vers la plateforme déclarée (lib/server/gradients.ts).
    if (!url || url.protocol !== "https:" || !PLATFORM_HOSTS[platform]?.test(url.hostname)) throw badRequest(`Le lien doit être un lien ${platform} (https://…)`);
    const accountError = socialLinkError(platform, url.toString(), verified.get(platform));
    if (accountError) throw badRequest(accountError);
    const videoKey = videoKeyOf(platform, url.toString());
    if (!videoKey) throw badRequest(`Lien ${platform} incomplet : collez le lien complet de la vidéo (pas un lien court, de partage ou de profil)`);
    return { platform, url: url.toString(), videoKey };
  });
  const urls = links.map((l) => l.url), keys = links.map((l) => l.videoKey);
  if (new Set(urls).size !== urls.length) throw badRequest("Le même lien est indiqué deux fois");
  if (new Set(keys).size !== keys.length) throw badRequest("La même vidéo est indiquée deux fois");
  // Lien ou vidéo déjà soumis (par ce clipper ou un autre, sous n'importe quelle forme de lien) : le premier lien concerné est cité.
  const dup = urls.find((u) => db.publications.some((p) => p.url === u));
  if (dup) throw badRequest(`Ce lien a déjà été soumis : ${dup}`);
  const dupVideo = links.find((l) => db.publications.some((p) => p.videoKey === l.videoKey));
  if (dupVideo) throw badRequest(`Cette vidéo a déjà été soumise : ${dupVideo.url}`);
  const title = input.title.trim(), batch = newId(), now = Date.now();
  const ids = links.map((l) => {
    const id = newId();
    const social = db.social.find((a) => a.userId === user.id && a.platform === l.platform && a.status === "verified");
    const { score, flags } = clipRisk({ createdAt: now, views: 0, likes: null }, [], { userCreatedAt: user.createdAt, socialVerifiedAt: social?.verifiedAt ?? null });
    const check = ownershipDecision(l.platform, social?.handle ?? "", { status: "simulated" }, c.startedAt ?? c.createdAt);
    const ownership = "ownership" in check ? { ownership: check.ownership, ownershipNote: check.note, ownershipCheckedAt: now } : {};
    insertPublication(db, { id, userId: user.id, campaignId: c.id, title, platform: l.platform, url: l.url, videoKey: l.videoKey, batch, riskScore: score, riskFlags: flags, ...ownership, createdAt: now });
    return id;
  });
  logActivity(db, "🎬", `${user.name} a soumis le clip « ${title} » (${c.title}).`);
  return ids;
}

/**
 * Une campagne ne paie que tant qu'elle est financée : active ou en pause. Terminée, son budget non consommé
 * (et la commission correspondante) a déjà été rendu à l'agence, ou il est entièrement dépensé.
 */
const paying = (c: CampaignRow) => c.status === "Active" || c.status === "En pause";

/**
 * Relevé des vues d'un clip : saisi par l'équipe, ou par le relevé automatique (tracking.ts, `auto` : un nombre inférieur
 * au dernier relevé garde le dernier relevé au lieu d'être refusé). `likes` : undefined ou null garde les likes connus.
 * Chaque relevé remplace celui du jour dans l'historique (snapshots), date le dernier relevé et recalcule le score de
 * risque. Pendant la fenêtre de gains, un clip validé est payé pour ses vues supplémentaires, si sa campagne est encore financée,
 * dans la limite du plafond choisi pour la campagne (par clip, partagé par les liens de son envoi : clipPaid ; ou par plateforme : voir payoutDelta).
 * Un doublon de vidéo (duplicateOf) n'est jamais payé, ni un clip dont la propriété n'est ni vérifiée ni confirmée (ownership).
 */
export function recordViews({ db }: Ctx, id: string, views: number, likes?: number | null, { auto = false } = {}) {
  const settings = getSettings(db);
  const p = db.publications.find((x) => x.id === id);
  if (!p) throw notFound("Clip introuvable");
  if (views < p.views) {
    if (!auto) throw badRequest("Le nombre de vues ne peut pas diminuer");
    views = p.views;
  }
  const now = Date.now(), day = utcDay(now), nextLikes = likes ?? p.likes;
  const snap = db.snapshots.find((x) => x.publicationId === id && x.day === day);
  // Le relevé du jour fait avant le début de la semaine (dimanche après 23:00 UTC) est gardé : classement (keepsWeekReading).
  if (snap) { if (!keepsWeekReading(snap.recordedAt, now)) Object.assign(snap, { views, likes: nextLikes, recordedAt: now }); }
  else db.snapshots.push({ publicationId: id, day, views, likes: nextLikes, recordedAt: now });
  const { score, flags } = riskOf(db, p, views, nextLikes);
  // Premier relevé du clip : ses vues deviennent la référence du classement (firstViews), jamais modifiée ensuite.
  Object.assign(p, { views, likes: nextLikes, checkedAt: now, riskScore: score, riskFlags: flags, firstViews: p.firstViews ?? views } satisfies Partial<PubRow>);
  if (p.status !== "Validée" || !p.approvedAt || p.duplicateOf || !ownershipPayable(p.ownership, true)) return;
  if (Date.now() - p.approvedAt > settings.earningDays * 86_400_000) return;
  const c = getCampaign(db, p.campaignId);
  if (!paying(c)) return;
  const extra = payoutDelta(views, c, p.paid, clipPaid(db, p));
  if (!extra) return;
  credit(db, p, c, extra, `${c.title} · vues supplémentaires`, settings.holdDays);
}

/** Score de risque d'un clip (clipRisk) : ses derniers relevés, l'inscription du clipper, la vérification de son compte social, un doublon. */
function riskOf(db: Store, p: PubRow, views: number, likes: number | null) {
  const latest = db.snapshots.filter((x) => x.publicationId === p.id).sort((a, b) => b.day.localeCompare(a.day)).slice(0, RISK_WINDOW_DAYS + 2)
    .map((x) => ({ day: x.day, views: x.views, likes: x.likes, at: x.recordedAt }));
  const social = db.social.find((a) => a.userId === p.userId && a.platform === p.platform && a.status === "verified");
  return clipRisk({ createdAt: p.createdAt, views, likes }, latest, { userCreatedAt: db.users.find((u) => u.id === p.userId)?.createdAt ?? null, socialVerifiedAt: social?.verifiedAt ?? null }, { duplicate: !!p.duplicateOf });
}

/** Déjà versé pour le clip entier (plafond par clip partagé, payoutDelta) : tous les liens de son envoi (même lot), ce lien compris. */
const clipPaid = (db: Store, p: PubRow) => (p.batch ? db.publications.filter((x) => x.campaignId === p.campaignId && x.batch === p.batch).reduce((s, x) => s + x.paid, 0) : p.paid);

function credit(db: Store, p: PubRow, c: CampaignRow, amount: number, label: string, holdDays: number) {
  const before = c.spent, spent = before + amount;
  p.paid += amount;
  c.spent = spent;
  if (spent >= c.budget) c.status = "Terminée";
  const txId = newId();
  insertTransaction(db, {
    id: txId, ref: newRef(), userId: p.userId, type: "gain", label, amount, status: "Validé",
    availableAt: Date.now() + holdDays * 86_400_000, publicationId: p.id,
  });
  // Registre : gain pris sur la réserve de la campagne avec la commission de LOOP sur ce montant, ou payé par
  // LOOP pour une campagne de l'équipe (isTeamCampaign, comme platformAccounting).
  const team = isTeamCampaign(c.ownerId, c.ownerId ? db.users.find((u) => u.id === c.ownerId)?.role : null);
  recordMoves(db, gainMoves({ transactionId: txId, clipperId: p.userId, amount }, { id: c.id, ownerId: c.ownerId, team, commissionRate: c.commissionRate, spent: before }));
  notify(db, p.userId, "💸", `+${fmt(amount)} pour « ${p.title} ». Retirable dans ${holdDays} jours.`, link.clipperTx(txId));
  if (spent >= c.budget) {
    notify(db, c.ownerId, "🏁", `Le budget de « ${c.title} » est entièrement consommé : la campagne est terminée.`, link.agencyCampaign(c.id));
    logActivity(db, "🏁", `Campagne « ${c.title} » terminée (budget consommé).`);
  }
}

/**
 * Validation d'un clip (validateClip du serveur) : validation normale (reviewClip) ou recours accepté (appeals.ts),
 * mêmes règles. La campagne doit encore payer et le seuil être atteint, sinon l'erreur est levée (la requête n'enregistre
 * rien). Le clip est validé et le gain de ses vues relevées crédité au clipper (seuil du lien, plafond de la campagne : par
 * clip, partagé par les liens de son envoi, ou par plateforme ; budget restant), avec sa notification. Renvoie le montant.
 * Un doublon de vidéo (duplicateOf) n'est jamais validé. Propriété de la vidéo ni vérifiée ni confirmée : l'équipe doit
 * confirmer l'avoir vérifiée (`confirmOwnership`), et sa confirmation est enregistrée. Risque élevé : l'équipe doit
 * confirmer avoir examiné ses signaux (`confirmRisk`, 409 sinon), avec une trace au journal.
 */
export function validateClip(db: Store, p: PubRow, holdDays: number, { admin, confirmOwnership = false, confirmRisk = false }: { admin: UserRow; confirmOwnership?: boolean; confirmRisk?: boolean }) {
  if (p.duplicateOf) throw badRequest("Ce clip est un doublon : la même vidéo a déjà été soumise sous un autre lien. Il ne peut pas être validé.");
  const c = getCampaign(db, p.campaignId);
  // Campagne terminée : son budget restant a été rendu à l'agence, un gain ne serait plus couvert. Le clip peut être refusé.
  if (!paying(c)) throw badRequest("Cette campagne est terminée : ce clip ne peut plus être validé");
  if (belowMin(p.views, c)) throw badRequest(`Seuil non atteint : ${viewsFor(c.minPayout, c.rate).toLocaleString("fr-FR")} vues minimum`);
  const unverified = !ownershipPayable(p.ownership, true);
  if (unverified && !confirmOwnership) throw badRequest(OWNERSHIP_UNCONFIRMED);
  const risky = isHighRisk(p.riskScore);
  if (risky && !confirmRisk) throw conflict(RISK_UNCONFIRMED);
  if (unverified) confirmOwnershipOf(db, p, admin);
  if (risky) logActivity(db, "⚠️", riskAcceptedText(p.title, p.riskScore, admin.name));
  p.status = "Validée";
  p.approvedAt = Date.now();
  const amount = payoutDelta(p.views, c, p.paid, clipPaid(db, p));
  if (amount > 0) credit(db, p, c, amount, c.title, holdDays);
  return amount;
}

/** Propriété confirmée par l'équipe après vérification manuelle (note précédente gardée), avec sa trace au journal. */
function confirmOwnershipOf(db: Store, p: PubRow, admin: UserRow) {
  Object.assign(p, { ownership: "confirmed", ownershipNote: ownershipConfirmedNote(admin.name, p.ownershipNote), ownershipCheckedAt: Date.now() } satisfies Partial<PubRow>);
  logActivity(db, "🛡️", ownershipConfirmedText(p.title, admin.name));
}

/** L'équipe confirme à la main la propriété de la vidéo d'un clip (clip validé avant le contrôle, surtout). */
export function confirmClipOwnership({ db }: Ctx, admin: UserRow, id: string) {
  const p = db.publications.find((x) => x.id === id);
  if (!p) throw notFound("Clip introuvable");
  if (ownershipPayable(p.ownership, true)) throw badRequest("La propriété de cette vidéo est déjà vérifiée");
  confirmOwnershipOf(db, p, admin);
}

export function reviewClip({ db }: Ctx, admin: UserRow, id: string, decision: { approve: true; confirmOwnership?: boolean; confirmRisk?: boolean } | { approve: false; reason: string }) {
  const settings = getSettings(db);
  const p = db.publications.find((x) => x.id === id);
  if (!p) throw notFound("Clip introuvable");
  if (p.status !== "En attente") throw badRequest("Ce clip a déjà été traité");
  if (!decision.approve) {
    p.status = "Refusée";
    p.reason = decision.reason;
    notify(db, p.userId, "⚠️", `Clip « ${p.title} » refusé : ${sentence(decision.reason)}`, link.clip(p.id));
    logActivity(db, "🚫", `Clip « ${p.title} » refusé par ${admin.name}.`);
    return;
  }
  const amount = validateClip(db, p, settings.holdDays, { admin, confirmOwnership: decision.confirmOwnership, confirmRisk: decision.confirmRisk });
  if (!amount) notify(db, p.userId, "✅", `Votre clip « ${p.title} » a été validé.`, link.clip(p.id));
  logActivity(db, "✅", `Clip « ${p.title} » validé (${fmt(amount)}).`);
}

// ---------- Portefeuille (money.ts, wallet.ts) ----------

/** Soldes d'un clipper, en DA. */
export function balances(db: Store, userId: string) {
  const now = Date.now();
  let available = 0, pending = 0, earned = 0;
  for (const t of db.transactions) {
    if (t.userId !== userId) continue;
    if (t.type === "gain" && t.status === "Validé") {
      earned += t.amount;
      if (t.availableAt !== null && t.availableAt <= now) available += t.amount;
      else if (t.availableAt !== null) pending += t.amount;
    } else if (t.type === "retrait" && t.status !== "Refusé") available += t.amount;
  }
  return { available, pending, earned };
}

/** Retraits d'un clipper en DA, montants demandés (money.ts, withdrawalTotals) : versés (validés) et en cours. */
export function withdrawalTotals(db: Store, userId: string) {
  let withdrawn = 0, withdrawing = 0;
  for (const t of db.transactions) {
    if (t.userId !== userId || t.type !== "retrait") continue;
    if (t.status === "Validé") withdrawn -= t.amount;
    else if (t.status === "En cours") withdrawing -= t.amount;
  }
  return { withdrawn, withdrawing };
}

/**
 * Demande de retrait d'un clipper vers son moyen de paiement enregistré ; refusée si ses frais atteignent le montant. Le
 * moyen et le compte sont enregistrés avec la demande (comme le serveur) : l'équipe vire sur ce compte.
 */
export function requestWithdrawal({ db }: Ctx, user: UserRow, amount: number, instant: boolean) {
  const settings = getSettings(db);
  if (!user.payoutMethod || !user.payoutAccount) throw badRequest("Ajoutez d'abord un moyen de retrait (BaridiMob, CCP ou RIB) dans votre profil");
  if (amount < settings.minWithdraw) throw badRequest(`Le retrait minimum est de ${fmt(settings.minWithdraw)}`);
  const fee = instant ? instantFee(amount, settings.instantFeePercent, settings.instantMinFee) : 0;
  if (feeExceedsAmount(amount, fee)) throw badRequest(instantFeeTooHighText(amount, fee));
  const { available } = balances(db, user.id);
  if (amount > available) throw badRequest(`Solde disponible insuffisant (${fmt(available)})`);
  const id = newId();
  insertTransaction(db, {
    id, ref: newRef(), userId: user.id, type: "retrait", amount: -amount, fee, status: "En cours",
    method: user.payoutMethod, payoutAccount: user.payoutAccount, label: `Retrait ${instant ? "instantané " : ""}vers ${user.payoutMethod}`,
  });
  notifyRole(db, "admin", "💸", `${user.name} demande un retrait de ${fmt(amount)}${instant ? " (instantané)" : ""}.`, link.adminPayment(id));
  logActivity(db, "💸", `${user.name} a demandé un retrait de ${fmt(amount)}.`);
}

/**
 * Une agence annonce une recharge de son crédit par virement (Edahabia et CIB se paient en ligne, payments.ts). Le crédit
 * est ajouté quand l'équipe confirme la réception. Carte Visa / Mastercard : moyen retiré (lib/server/validation.ts).
 */
export function requestCredit({ db }: Ctx, user: UserRow, amount: number, method: string) {
  const id = newId(), ref = newRef();
  const label = `Recharge par ${method}`;
  insertTransaction(db, { id, ref, userId: user.id, type: "recharge", amount, status: "En cours", method, label });
  notifyRole(db, "admin", "🏦", `${user.name} annonce une recharge de ${fmt(amount)} par ${method} (réf. ${ref}).`, link.adminPayment(id));
  return ref;
}

/**
 * Validation d'une recharge encore « En cours » : seul endroit où une recharge devient « Validé » et où le crédit de
 * l'agence augmente, confirmation de l'équipe (reviewTransaction) ou paiement en ligne (settleOnlinePayment, payments.ts).
 * La facture de la recharge est créée ici (documents.ts).
 */
export function validateRecharge(db: Store, t: TxRow, actorId: string | null) {
  t.status = "Validé";
  userOf(db, t.userId).credit += t.amount;
  recordMoves(db, [rechargeMove(t, actorId)]);
  issueDocument(db, t);
}

/**
 * L'équipe traite un retrait (validé : reçu, et prime de parrainage au premier retrait d'un filleul) ou confirme une
 * recharge annoncée (virement ; ancienne recharge par carte Visa / Mastercard). Une recharge payée en ligne ne se traite pas à la main : Chargily
 * la confirme (ici, la page de paiement simulée). Validation : montant confirmé (`expectedAmount`) égal à celui de
 * l'opération, et retrait à risque (withdrawalRisks) payé seulement avec `confirmRisk` (409 sinon), trace au journal.
 * Refus : motif obligatoire, transmis au clipper ou à l'agence (le journal d'audit n'existe que sur le serveur).
 */
export function reviewTransaction({ db }: Ctx, admin: UserRow, id: string, decision: { approve: true; expectedAmount: number; confirmRisk?: boolean } | { approve: false; reason: string }) {
  const { approve } = decision;
  const t = db.transactions.find((x) => x.id === id);
  if (!t) throw notFound("Transaction introuvable");
  if (t.status !== "En cours" || t.type === "gain") throw badRequest("Cette transaction a déjà été traitée");
  if (t.provider === "chargily") throw badRequest("Paiement en ligne : confirmé automatiquement par Chargily");
  const reason = decision.approve ? "" : decision.reason.trim();
  if (!decision.approve && reason.length < AUDIT_REASON_MIN) throw badRequest(`Indiquez le motif du refus (${AUDIT_REASON_MIN} caractères minimum)`);
  let riskAccepted = "";
  if (decision.approve) {
    const amount = Math.abs(t.amount);
    if (decision.expectedAmount !== amount) throw conflict(amountChangedText(amount, decision.expectedAmount));
    if (t.type === "retrait") {
      // Demande d'avant le contrôle des frais (requestWithdrawal) : rien ne serait versé, elle ne peut qu'être rejetée.
      if (feeExceedsAmount(amount, t.fee)) throw badRequest(WITHDRAWAL_FEE_TOO_HIGH);
      // Virement sur le compte enregistré avec la demande, jamais sur celui du profil (qui a pu changer depuis).
      if (!t.payoutAccount?.trim()) throw badRequest(WITHDRAWAL_ACCOUNT_MISSING);
      const u = db.users.find((x) => x.id === t.userId);
      const risk = withdrawalRisks(u ?? { status: "Actif" }, db.publications.filter((p) => p.userId === t.userId));
      if (hasWithdrawalRisk(risk) && !decision.confirmRisk) throw conflict(WITHDRAWAL_RISK_UNCONFIRMED);
      if (hasWithdrawalRisk(risk)) riskAccepted = withdrawalRiskAcceptedText(amount, u?.name ?? "", withdrawalRiskDetail(risk), admin.name);
    }
  }
  if (t.type === "recharge" && approve) validateRecharge(db, t, admin.id);
  else {
    t.status = approve ? "Validé" : "Refusé";
    // Retrait versé : ses mouvements au registre (montant versé, frais), son reçu, puis la prime du parrain s'il s'agit du
    // premier retrait d'un filleul (referrals.ts). Refusé : aucun mouvement, le montant reste dans ses gains.
    if (approve) {
      recordMoves(db, withdrawalMoves(t, admin.id));
      issueDocument(db, t);
      rewardReferral(db, t, getSettings(db));
    }
  }
  const what = t.type === "retrait" ? `retrait de ${fmt(-t.amount)}` : `recharge de ${fmt(t.amount)}`;
  // Accord du participe : « le retrait » est validé, « la recharge » est validée.
  const done = `${approve ? "validé" : "refusé"}${t.type === "recharge" ? "e" : ""}`;
  const net = t.type === "retrait" && approve && t.fee ? ` (${fmt(-t.amount - t.fee)} versés après ${fmt(t.fee)} de frais)` : "";
  notify(db, t.userId, approve ? "✅" : "⚠️", approve ? `Votre ${what} a été ${done}${net}.` : `Votre ${what} a été ${done} : ${sentence(reason)}`, link.userTx(t.type, t.id));
  logActivity(db, approve ? "✅" : "🚫", `${what[0].toUpperCase()}${what.slice(1)} ${done} par ${admin.name}.`);
  if (riskAccepted) logActivity(db, "⚠️", riskAccepted);
}

// ---------- Profil et administration (profile.ts) ----------

export function updateProfile({ db }: Ctx, user: UserRow, input: {
  name?: string; contact?: string; country?: string; bio?: string; handles?: Handles; payoutMethod?: string; payoutAccount?: string;
  avatar?: string | null; cover?: string | null; locale?: Locale;
}) {
  const patch: Partial<UserRow> = {};
  if (input.name !== undefined) patch.name = input.name.trim();
  if (input.country !== undefined) patch.country = input.country;
  // Photo de profil (tous les comptes, l'admin compris), couverture (agences seulement), langue de l'interface.
  if (input.avatar !== undefined) patch.avatar = storeImage(input.avatar, user.avatar);
  if (user.role === "agence" && input.cover !== undefined) patch.cover = storeImage(input.cover, user.cover);
  if (input.locale !== undefined) patch.locale = input.locale;
  if (user.role === "agence" && input.contact !== undefined) patch.contact = input.contact.trim();
  // Bio : présentation du clipper (vue par les marques) ou de l'agence (vue par les clippers sur sa page).
  if (input.bio !== undefined && (user.role === "clipper" || user.role === "agence")) patch.bio = input.bio.trim();
  // Comptes sociaux (handles) : plus modifiables ici, ils suivent les comptes vérifiés (addSocialAccount…).
  if (user.role === "clipper") {
    if (input.payoutMethod !== undefined) patch.payoutMethod = input.payoutMethod;
    if (input.payoutAccount !== undefined) patch.payoutAccount = input.payoutAccount.trim();
  }
  if (patch.name === "") throw badRequest("Le nom est obligatoire");
  const previousName = user.name;
  // Moyen ou compte de retrait changé pendant qu'un retrait attend l'équipe : noté au journal (comme le serveur) ; ce
  // retrait garde le compte de sa demande.
  const payoutChanged = (patch.payoutMethod !== undefined && patch.payoutMethod !== user.payoutMethod) || (patch.payoutAccount !== undefined && patch.payoutAccount !== user.payoutAccount);
  if (payoutChanged && db.transactions.some((t) => t.userId === user.id && t.type === "retrait" && t.status === "En cours")) logActivity(db, "💳", payoutChangedText(patch.name ?? user.name));
  Object.assign(userOf(db, user.id), patch);
  if (user.role === "agence" && patch.name && patch.name !== previousName) {
    for (const c of db.campaigns) if (c.ownerId === user.id) c.brand = patch.name;
  }
}

export function setUserStatus({ db }: Ctx, admin: UserRow, id: string, status: "Actif" | "Suspendu") {
  const u = db.users.find((x) => x.id === id);
  if (!u) throw notFound("Utilisateur introuvable");
  if (u.role === "admin") throw badRequest("Un administrateur ne peut pas être suspendu");
  u.status = status;
  if (status === "Suspendu" && db.session?.userId === id) destroySession(db);
  notify(db, id, status === "Actif" ? "✅" : "⛔", status === "Actif" ? "Votre compte a été réactivé." : "Votre compte a été suspendu.", link.home(u.role));
  logActivity(db, status === "Actif" ? "✅" : "⛔", `${u.name} a été ${status === "Actif" ? "réactivé" : "suspendu"} par ${admin.name}.`);
}

// ---------- Badge de vérification des agences (verification.ts) ----------

/** Une agence demande le badge bleu, avec un message facultatif pour l'équipe (et redemande après un refus). */
export function requestVerification({ db }: Ctx, user: UserRow, message?: string) {
  if (user.verification === "pending") throw badRequest("Votre demande est déjà en cours d'examen");
  if (user.verification === "verified") throw badRequest("Votre agence est déjà vérifiée");
  Object.assign(userOf(db, user.id), { verification: "pending", verificationNote: message?.trim() || null } satisfies Partial<UserRow>);
  notifyRole(db, "admin", "🛡️", `${user.name} demande le badge de vérification.`, link.adminUser(user.id));
  logActivity(db, "🛡️", `${user.name} demande le badge de vérification.`);
}

/** L'équipe accorde le badge (avec ou sans demande), refuse une demande (motif obligatoire) ou retire le badge. */
export function reviewVerification({ db }: Ctx, admin: UserRow, id: string, input: { decision: "approve" | "reject" | "revoke"; reason?: string }) {
  const u = db.users.find((x) => x.id === id);
  if (!u) throw notFound("Utilisateur introuvable");
  if (u.role !== "agence") throw badRequest("Seules les agences peuvent être vérifiées");
  const reason = input.reason?.trim() ?? "";
  const allowed = { approve: u.verification !== "verified", reject: u.verification === "pending", revoke: u.verification === "verified" }[input.decision];
  if (!allowed) throw badRequest("Action impossible pour ce compte");
  if (input.decision === "approve") {
    Object.assign(u, { verification: "verified", verificationNote: null } satisfies Partial<UserRow>);
    notify(db, u.id, "🛡️", "Votre agence est maintenant vérifiée : le badge bleu s'affiche à côté de son nom.", link.agencyProfile());
    logActivity(db, "🛡️", `Badge de vérification accordé à ${u.name} par ${admin.name}.`);
  } else if (input.decision === "reject") {
    if (reason.length < 3) throw badRequest("Indiquez le motif du refus");
    Object.assign(u, { verification: "rejected", verificationNote: reason } satisfies Partial<UserRow>);
    notify(db, u.id, "⚠️", `Votre demande de badge de vérification a été refusée : ${sentence(reason)}`, link.agencyProfile());
    logActivity(db, "🛡️", `Demande de badge de ${u.name} refusée par ${admin.name}.`);
  } else {
    Object.assign(u, { verification: "none", verificationNote: reason || null } satisfies Partial<UserRow>);
    notify(db, u.id, "⚠️", reason ? `Le badge de vérification de votre agence a été retiré : ${sentence(reason)}` : "Le badge de vérification de votre agence a été retiré.", link.agencyProfile());
    logActivity(db, "🛡️", `Badge de vérification retiré à ${u.name} par ${admin.name}.`);
  }
}

// ---------- Vérification des clippers (clipper-review.ts) ----------
// Mêmes règles que le serveur ; pas de journal d'audit hors ligne, et les justificatifs restent en data URL dans la
// ligne de l'historique (pas de table media dans cette version).

/** Historique de l'examen d'un clipper, du plus ancien au plus récent ; withAuthors : nom de l'auteur (équipe). */
export function clipperReviewHistory(db: Store, userId: string, withAuthors = false) {
  return db.clipperReviews.filter((r) => r.userId === userId).map((r) => ({
    id: r.id, kind: r.kind, status: clipperReviewStatus(r.status), message: r.message, files: r.files, at: new Date(r.createdAt).toISOString(),
    ...(withAuthors ? { authorName: db.users.find((u) => u.id === r.authorId)?.name ?? null } : {}),
  }));
}

/** Fiche d'examen d'un clipper pour l'équipe : statut, note en cours, historique avec ses auteurs. */
export function clipperReviewFor({ db }: Ctx, id: string) {
  const u = db.users.find((x) => x.id === id);
  if (!u || u.anonymizedAt !== null) throw notFound("Utilisateur introuvable");
  if (u.role !== "clipper") throw badRequest(CLIPPER_ONLY);
  return { status: clipperReviewStatus(u.verification), note: u.verificationNote, history: clipperReviewHistory(db, u.id, true) };
}

/** Décision de l'équipe : en cours d'examen, vérifié, refusé (motif obligatoire) ou informations demandées. */
export function decideClipperReview({ db }: Ctx, admin: UserRow, id: string, input: { status: ClipperDecision; message?: string }) {
  const u = db.users.find((x) => x.id === id);
  if (!u || u.anonymizedAt !== null) throw notFound("Utilisateur introuvable");
  if (u.role !== "clipper") throw badRequest(CLIPPER_ONLY);
  const note = input.message?.trim() ?? "", next = input.status;
  const error = clipperDecisionError(clipperReviewStatus(u.verification), next, note);
  if (error) throw badRequest(error);
  Object.assign(u, { verification: next, verificationNote: next === "rejected" || next === "info" ? note : null } satisfies Partial<UserRow>);
  db.clipperReviews.push({ id: newId(), userId: u.id, authorId: admin.id, kind: "decision", status: next, message: note || null, files: [], createdAt: Date.now() });
  const notice = clipperDecisionNotice(next, note);
  if (notice) notify(db, u.id, notice.icon, notice.text, link.clipperVerification());
  logActivity(db, "🪪", clipperDecisionActivity(next, u.name, admin.name));
}

/** Réponse du clipper à une demande d'informations : le profil repasse « en attente d'examen », l'équipe est prévenue. */
export function answerClipperReview({ db }: Ctx, user: UserRow, input: { message: string; files: string[] }) {
  const me = userOf(db, user.id);
  if (me.role !== "clipper") throw badRequest(CLIPPER_ONLY);
  if (me.verification !== "info") throw badRequest(CLIPPER_ANSWER_CLOSED);
  Object.assign(me, { verification: "pending", verificationNote: null } satisfies Partial<UserRow>);
  db.clipperReviews.push({ id: newId(), userId: me.id, authorId: me.id, kind: "reponse", status: "pending", message: input.message.trim(), files: input.files, createdAt: Date.now() });
  notifyRole(db, "admin", "🪪", clipperAnsweredText(me.name), link.adminClipperReview(me.id));
}

// ---------- Comptes sociaux des clippers (social.ts) ----------
// Hors ligne, la vérification est toujours simulée (aucun appel aux plateformes) : elle réussit, avec les mêmes
// contrôles que le serveur (compte d'un autre clipper, compte déjà vérifié…). Messages et profil : lib/server/rules.ts.

function assertFree(db: Store, platform: string, handle: string, userId: string) {
  if (db.social.some((a) => a.platform === platform && a.handle === handle && a.status === "verified" && a.userId !== userId)) throw badRequest(SOCIAL_TAKEN);
}

/** Ajout d'un compte (ou nouvel identifiant d'un compte en attente, qui garde son code) : renvoie son code « CB-XXXX ». */
export function addSocialAccount({ db }: Ctx, user: UserRow, input: { platform: string; handle: string }) {
  const handle = normalizeHandle(input.platform, input.handle);
  if (!handle) throw badRequest(HANDLE_INVALID);
  assertFree(db, input.platform, handle, user.id);
  const mine = db.social.find((a) => a.userId === user.id && a.platform === input.platform);
  if (mine?.status === "verified") throw badRequest(socialVerifiedExistsText(input.platform));
  if (mine) {
    Object.assign(mine, { handle, checkedAt: null, externalId: null });
    return { id: mine.id, code: mine.code };
  }
  const id = newId(), code = newSocialCode(db);
  db.social.push({ id, userId: user.id, platform: input.platform, handle, code, status: "pending", verifiedAt: null, checkedAt: null, externalId: null, createdAt: Date.now() });
  return { id, code };
}

/** Vérification simulée : le compte devient vérifié et son « @compte » s'affiche dans le profil (handles). */
export function verifySocialAccount({ db }: Ctx, user: UserRow, id: string) {
  const a = db.social.find((x) => x.id === id && x.userId === user.id);
  if (!a) throw notFound(SOCIAL_NOT_FOUND);
  if (a.status === "verified") throw badRequest(SOCIAL_ALREADY_VERIFIED);
  assertFree(db, a.platform, a.handle, user.id);
  const now = Date.now(), me = userOf(db, user.id);
  Object.assign(a, { status: "verified", verifiedAt: now, checkedAt: now });
  me.handles = handlesAfterVerify(me.handles, a.platform, a.handle);
  logActivity(db, "🛡️", socialVerifiedText(me.name, a.platform, a.handle));
  return { simulated: true };
}

/** Retrait d'un compte ; un compte vérifié disparaît aussi du profil (handles). */
export function removeSocialAccount({ db }: Ctx, user: UserRow, id: string) {
  const a = db.social.find((x) => x.id === id && x.userId === user.id);
  if (!a) throw notFound(SOCIAL_NOT_FOUND);
  db.social.splice(db.social.indexOf(a), 1);
  if (a.status !== "verified") return;
  const me = userOf(db, user.id), handles = handlesAfterRemove(me.handles, a.platform, a.handle);
  if (handles) me.handles = handles;
  logActivity(db, "🗑️", socialRemovedText(me.name, a.platform, a.handle));
}

export function markNotificationsRead({ db }: Ctx, userId: string, ids?: string[]) {
  for (const n of db.notifications) if (n.userId === userId && (!ids?.length || ids.includes(n.id))) n.read = true;
}
