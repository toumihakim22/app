// Limites de requêtes partagées par toutes les instances du serveur et conservées en base (table rate_limits) : une
// limite tient même si l'hébergeur lance plusieurs instances ou redémarre le serveur, ce que la table en mémoire de
// chaque instance ne garantissait pas. Fenêtre fixe : la première requête d'un sujet ouvre une fenêtre de `windowMs`,
// chaque requête de la fenêtre est comptée (réussie ou non) et, au-delà de `max`, refusée (429, en-tête Retry-After)
// jusqu'à la fin de la fenêtre. La connexion et le code de la double authentification rendent leurs essais réussis
// (forgive) : seuls leurs échecs comptent. L'heure de référence est celle de PostgreSQL : toutes les instances partagent
// la même.
import { createHash, randomInt } from "node:crypto";
import { and, eq, gt, lte, sql } from "drizzle-orm";
import { getDb, schema } from "./db";
import { ApiError } from "./http";

const MIN = 60_000, HOUR = 60 * MIN;

/**
 * [max, windowMs] de chaque limite, et son sujet. Codes email : par boîte mail (mailboxKey : « a+1@gmail.com » et
 * « a@gmail.com » sont la même boîte), qu'un compte existe ou non (le mot de passe oublié ne révèle pas les comptes
 * inscrits). Connexion (échecs seulement) : par adresse IP et email, par adresse IP seule (un même appareil qui essaie
 * beaucoup de comptes) et par email seul (essais répartis sur beaucoup d'adresses IP) ; depuis un appareil déjà connu
 * du compte, par appareil au lieu de l'email seul : un tiers qui essaie des mots de passe ne bloque pas le titulaire.
 */
export const LIMITS = {
  login: [10, 15 * MIN], // adresse IP + email
  loginEmail: [30, HOUR], // email (appareil inconnu du compte)
  loginDevice: [10, 15 * MIN], // appareil connu du compte (cookie cb_device), à la place de loginEmail
  loginIp: [100, 15 * MIN], // adresse IP
  twoFactor: [5, HOUR], // compte de l'équipe : codes de la double authentification (échecs seulement)
  twoFactorIp: [20, 15 * MIN], // adresse IP : codes de la double authentification (échecs seulement)
  oauth: [30, 15 * MIN], // adresse IP
  signup: [10, 15 * MIN], // adresse IP
  emailCode: [5, HOUR], // boîte mail : codes d'inscription et de mot de passe oublié envoyés
  codeResend: [1, MIN], // boîte mail : un code par minute (double clic, « Renvoyer le code » répété), message dédié
  verify: [20, 15 * MIN], // adresse IP
  forgot: [5, 15 * MIN], // adresse IP
  reset: [10, 15 * MIN], // adresse IP
  password: [10, 15 * MIN], // compte
  social: [30, HOUR], // compte : comptes sociaux ajoutés
  socialVerify: [10, 15 * MIN], // compte
  clip: [30, HOUR], // compte : envois de clips
  appeal: [10, HOUR], // compte
  message: [60, 10 * MIN], // compte
  checkout: [10, 15 * MIN], // compte : paiements en ligne créés ou repris
  credit: [10, HOUR], // compte : recharges annoncées
  budget: [20, HOUR], // compte : budgets ajoutés aux campagnes
  withdrawal: [10, HOUR], // compte : retraits demandés
  profile: [30, 15 * MIN], // compte : profil et moyen de retrait modifiés
  review: [120, 10 * MIN], // compte de l'équipe : retraits payés, recharges confirmées ou refusées
  trackViews: [5, 15 * MIN], // compte de l'équipe : relevés des vues lancés à la main
  referral: [60, 15 * MIN], // adresse IP : liens de parrainage consultés
} as const satisfies Record<string, readonly [max: number, windowMs: number]>;

export type LimitName = keyof typeof LIMITS;

export const TOO_MANY = "Trop de tentatives, réessayez dans quelques minutes";
export const CODE_JUST_SENT = "Un code vient d'être envoyé à cette adresse. Patientez une minute avant d'en demander un autre.";
/** Message propre à une limite (sinon TOO_MANY). */
const MESSAGES: Partial<Record<LimitName, string>> = { codeResend: CODE_JUST_SENT };

