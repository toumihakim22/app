// Suivi des erreurs du serveur, sans service extérieur : chaque erreur inattendue (réponse 500 d'une route, erreur d'une
// page, paiement en ligne d'un montant inattendu, API de Chargily ou d'une plateforme en erreur, clôture du classement en
// échec, email non envoyé…) est :
// - écrite dans les journaux du serveur, tout de suite (« [erreur] <source> : », avec sa pile) ;
// - comptée dans la table server_errors : une ligne par sorte d'erreur (empreinte de sa source et de son message sans les
//   nombres ni les identifiants), avec le dernier message, le nombre d'occurrences, la première et la dernière fois ;
//   l'équipe voit les erreurs des dernières 24 heures dans la vue d'ensemble de l'espace Admin ;
// - envoyée par email à ALERT_EMAIL (une ou plusieurs adresses séparées par des virgules) : au plus une alerte par heure
//   et par sorte d'erreur, et 20 alertes par heure en tout (quota d'emails de Resend). Les échecs d'envoi des emails ne
//   sont pas envoyés par email (le canal est en panne) : GET /api/health les signale (services/health.ts).
// L'enregistrement et l'alerte sont faits après la réponse (after de Next.js) : la réponse d'erreur n'attend ni la base
// ni l'email. Le suivi ne fait jamais échouer la requête qui l'appelle : sans base, l'erreur reste dans les journaux.
import { createHash, randomInt } from "node:crypto";
import { after } from "next/server";
import { and, desc, eq, gte, isNull, lte, or, sql } from "drizzle-orm";
import { BRAND_NAME } from "../brand";
import { getDb, schema } from "./db";
import { EmailError, sendEmail } from "./email";
import { countEvent } from "./rate-limit";

const HOUR = 3_600_000;
/** Source des échecs d'envoi des emails : comptés pour GET /api/health, jamais envoyés par email. */
export const EMAIL_SOURCE = "email";
/** Compteur des échecs d'envoi des emails (fenêtre de 15 minutes, lu par GET /api/health). */
export const EMAIL_FAILURES = { name: "emailFailures", subject: "all", windowMs: 15 * 60_000 } as const;
/** Alertes par email : au plus une par heure et par sorte d'erreur, ALERTS_PER_HOUR en tout. */
export const ALERTS_PER_HOUR = 20;
/** Délai d'enregistrement d'une erreur : une base qui ne répond plus ne retient pas la tâche. */
const RECORD_TIMEOUT_MS = 3_000;

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/**
 * Forme d'un message sans ce qui change d'une occurrence à l'autre : références de transaction (T-XXXXXXXX, ou
 * T-XXXXXX pour les plus anciennes), identifiants
 * (16 caractères de newId, ou identifiants plus longs avec des chiffres : checkout de Chargily, UUID), nombres.
 * « Clip 4k2… introuvable » et « Clip 9xq… introuvable » sont la même sorte d'erreur.
 */
export const normalizeError = (s: string) => s
  .replace(/\bT-(?:[0-9A-Z]{8}|[0-9A-Z]{6})\b/g, "T-…")
  .replace(/\b(?=[\w-]*\d)[\w-]{17,}\b/g, ":id")
  .replace(/\b[0-9a-z]{16}\b/g, ":id")
  .replace(/\d+/g, "#");

/** Empreinte d'une sorte d'erreur : sa source et son message normalisés. */
export const errorFingerprint = (source: string, message: string) => createHash("sha256").update(`${normalizeError(source)}\n${normalizeError(message)}`).digest("hex").slice(0, 32);

/** Adresses des alertes (ALERT_EMAIL, séparées par des virgules). */
export const alertRecipients = (value = process.env.ALERT_EMAIL ?? "") => value.split(",").map((a) => a.trim()).filter(Boolean);

