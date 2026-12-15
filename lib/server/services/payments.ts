// Paiement en ligne des recharges des agences (carte Edahabia ou CIB) via Chargily Pay (lib/server/chargily.ts).
// La recharge est créée « En cours » (provider « chargily »), l'agence paie sur la page de Chargily, puis le webhook
// la valide (crédit ajouté) ou la refuse. Sans CHARGILY_SECRET_KEY : mode simulé, une page de l'app (#/agence/paiement/<id>)
// remplace celle de Chargily et l'agence y choisit l'issue du paiement (développement et tests seulement : voir simulatedMode).
// L'équipe ne traite pas ces recharges à la main.
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "../db";
import type { PaymentEventOutcome } from "../db/schema";
import type { User } from "../auth";
import {
  CHARGILY_CURRENCY, chargilyConfigured, chargilyLivemode, checkoutOutcome, createCheckout, getCheckout, parseEvent, verifySignature,
  type ChargilyEvent, type Checkout, type OnlineMethod,
} from "../chargily";
import { logActivity, notify, notifyTeam } from "../events";
import { ApiError, badRequest, forbidden, notFound } from "../http";
import { newId, newRef } from "../ids";
import { link } from "../links";
import { captureError } from "../monitoring";
import { simulationAllowed } from "../simulation";
import { validateRecharge } from "./wallet";
import { BRAND_NAME } from "../../brand";

const T = schema.transactions;
const fmt = (n: number) => `${n.toLocaleString("fr-FR").replace(/\u202f|\xa0/g, " ")} DA`;
const unavailable = () => new ApiError(502, "Paiement en ligne indisponible pour le moment : réessayez ou payez par virement bancaire");
/**
 * Mode simulé : sans clé Chargily, en développement et dans les tests seulement (lib/server/simulation.ts). Ailleurs, il
 * permettrait à une agence de se créditer sans payer : le paiement en ligne y est refusé tant que CHARGILY_SECRET_KEY
 * n'est pas définie.
 */
function simulatedMode() {
  if (chargilyConfigured()) return false;
  if (!simulationAllowed()) throw new ApiError(503, "Paiement en ligne non configuré");
  return true;
}

/**
 * Début d'un paiement en ligne : recharge « En cours » puis page de paiement de Chargily (retour sur la recharge dans
 * Budget, webhook sur /api/payments/chargily/webhook). Mode simulé : l'adresse est la page de paiement simulée de l'app.
 * Si Chargily refuse ou ne répond pas, la recharge est effacée (rien n'a été payé) et l'erreur est renvoyée.
 */
export async function startOnlineTopUp(user: User, amount: number, method: OnlineMethod, origin: string) {
  const simulated = simulatedMode();
  const db = await getDb();
  const id = newId(), ref = newRef();
  await db.insert(T).values({ id, ref, userId: user.id, type: "recharge", amount, status: "En cours", method, label: `Recharge par ${method}`, provider: "chargily" });
  if (simulated) return { id, ref, checkoutUrl: link.agencyPayment(id), simulated: true };
  try {
    const back = `${origin}/espace${link.agencyBudget(id)}`;
    const checkout = await createCheckout({
      amount, method, transactionId: id, description: `Recharge ${BRAND_NAME} ${ref}`, locale: user.locale,
      successUrl: back, failureUrl: back, webhookUrl: `${origin}/api/payments/chargily/webhook`,
    });
    await db.update(T).set({ providerRef: checkout.id }).where(eq(T.id, id));
    return { id, ref, checkoutUrl: checkout.checkoutUrl, simulated: false };
  } catch (err) {
    await captureError("chargily", err);
    await db.delete(T).where(eq(T.id, id));
    throw unavailable();
  }
}