/** Clé d'une limite pour un sujet : le sujet (adresse IP, email, identifiant de compte) n'est gardé qu'en empreinte. */
export const rateLimitKey = (name: string, subject: string) => `${name}:${createHash("sha256").update(subject).digest("base64url")}`;

/** Une fois sur PURGE_ONE_IN, l'appel supprime aussi les fenêtres écoulées : la table ne grossit pas sans fin. */
const PURGE_ONE_IN = 200;

/**
 * Compte une requête de `subject` pour la limite `name` et la refuse (ApiError 429 avec Retry-After, en secondes)
 * au-delà du maximum de la fenêtre en cours. Atomique : deux instances qui comptent en même temps obtiennent deux
 * nombres différents (une seule ligne, verrouillée le temps de l'écriture), donc jamais plus de `max` requêtes passent.
 */
export async function rateLimit(name: LimitName, subject: string): Promise<void> {
  const [max, windowMs] = LIMITS[name];
  const row = await hit(name, subject, windowMs);
  if (row.count > max) throw new ApiError(429, MESSAGES[name] ?? TOO_MANY, { "Retry-After": String(row.retryAfter) });
}

/** Compte un de plus pour `name` et `subject` dans la fenêtre en cours (une nouvelle fenêtre de `windowMs` si elle est écoulée). */
async function hit(name: string, subject: string, windowMs: number) {
  const db = await getDb(), R = schema.rateLimits;
  const expired = sql`${R.resetAt} <= now()`;
  const [row] = await db
    .insert(R)
    .values({ key: rateLimitKey(name, subject), count: 1, resetAt: sql`now() + ${windowMs}::integer * interval '1 millisecond'` })
    .onConflictDoUpdate({
      target: R.key,
      set: {
        count: sql`case when ${expired} then 1 else ${R.count} + 1 end`,
        resetAt: sql`case when ${expired} then excluded.reset_at else ${R.resetAt} end`,
      },
    })
    .returning({ count: R.count, retryAfter: sql<number>`greatest(1, ceil(extract(epoch from ${R.resetAt} - now())))::integer` });
  if (randomInt(PURGE_ONE_IN) === 0) await purgeExpiredRateLimits().catch((err) => console.error("[rate-limit] purge", err));
  return row;
}

/**
 * Rend une requête comptée par rateLimit dans la fenêtre en cours (connexion réussie : seuls les échecs comptent). La
 * requête a d'abord été comptée, comme toute autre : des essais simultanés ne dépassent jamais `max`, même avant d'être
 * vérifiés.
 */
export async function forgive(name: LimitName, subject: string): Promise<void> {
  const db = await getDb(), R = schema.rateLimits;
  await db.update(R).set({ count: sql`greatest(${R.count} - 1, 0)` }).where(and(eq(R.key, rateLimitKey(name, subject)), gt(R.resetAt, sql`now()`)));
}

/**
 * Compteur d'événements partagé par toutes les instances (même table et même écriture atomique que les limites) : compte
 * un événement de plus et renvoie le nombre d'événements de la fenêtre en cours (suivi des erreurs : échecs d'envoi des
 * emails, alertes envoyées).
 */
export const countEvent = async (name: string, subject: string, windowMs: number) => (await hit(name, subject, windowMs)).count;

/** Nombre d'événements de la fenêtre en cours (0 si elle est écoulée ou n'a jamais commencé), sans en compter un de plus. */
export async function eventsInWindow(name: string, subject: string): Promise<number> {
  const db = await getDb(), R = schema.rateLimits;
  const [row] = await db.select({ count: R.count }).from(R).where(and(eq(R.key, rateLimitKey(name, subject)), gt(R.resetAt, sql`now()`)));
  return row?.count ?? 0;
}

/** Supprime les fenêtres écoulées (une ligne écoulée vaut une ligne absente) ; renvoie le nombre de lignes supprimées. */
export async function purgeExpiredRateLimits(): Promise<number> {
  const db = await getDb(), R = schema.rateLimits;
  return (await db.delete(R).where(lte(R.resetAt, sql`now()`)).returning({ key: R.key })).length;
}