/** `promise`, ou une erreur passé `ms` millisecondes (une base qui ne répond plus ne retient pas l'appelant). */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`délai de ${ms} ms dépassé`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Tâche lancée après la réponse (after de Next.js, qui garde la fonction en vie jusqu'à sa fin). Hors d'une requête
 * (script, tests, tâche lancée par la crontab, onRequestError), elle est faite tout de suite.
 */
export async function afterResponse(task: () => Promise<void>) {
  try {
    after(task);
  } catch {
    await task();
  }
}

/**
 * Enregistre une erreur inattendue : journaux du serveur, table server_errors, alerte par email (sauf `alert: false`).
 * `source` dit où elle est arrivée (« GET /api/state », « chargily », « classement »…). Ne lève jamais d'erreur.
 */
export async function captureError(source: string, err: unknown, { alert = true } = {}): Promise<void> {
  console.error(`[erreur] ${source} :`, err);
  try {
    await afterResponse(() => track(source, err, alert));
  } catch (inner) {
    console.error("[erreur] suivi impossible (erreur gardée dans les journaux seulement) :", inner instanceof Error ? inner.message : inner);
  }
}

/** Sortes d'erreur dont l'alerte est en cours dans cette instance : une rafale de la même erreur n'en prépare qu'une. */
const alerting = new Set<string>();

/**
 * Message et pile gardés en base et envoyés dans l'alerte. Une requête SQL en échec (DrizzleQueryError : « Failed query:
 * … params: … ») perd ses paramètres, qui peuvent être des données personnelles (email, message), et commence par sa
 * cause PostgreSQL (« relation "campaigns" does not exist »). Les journaux du serveur gardent l'erreur complète.
 */
export function errorDetails(err: unknown) {
  const e = err instanceof Error ? err : new Error(String(err));
  const hideParams = (s: string) => s.replace(/\nparams: [\s\S]*?(?=\n {4}at |$)/, "\nparams: …");
  const cause = e.message.startsWith("Failed query:") && e.cause instanceof Error ? `${e.cause.message} · ` : "";
  return { message: clip(cause + hideParams(e.message || e.name), 1_000), stack: e.stack ? clip(hideParams(e.stack), 4_000) : null };
}

async function track(source: string, err: unknown, alert: boolean) {
  try {
    const { message, stack } = errorDetails(err);
    const fingerprint = errorFingerprint(source, message);
    await withTimeout(record(fingerprint, clip(normalizeError(source), 200), message, stack), RECORD_TIMEOUT_MS);
    if (source === EMAIL_SOURCE) await withTimeout(countEvent(EMAIL_FAILURES.name, EMAIL_FAILURES.subject, EMAIL_FAILURES.windowMs), RECORD_TIMEOUT_MS);
    else if (alert && alertRecipients().length && !alerting.has(fingerprint)) {
      alerting.add(fingerprint);
      try {
        await sendAlert(fingerprint);
      } finally {
        alerting.delete(fingerprint);
      }
    }
  } catch (inner) {
    console.error("[erreur] suivi impossible (erreur gardée dans les journaux seulement) :", inner instanceof Error ? inner.message : inner);
  }
}

async function record(fingerprint: string, source: string, message: string, stack: string | null) {
  const db = await getDb(), E = schema.serverErrors;
  await db.insert(E).values({ fingerprint, source, message, stack })
    .onConflictDoUpdate({ target: E.fingerprint, set: { message, stack, count: sql`${E.count} + 1`, lastSeen: sql`now()` } });
  // De temps en temps, les sortes d'erreur plus vues depuis 30 jours sont supprimées.
  if (randomInt(50) === 0) await purgeOldServerErrors();
}

/**
 * Alerte par email pour une sorte d'erreur : au plus une par heure, sur toutes les instances (la ligne n'est marquée
 * qu'une fois), et ALERTS_PER_HOUR en tout. Un échec de l'envoi est compté comme échec d'email (GET /api/health).
 */
async function sendAlert(fingerprint: string) {
  try {
    const db = await getDb(), E = schema.serverErrors;
    const [row] = await db.update(E).set({ alertedAt: sql`now()` })
      .where(and(eq(E.fingerprint, fingerprint), or(isNull(E.alertedAt), lte(E.alertedAt, sql`now() - interval '1 hour'`))))
      .returning();
    if (!row) return;
    if ((await countEvent("alertEmails", "all", HOUR)) > ALERTS_PER_HOUR) {
      console.warn(`[erreur] alerte non envoyée : ${ALERTS_PER_HOUR} alertes déjà envoyées cette heure-ci`);
      return;
    }
    const site = process.env.APP_URL ? `\n\nEspace Admin : ${process.env.APP_URL.replace(/\/+$/, "")}/espace#/admin` : "";
    const text = `Erreur du serveur ${BRAND_NAME} : ${row.source}\n\n${row.message}\n\n`
      + `Occurrences : ${row.count} (première le ${row.firstSeen.toISOString()}, dernière le ${row.lastSeen.toISOString()}).\n`
      + `Pas d'autre alerte pour cette erreur pendant une heure. Détail et pile dans les journaux du serveur.${site}`;
    await sendEmail(alertRecipients(), `[${BRAND_NAME}] Erreur du serveur : ${row.source}`, text, { idempotencyKey: `alerte-${fingerprint}-${Math.floor(Date.now() / HOUR)}` });
  } catch (err) {
    console.error("[erreur] alerte non envoyée :", err instanceof Error ? err.message : err);
    if (err instanceof EmailError) await track(EMAIL_SOURCE, new Error(`alerte : ${err.detail}`), false);
  }
}

/** Erreurs des dernières 24 heures pour l'équipe (vue d'ensemble) : les `limit` plus récentes et le nombre de sortes. */
export async function recentServerErrors(limit = 5) {
  const db = await getDb(), E = schema.serverErrors;
  const since = sql`now() - interval '24 hours'`;
  const rows = await db.select({ source: E.source, message: E.message, count: E.count, lastSeen: E.lastSeen }).from(E)
    .where(gte(E.lastSeen, since)).orderBy(desc(E.lastSeen)).limit(limit);
  const [all] = await db.select({ kinds: sql<number>`count(*)::integer` }).from(E).where(gte(E.lastSeen, since));
  return { kinds: all?.kinds ?? 0, recent: rows.map((r) => ({ ...r, lastSeen: r.lastSeen.toISOString() })) };
}

/** Supprime les sortes d'erreur plus vues depuis `days` jours (la table ne grossit pas sans fin). */
export async function purgeOldServerErrors(days = 30) {
  const db = await getDb(), E = schema.serverErrors;
  return (await db.delete(E).where(lte(E.lastSeen, sql`now() - ${days}::integer * interval '1 day'`)).returning({ f: E.fingerprint })).length;
}