/**
 * Issue d'un paiement en ligne (webhook de Chargily, page simulée, ou état relu chez Chargily) : seul endroit où une recharge
 * payée en ligne est validée (validateRecharge : statut et crédit) ou refusée, avec les notifications et le journal.
 * Idempotent : une recharge déjà traitée n'est pas modifiée (renvoie false), un webhook reçu deux fois ne crédite qu'une fois.
 */
export async function settleOnlinePayment(txId: string, paid: boolean): Promise<boolean> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [t] = await tx.select().from(T).where(eq(T.id, txId)).for("update");
    if (!t || t.provider !== "chargily" || t.type !== "recharge") throw notFound("Paiement introuvable");
    if (t.status !== "En cours") return false;
    const [owner] = await tx.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, t.userId));
    const name = owner?.name ?? "", amount = fmt(t.amount);
    if (paid) {
      await validateRecharge(tx, t, null);
      // Même phrase qu'une confirmation par l'équipe : l'agence voit sa recharge validée.
      await notify(tx, t.userId, "✅", `Votre recharge de ${amount} a été validée.`, link.userTx(t.type, t.id));
      await notifyTeam(tx, "argent", "💳", `${name} a payé en ligne une recharge de ${amount} par ${t.method} (réf. ${t.ref}).`, link.adminPayment(t.id));
      await logActivity(tx, "💳", `Recharge de ${amount} payée en ligne par ${name} (${t.method}, Chargily).`);
    } else {
      await tx.update(T).set({ status: "Refusé" }).where(eq(T.id, t.id));
      await notify(tx, t.userId, "⚠️", `Paiement en ligne annulé ou refusé : votre recharge de ${amount} n'a pas été créditée.`, link.userTx(t.type, t.id));
      await logActivity(tx, "🚫", `Paiement en ligne de ${amount} annulé ou refusé (${name}).`);
    }
    return true;
  });
}

type Tx = typeof schema.transactions.$inferSelect;
const E = schema.paymentEvents;

/**
 * Paiement refusé par un contrôle (400 `message`) : l'écart est suivi (`detail` : journaux, vue d'ensemble de l'équipe,
 * alerte), rien n'est crédité.
 */
async function reject(message: string, detail: string): Promise<never> {
  await captureError("chargily", new Error(detail));
  throw badRequest(message);
}

/**
 * Contrôles d'un paiement réussi relu chez Chargily (webhook ou « Reprendre le paiement »), avant tout crédit : montant
 * présent et égal à celui de la recharge, devise DZD, mode du paiement (test ou réel) égal à celui de la clé, transaction
 * des métadonnées (si elle est donnée) égale à la recharge. Un écart est refusé (400) et signalé à l'équipe.
 */
async function checkPaid(t: Tx, c: Checkout, source: string) {
  const where = `réf. ${t.ref}, checkout ${c.id}`;
  if (c.amount === null) await reject("Montant du paiement inconnu", `Montant inconnu (${source}) : aucun montant pour une recharge de ${t.amount} DA (${where})`);
  if (c.amount !== t.amount) await reject("Montant du paiement inattendu", `Montant inattendu (${source}) : ${c.amount} DA payés pour une recharge de ${t.amount} DA (${where})`);
  if (c.currency !== CHARGILY_CURRENCY) await reject("Devise du paiement inattendue", `Devise inattendue (${source}) : ${c.currency ?? "aucune"} au lieu de ${CHARGILY_CURRENCY} (${where})`);
  const live = chargilyLivemode();
  if (c.livemode !== null && live !== null && c.livemode !== live) {
    await reject("Mode du paiement inattendu", `Mode inattendu (${source}) : paiement ${c.livemode ? "réel" : "de test"} avec une clé ${live ? "réelle" : "de test"} (${where})`);
  }
  if (c.transactionId !== null && c.transactionId !== t.id) await reject("Paiement d'une autre recharge", `Autre recharge (${source}) : métadonnées ${c.transactionId} (${where})`);
}

