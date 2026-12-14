// Envoi des emails par l'API de Resend (https://resend.com/docs/api-reference/emails/send-email). Resend est obligatoire
// en production : sans RESEND_API_KEY ni EMAIL_FROM, le serveur refuse de démarrer (lib/server/config.ts). En
// développement et dans les tests, sans clé, l'email est affiché dans la console du serveur au lieu d'être envoyé.
// Un envoi qui échoue n'est jamais présenté comme réussi : EmailError (503, message traduit par l'interface), détail
// dans les journaux du serveur (jamais le contenu de l'email, qui peut contenir un code).
// Sur le staging seulement, EMAIL_REDIRECT_TO envoie tous les emails à une seule boîte (emailRedirect, lib/server/config.ts).
import { BRAND_NAME, BRAND_SLUG } from "../brand";
import { emailRedirect } from "./config";
import { ApiError } from "./http";

export const EMAIL_FAILED = "L'email n'a pas pu être envoyé. Réessayez dans quelques minutes.";

/** Échec de l'envoi d'un email (refus de Resend, quota atteint, réseau, délai dépassé) : 503 pour la personne. */
export class EmailError extends ApiError {
  constructor(public detail: string) {
    super(503, EMAIL_FAILED);
  }
}

const RESEND_URL = "https://api.resend.com/emails";
/** Délai d'une tentative : Resend répond d'habitude en moins d'une seconde. */
const TIMEOUT_MS = 6_000;
/** Réponses qui valent un second essai (avec la même clé d'idempotence : jamais deux emails pour un envoi). */
const RETRYABLE = new Set(["rate_limit_exceeded", "concurrent_idempotent_requests", "application_error", "service_unavailable"]);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Envoie un email texte, à une adresse ou à plusieurs (alertes de l'équipe). `idempotencyKey` (1 à 256 caractères) : clé
 * propre à cet envoi, gardée 24 heures par Resend ; un second essai avec la même clé ne renvoie pas l'email s'il était
 * déjà parti (réponse perdue, délai dépassé).
 * Deux essais au plus, avec une clé d'idempotence et pour une erreur passagère seulement ; sinon EmailError.
 * Staging : avec EMAIL_REDIRECT_TO, l'email part à cette seule boîte, et ses vrais destinataires sont rappelés dans l'objet.
 */
export async function sendEmail(to: string | string[], subject: string, text: string, { idempotencyKey }: { idempotencyKey?: string } = {}) {
  const redirect = emailRedirect();
  if (redirect) {
    subject = `[Staging, pour ${[to].flat().join(", ")}] ${subject}`;
    to = redirect;
  }
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    if (process.env.NODE_ENV === "production") {
      console.error("[email] échec de l'envoi : RESEND_API_KEY absente");
      throw new EmailError("RESEND_API_KEY absente");
    }
    console.info(`[email] À : ${to}\n[email] Objet : ${subject}\n${text}`);
    return;
  }
  const body = JSON.stringify({ from: process.env.EMAIL_FROM ?? `${BRAND_NAME} <no-reply@clipboost.dz>`, to, subject, text });
  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
    // Exigé par Resend (403 sans lui).
    "User-Agent": `${BRAND_SLUG}-server/1.0`,
    ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
  };
  let detail = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    let retry = false, wait = 1_000;
    try {
      const res = await fetch(RESEND_URL, { method: "POST", headers, body, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.ok) return;
      const error = (await res.json().catch(() => ({}))) as { name?: string; message?: string };
      detail = `${res.status} ${error.name ?? ""} ${error.message ?? ""}`.trim();
      // Quota du jour ou du mois atteint (429 aussi), clé ou expéditeur refusés : inutile de réessayer.
      retry = Boolean(idempotencyKey) && (RETRYABLE.has(error.name ?? "") || (res.status >= 500 && !error.name));
      const after = Number(res.headers.get("retry-after"));
      if (after > 0) wait = after * 1_000;
    } catch (err) {
      // Réseau coupé ou délai dépassé : l'email est peut-être parti, la clé d'idempotence évite un doublon.
      detail = `${(err as Error).name} ${(err as Error).message}`;
      retry = Boolean(idempotencyKey);
    }
    console.error(`[email] échec de l'envoi (essai ${attempt} sur 2) : ${detail}`);
    if (!retry || attempt === 2 || wait > 3_000) break;
    await sleep(wait);
  }
  throw new EmailError(detail);
}