/**
 * Webhook de Chargily Pay. Un webhook ne crédite jamais à lui seul : il déclenche la relecture du paiement chez Chargily.
 * 1. Signature vérifiée sur le corps brut (401 sinon) ; un événement déjà enregistré (même identifiant : Chargily réessaie,
 *    ou quelqu'un rejoue un webhook) n'est pas retraité.
 * 2. Mode de l'événement (test ou réel) égal à celui de la clé ; recharge retrouvée par l'identifiant du checkout
 *    (provider_ref), ou par la transaction de ses métadonnées tant que ce checkout n'est pas enregistré ; montant annoncé
 *    égal à celui de la recharge.
 * 3. État du checkout relu chez Chargily (GET /checkouts/<id>) : payé (montant, devise, mode et transaction contrôlés,
 *    checkPaid) → recharge validée ; échoué, annulé ou expiré → refusée ; encore en cours → 503, Chargily réessaiera.
 *    Chargily injoignable : 502, rien ne change, Chargily réessaiera (et « Reprendre le paiement » relit aussi l'état).
 * « checkout.paid » comme « checkout.failed », « checkout.canceled », « checkout.expired » passent par là : seul l'état relu
 * compte. Les autres types sont ignorés. Chaque événement traité est enregistré (payment_events) avec son issue.
 * Renvoie handled: false pour un événement ignoré ou déjà traité.
 */
export async function handleChargilyWebhook(raw: string, signature: string | null) {
  if (!chargilyConfigured()) throw new ApiError(503, "Paiement en ligne non configuré");
  if (!verifySignature(raw, signature)) throw new ApiError(401, "Signature invalide");
  const event = parseEvent(raw);
  if (!event) throw badRequest("Événement invalide");
  const db = await getDb();
  // Identifiant de l'événement ; à défaut, empreinte du corps signé (le même webhook rejoué a la même).
  const eventId = event.id ?? `sha256:${createHash("sha256").update(raw).digest("hex")}`;
  const [seen] = await db.select({ id: E.id }).from(E).where(and(eq(E.provider, "chargily"), eq(E.eventId, eventId)));
  if (seen) return { handled: false };
  const record = (outcome: PaymentEventOutcome, t: Tx | null, c?: Checkout) => db.insert(E).values({
    id: newId(), provider: "chargily", eventId, type: event.type, checkoutId: event.checkoutId, transactionId: t?.id ?? null,
    amount: c ? c.amount : event.amount, currency: c ? c.currency : event.currency, livemode: c ? c.livemode : event.livemode, outcome,
  }).onConflictDoNothing();
  if (event.paid === null) {
    await record("ignoré", null);
    return { handled: false };
  }
  const live = chargilyLivemode();
  if (event.livemode !== null && live !== null && event.livemode !== live) {
    await reject("Mode du paiement inattendu", `Mode inattendu (webhook) : événement ${event.livemode ? "réel" : "de test"} avec une clé ${live ? "réelle" : "de test"} (checkout ${event.checkoutId})`);
  }
  const t = await webhookTransaction(event);
  if (event.paid && event.amount !== null && event.amount !== t.amount) {
    await reject("Montant du paiement inattendu", `Montant inattendu (webhook) : ${event.amount} DA payés pour une recharge de ${t.amount} DA (réf. ${t.ref}, checkout ${event.checkoutId})`);
  }
  if (t.status !== "En cours") {
    await record("déjà traité", t);
    return { handled: false };
  }
  let checkout: Checkout;
  try {
    checkout = await getCheckout(event.checkoutId);
  } catch (err) {
    await captureError("chargily", err);
    throw new ApiError(502, "Paiement pas encore vérifié chez Chargily : réessai attendu");
  }
  const outcome = checkoutOutcome(checkout.status);
  if (outcome === null) throw new ApiError(503, "Paiement encore en cours chez Chargily : réessai attendu");
  if (outcome) await checkPaid(t, checkout, "webhook");
  const handled = await settleOnlinePayment(t.id, outcome);
  await record(handled ? (outcome ? "validé" : "refusé") : "déjà traité", t, checkout);
  return { handled };
}

/**
 * Recharge d'un webhook : par l'identifiant du checkout (provider_ref) ; checkout créé mais son identifiant pas encore
 * enregistré : la transaction de ses métadonnées, si elle l'attend. Une transaction des métadonnées qui n'est pas celle
 * du checkout est refusée. 404 si aucune recharge en ligne ne correspond.
 */
async function webhookTransaction(event: ChargilyEvent): Promise<Tx> {
  const db = await getDb();
  let [t] = await db.select().from(T).where(eq(T.providerRef, event.checkoutId));
  if (!t && event.transactionId) {
    const [m] = await db.select().from(T).where(eq(T.id, event.transactionId));
    if (m && m.provider === "chargily" && m.providerRef === null) {
      await db.update(T).set({ providerRef: event.checkoutId }).where(eq(T.id, m.id));
      t = { ...m, providerRef: event.checkoutId };
    }
  }
  if (!t || t.provider !== "chargily") throw notFound("Paiement introuvable");
  if (event.transactionId && event.transactionId !== t.id) await reject("Paiement d'une autre recharge", `Autre recharge (webhook) : métadonnées ${event.transactionId} (réf. ${t.ref}, checkout ${event.checkoutId})`);
  return t;
}

/** Recharge en ligne de l'agence connectée (404 pour celle d'un autre compte). */
async function ownOnlineTopUp(user: User, id: string) {
  const db = await getDb();
  const [t] = await db.select().from(T).where(eq(T.id, id));
  if (!t || t.userId !== user.id || t.provider !== "chargily") throw notFound("Paiement introuvable");
  return t;
}

/** Mode simulé seulement (aucune clé Chargily, en développement) : l'agence choisit l'issue de son paiement sur la page simulée. */
export async function simulatePayment(user: User, id: string, paid: boolean) {
  if (chargilyConfigured()) throw forbidden("Paiement simulé indisponible : le paiement en ligne est configuré");
  simulatedMode();
  const t = await ownOnlineTopUp(user, id);
  if (t.status !== "En cours") throw badRequest("Ce paiement a déjà été traité");
  await settleOnlinePayment(t.id, paid);
}

/**
 * « Reprendre le paiement » d'une recharge en ligne encore en cours : l'état du checkout est relu chez Chargily (un webhook
 * perdu est ainsi rattrapé) ; payé, annulé ou expiré, la recharge est réglée ; sinon l'adresse de sa page de paiement.
 * Mode simulé : la page de paiement simulée. Renvoie le statut de la recharge et l'adresse à ouvrir (null si réglée).
 */
export async function resumeOnlineTopUp(user: User, id: string): Promise<{ status: string; checkoutUrl: string | null }> {
  const t = await ownOnlineTopUp(user, id);
  if (t.status !== "En cours") return { status: t.status, checkoutUrl: null };
  if (simulatedMode()) return { status: t.status, checkoutUrl: link.agencyPayment(t.id) };
  // Recharge commencée en mode simulé, avant que la clé soit définie : aucun paiement chez Chargily.
  if (!t.providerRef) {
    await settleOnlinePayment(t.id, false);
    return { status: "Refusé", checkoutUrl: null };
  }
  let checkout;
  try {
    checkout = await getCheckout(t.providerRef);
  } catch (err) {
    await captureError("chargily", err);
    throw unavailable();
  }
  const outcome = checkoutOutcome(checkout.status);
  if (outcome !== null) {
    if (outcome) await checkPaid(t, checkout, "paiement repris");
    await settleOnlinePayment(t.id, outcome);
    return { status: outcome ? "Validé" : "Refusé", checkoutUrl: null };
  }
  if (!checkout.checkoutUrl) throw unavailable();
  return { status: t.status, checkoutUrl: checkout.checkoutUrl };
}
