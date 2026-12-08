// Paiement en ligne Chargily Pay côté serveur, sans réseau : signature des webhooks (lib/server/chargily.ts), route du webhook
// et règlement des recharges (lib/server/services/payments.ts) sur une base PGlite neuve dans un dossier temporaire ;
// l'API de Chargily est remplacée par des réponses types (fetch simulé). Un webhook ne crédite jamais seul : l'état du
// paiement est relu chez Chargily (montant, devise, mode, recharge des métadonnées), et chaque événement n'est traité
// qu'une fois (table payment_events).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, test } from "node:test";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { chargilyApi, parseEvent, signPayload, verifySignature } from "../lib/server/chargily";
import { getDb, schema } from "../lib/server/db";
import { resumeOnlineTopUp, startOnlineTopUp } from "../lib/server/services/payments";
import { POST as webhook } from "../app/api/payments/chargily/webhook/route";
import { BRAND_NAME } from "../lib/brand";

const KEY = "test_sk_clipboost_unit_0123456789";
const dir = mkdtempSync(join(tmpdir(), "clipboost-chargily-"));
process.env.PGLITE_DIR = dir;
process.env.CHARGILY_SECRET_KEY = KEY;

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
after(() => rmSync(dir, { recursive: true, force: true }));

/** fetch simulé : chaque appel est noté, la réponse vient de `reply(url, init)` ([statut, corps JSON]). */
function mockFetch(reply: (url: string, init?: RequestInit) => [number, unknown]) {
  const calls: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    const [status, body] = reply(String(input), init);
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return calls;
}

const T = schema.transactions;
let agency: typeof schema.users.$inferSelect;

before(async () => {
  const db = await getDb();
  [agency] = await db.insert(schema.users).values({ id: "agence-test", role: "agence", email: "agence@test.dz", passwordHash: "x", name: "Agence Test", credit: 1000 }).returning();
  await db.insert(schema.users).values({ id: "admin-test", role: "admin", email: "admin@test.dz", passwordHash: "x", name: "Admin Test" });
});

/** Recharge en ligne en cours, payée chez Chargily par le checkout `checkoutId`. */
async function onlineTopUp(id: string, checkoutId: string | null, amount = 50000) {
  const db = await getDb();
  await db.insert(T).values({ id, ref: `T-${id.toUpperCase()}`, userId: agency.id, type: "recharge", label: "Recharge par carte CIB", amount, status: "En cours", method: "carte CIB", provider: "chargily", providerRef: checkoutId });
}
const event = (type: string, checkoutId: string, amount: number, transactionId?: string) =>
  JSON.stringify({ id: `evt_${checkoutId}_${type}`, entity: "event", livemode: "false", type, data: { id: checkoutId, entity: "checkout", status: type.split(".")[1], amount, currency: "dzd", metadata: transactionId ? { transaction_id: transactionId } : [] } });
/** Webhook reçu par la route (corps brut et en-tête « signature »), comme depuis les serveurs de Chargily. */
async function deliver(raw: string, signature: string | null = signPayload(raw, KEY)) {
  const req = new NextRequest("http://localhost:3000/api/payments/chargily/webhook", {
    method: "POST", body: raw, headers: { "Content-Type": "application/json", ...(signature === null ? {} : { signature }) },
  });
  const res = await webhook(req, undefined);
  return { status: res.status, data: await res.json() };
}
const creditOf = async () => (await (await getDb()).select({ credit: schema.users.credit }).from(schema.users).where(eq(schema.users.id, agency.id)))[0].credit;
const statusOf = async (id: string) => (await (await getDb()).select({ status: T.status }).from(T).where(eq(T.id, id)))[0].status;

test("signature : HMAC-SHA256 hexadécimal du corps brut, avec la clé secrète", () => {
  const raw = event("checkout.paid", "chk_sig", 50000);
  const sig = signPayload(raw, KEY);
  assert.match(sig, /^[0-9a-f]{64}$/);
  assert.equal(verifySignature(raw, sig, KEY), true);
  assert.equal(verifySignature(raw, sig.toUpperCase(), KEY), true);
  assert.equal(verifySignature(raw, signPayload(raw, "test_sk_autre_cle"), KEY), false);
  assert.equal(verifySignature(raw.replace("50000", "500000"), sig, KEY), false);
  for (const bad of [null, "", "abc", `${sig}00`, "z".repeat(64)]) assert.equal(verifySignature(raw, bad, KEY), false);
  assert.equal(verifySignature(raw, sig, ""), false);
  assert.equal(chargilyApi("test_sk_x"), "https://pay.chargily.net/test/api/v2");
  assert.equal(chargilyApi("live_sk_x"), "https://pay.chargily.net/api/v2");
  assert.deepEqual(parseEvent(event("checkout.canceled", "chk_1", 10000, "tx1")), {
    id: "evt_chk_1_checkout.canceled", type: "checkout.canceled", checkoutId: "chk_1", paid: false, amount: 10000, currency: "dzd", livemode: false, transactionId: "tx1",
  });
  // Champs absents ou d'un autre type (exemple de la documentation de Chargily : livemode en texte, metadata null, pas de devise).
  assert.deepEqual(parseEvent(JSON.stringify({ type: "checkout.paid", livemode: "true", data: { id: "chk_2", amount: "2500.00", metadata: null } })), {
    id: null, type: "checkout.paid", checkoutId: "chk_2", paid: true, amount: 2500, currency: null, livemode: true, transactionId: null,
  });
  assert.equal(parseEvent("pas du json"), null);
});

/**
 * Faux Chargily : état de chaque paiement (GET /checkouts/<id>), modifiable par le test ; `down` : API injoignable.
 * Chaque appel est noté dans `reads`.
 */
const chargily = { checkouts: new Map<string, Record<string, unknown>>(), down: false, reads: [] as string[] };
function fakeChargily() {
  chargily.checkouts.clear(); chargily.down = false; chargily.reads.length = 0;
  return mockFetch((url, init) => {
    const id = decodeURIComponent(url.split("/checkouts/")[1] ?? "");
    assert.equal(init?.method ?? "GET", "GET", `appel inattendu à Chargily : ${url}`);
    chargily.reads.push(id);
    if (chargily.down) return [503, { message: "Service Unavailable" }];
    const c = chargily.checkouts.get(id);
    return c ? [200, { id, entity: "checkout", livemode: false, currency: "dzd", ...c }] : [404, { message: "Not found" }];
  });
}
const paymentEvents = async () => (await getDb()).select().from(schema.paymentEvents);

test("webhook : signature vérifiée, état relu chez Chargily, paiement crédité une seule fois, événement rejoué sans effet", async () => {
  fakeChargily();
  await onlineTopUp("tx-paid", "chk_paid");
  chargily.checkouts.set("chk_paid", { status: "paid", amount: 50000, metadata: { transaction_id: "tx-paid" } });
  const before = await creditOf();
  const raw = event("checkout.paid", "chk_paid", 50000);
  // Signature absente, fausse ou d'un autre corps : 401, rien ne change, Chargily n'est même pas interrogé.
  assert.deepEqual(await deliver(raw, null), { status: 401, data: { error: "Signature invalide" } });
  assert.deepEqual(await deliver(raw, signPayload(raw, "test_sk_pirate")), { status: 401, data: { error: "Signature invalide" } });
  assert.deepEqual(await deliver(raw, signPayload(event("checkout.paid", "chk_paid", 1), KEY)), { status: 401, data: { error: "Signature invalide" } });
  assert.deepEqual([await statusOf("tx-paid"), await creditOf(), chargily.reads.length], ["En cours", before, 0]);
  // Première livraison : état relu chez Chargily, recharge validée et crédit ajouté, agence et équipe prévenues.
  assert.deepEqual(await deliver(raw), { status: 200, data: { ok: true, handled: true } });
  assert.deepEqual(chargily.reads, ["chk_paid"]);
  assert.deepEqual([await statusOf("tx-paid"), await creditOf()], ["Validé", before + 50000]);
  const db = await getDb();
  const notes = await db.select().from(schema.notifications);
  assert.ok(notes.some((n) => n.userId === agency.id && n.text === "Votre recharge de 50 000 DA a été validée." && n.link === "#/agence/budget/tx-paid"));
  assert.ok(notes.some((n) => n.userId === "admin-test" && n.text === "Agence Test a payé en ligne une recharge de 50 000 DA par carte CIB (réf. T-TX-PAID)."));
  // Événement gardé pour la traçabilité : montant, devise et mode relus chez Chargily, issue.
  const [logged] = (await paymentEvents()).filter((e) => e.eventId === "evt_chk_paid_checkout.paid");
  assert.deepEqual([logged.provider, logged.type, logged.checkoutId, logged.transactionId, logged.amount, logged.currency, logged.livemode, logged.outcome],
    ["chargily", "checkout.paid", "chk_paid", "tx-paid", 50000, "dzd", false, "validé"]);
  // Le même événement reçu deux fois (Chargily réessaie, ou quelqu'un le rejoue) : 200, aucun second crédit, rien de relu.
  assert.deepEqual(await deliver(raw), { status: 200, data: { ok: true, handled: false } });
  assert.deepEqual([await creditOf(), chargily.reads.length], [before + 50000, 1]);
  assert.equal((await paymentEvents()).filter((e) => e.eventId === "evt_chk_paid_checkout.paid").length, 1);
  // Un autre événement sur ce paiement déjà réglé (échec tardif) : noté « déjà traité », la recharge reste validée.
  assert.deepEqual(await deliver(event("checkout.failed", "chk_paid", 50000)), { status: 200, data: { ok: true, handled: false } });
  assert.equal(await statusOf("tx-paid"), "Validé");
  assert.equal((await paymentEvents()).find((e) => e.eventId === "evt_chk_paid_checkout.failed")?.outcome, "déjà traité");
  // Événement sans identifiant : reconnu à l'empreinte de son corps signé, traité une seule fois.
  await onlineTopUp("tx-noid", "chk_noid", 20000);
  chargily.checkouts.set("chk_noid", { status: "paid", amount: 20000, metadata: { transaction_id: "tx-noid" } });
  const noId = JSON.stringify({ type: "checkout.paid", data: { id: "chk_noid", amount: 20000 } });
  assert.deepEqual(await deliver(noId), { status: 200, data: { ok: true, handled: true } });
  assert.deepEqual(await deliver(noId), { status: 200, data: { ok: true, handled: false } });
  assert.equal(await creditOf(), before + 70000);
  assert.equal((await paymentEvents()).filter((e) => e.checkoutId === "chk_noid").length, 1);
});

test("webhook : seul l'état relu chez Chargily compte (en cours, échoué, payé malgré l'événement, injoignable)", async () => {
  fakeChargily();
  const before = await creditOf();
  // Événement « payé » mais paiement encore en cours chez Chargily : 503, rien n'est crédité ni noté, Chargily réessaiera.
  await onlineTopUp("tx-wait", "chk_wait", 40000);
  chargily.checkouts.set("chk_wait", { status: "processing", amount: 40000, metadata: { transaction_id: "tx-wait" } });
  const paidWait = event("checkout.paid", "chk_wait", 40000);
  assert.deepEqual(await deliver(paidWait), { status: 503, data: { error: "Paiement encore en cours chez Chargily : réessai attendu" } });
  assert.deepEqual([await statusOf("tx-wait"), await creditOf(), (await paymentEvents()).some((e) => e.checkoutId === "chk_wait")], ["En cours", before, false]);
  // Chargily injoignable : 502, rien ne change ; le même événement est traité quand Chargily répond de nouveau.
  chargily.down = true;
  assert.equal((await deliver(paidWait)).status, 502);
  assert.equal(await statusOf("tx-wait"), "En cours");
  chargily.down = false;
  chargily.checkouts.set("chk_wait", { status: "paid", amount: 40000, metadata: { transaction_id: "tx-wait" } });
  assert.deepEqual(await deliver(paidWait), { status: 200, data: { ok: true, handled: true } });
  assert.deepEqual([await statusOf("tx-wait"), await creditOf()], ["Validé", before + 40000]);

  // Événement « payé » mais paiement échoué chez Chargily : recharge refusée, rien n'est crédité.
  await onlineTopUp("tx-lie", "chk_lie", 30000);
  chargily.checkouts.set("chk_lie", { status: "failed", amount: 30000, metadata: { transaction_id: "tx-lie" } });
  assert.deepEqual(await deliver(event("checkout.paid", "chk_lie", 30000)), { status: 200, data: { ok: true, handled: true } });
  assert.deepEqual([await statusOf("tx-lie"), await creditOf()], ["Refusé", before + 40000]);
  assert.equal((await paymentEvents()).find((e) => e.checkoutId === "chk_lie")?.outcome, "refusé");
  // Événement « échoué » mais paiement réussi chez Chargily : la recharge est validée (l'état de Chargily fait foi).
  await onlineTopUp("tx-late", "chk_late", 10000);
  chargily.checkouts.set("chk_late", { status: "paid", amount: 10000, metadata: { transaction_id: "tx-late" } });
  assert.deepEqual(await deliver(event("checkout.failed", "chk_late", 10000)), { status: 200, data: { ok: true, handled: true } });
  assert.deepEqual([await statusOf("tx-late"), await creditOf()], ["Validé", before + 50000]);

  // Paiement annulé : recharge refusée, sans crédit ; retrouvée par ses métadonnées si son checkout n'est pas encore enregistré.
  await onlineTopUp("tx-canceled", null, 30000);
  chargily.checkouts.set("chk_canceled", { status: "canceled", amount: 30000, metadata: { transaction_id: "tx-canceled" } });
  assert.deepEqual(await deliver(event("checkout.canceled", "chk_canceled", 30000, "tx-canceled")), { status: 200, data: { ok: true, handled: true } });
  assert.deepEqual([await statusOf("tx-canceled"), await creditOf()], ["Refusé", before + 50000]);
  // Checkout inconnu, événement sans effet (noté « ignoré »).
  assert.deepEqual(await deliver(event("checkout.paid", "chk_inconnu", 50000)), { status: 404, data: { error: "Paiement introuvable" } });
  assert.deepEqual(await deliver(event("checkout.pending", "chk_late", 10000)), { status: 200, data: { ok: true, handled: false } });
  assert.equal((await paymentEvents()).find((e) => e.eventId === "evt_chk_late_checkout.pending")?.outcome, "ignoré");
});

test("webhook : montant, devise, mode et recharge contrôlés avant tout crédit, écarts signalés", async () => {
  fakeChargily();
  const before = await creditOf();
  const db = await getDb();
  const errors = async () => (await db.select({ message: schema.serverErrors.message }).from(schema.serverErrors).where(eq(schema.serverErrors.source, "chargily"))).map((r) => r.message);
  const refused = async (raw: string, message: string, id: string) => {
    assert.deepEqual(await deliver(raw), { status: 400, data: { error: message } });
    assert.deepEqual([await statusOf(id), await creditOf()], ["En cours", before]);
  };
  // Montant de l'événement différent : refusé sans même interroger Chargily.
  await onlineTopUp("tx-amount", "chk_amount");
  chargily.checkouts.set("chk_amount", { status: "paid", amount: 50000, metadata: { transaction_id: "tx-amount" } });
  await refused(event("checkout.paid", "chk_amount", 10), "Montant du paiement inattendu", "tx-amount");
  assert.equal(chargily.reads.length, 0);
  // Montant relu chez Chargily différent, ou absent.
  chargily.checkouts.set("chk_amount", { status: "paid", amount: 5000, metadata: { transaction_id: "tx-amount" } });
  await refused(event("checkout.paid", "chk_amount", 50000), "Montant du paiement inattendu", "tx-amount");
  chargily.checkouts.set("chk_amount", { status: "paid", metadata: { transaction_id: "tx-amount" } });
  await refused(event("checkout.paid", "chk_amount", 50000), "Montant du paiement inconnu", "tx-amount");
  // Autre devise que le dinar.
  chargily.checkouts.set("chk_amount", { status: "paid", amount: 50000, currency: "eur", metadata: { transaction_id: "tx-amount" } });
  await refused(event("checkout.paid", "chk_amount", 50000), "Devise du paiement inattendue", "tx-amount");
  // Paiement réel avec une clé de test : dans l'événement, ou relu chez Chargily.
  chargily.checkouts.set("chk_amount", { status: "paid", amount: 50000, metadata: { transaction_id: "tx-amount" } });
  await refused(event("checkout.paid", "chk_amount", 50000).replace('"livemode":"false"', '"livemode":"true"'), "Mode du paiement inattendu", "tx-amount");
  chargily.checkouts.set("chk_amount", { status: "paid", amount: 50000, livemode: true, metadata: { transaction_id: "tx-amount" } });
  await refused(event("checkout.paid", "chk_amount", 50000), "Mode du paiement inattendu", "tx-amount");
  // Paiement d'une autre recharge : relu chez Chargily, ou annoncé par les métadonnées de l'événement (refusé sans relire).
  await onlineTopUp("tx-other", "chk_other", 50000);
  chargily.checkouts.set("chk_amount", { status: "paid", amount: 50000, metadata: { transaction_id: "tx-other" } });
  await refused(event("checkout.paid", "chk_amount", 50000), "Paiement d'une autre recharge", "tx-amount");
  chargily.checkouts.set("chk_amount", { status: "paid", amount: 50000, metadata: { transaction_id: "tx-amount" } });
  const reads = chargily.reads.length;
  await refused(event("checkout.paid", "chk_amount", 50000, "tx-other"), "Paiement d'une autre recharge", "tx-amount");
  assert.equal(chargily.reads.length, reads);
  assert.equal(await statusOf("tx-other"), "En cours");
  // Rien n'a été noté comme traité : le paiement peut encore être réglé quand tout concorde.
  assert.equal((await paymentEvents()).filter((e) => e.checkoutId === "chk_amount").length, 0);
  chargily.checkouts.set("chk_amount", { status: "paid", amount: 50000, metadata: { transaction_id: "tx-amount" } });
  assert.deepEqual(await deliver(event("checkout.paid", "chk_amount", 50000)), { status: 200, data: { ok: true, handled: true } });
  assert.equal(await creditOf(), before + 50000);
  // Chaque sorte d'écart est suivie (journaux, vue d'ensemble de l'équipe, alerte).
  const seen = await errors();
  for (const kind of ["Montant inattendu (webhook)", "Montant inconnu (webhook)", "Devise inattendue (webhook)", "Mode inattendu (webhook)", "Autre recharge (webhook)"]) {
    assert.ok(seen.some((m) => m.startsWith(kind)), kind);
  }
});

test("création du paiement chez Chargily, reprise : état relu et réglé", async () => {
  const calls = mockFetch((url, init) => (init?.method === "POST"
    ? [200, { id: "chk_new", entity: "checkout", status: "pending", amount: 75000, checkout_url: "https://pay.chargily.net/test/checkout/chk_new" }]
    : [200, { id: "chk_new", entity: "checkout", status: url.endsWith("chk_new") ? "paid" : "pending", amount: 75000, currency: "dzd", livemode: false, checkout_url: "https://pay.chargily.net/test/checkout/chk_new" }]));
  const before = await creditOf();
  const started = await startOnlineTopUp(agency, 75000, "carte Edahabia", "https://clipboost.example");
  assert.deepEqual([started.checkoutUrl, started.simulated], ["https://pay.chargily.net/test/checkout/chk_new", false]);
  assert.equal(calls[0].url, "https://pay.chargily.net/test/api/v2/checkouts");
  assert.equal((calls[0].init?.headers as Record<string, string>).Authorization, `Bearer ${KEY}`);
  const sent = JSON.parse(String(calls[0].init?.body));
  assert.deepEqual(sent, {
    amount: 75000, currency: "dzd", payment_method: "edahabia", success_url: `https://clipboost.example/espace#/agence/budget/${started.id}`,
    failure_url: `https://clipboost.example/espace#/agence/budget/${started.id}`, webhook_endpoint: "https://clipboost.example/api/payments/chargily/webhook",
    locale: "fr", description: `Recharge ${BRAND_NAME} ${started.ref}`, metadata: { transaction_id: started.id },
  });
  // Webhook perdu : « Reprendre le paiement » relit l'état chez Chargily, payé, la recharge est validée.
  assert.deepEqual(await resumeOnlineTopUp(agency, started.id), { status: "Validé", checkoutUrl: null });
  assert.match(calls[1].url, /\/test\/api\/v2\/checkouts\/chk_new$/);
  assert.deepEqual([await statusOf(started.id), await creditOf()], ["Validé", before + 75000]);

  // Reprise d'un paiement réglé dans une autre devise : refusée, la recharge reste en cours.
  mockFetch((url, init) => (init?.method === "POST"
    ? [200, { id: "chk_eur", entity: "checkout", status: "pending", amount: 20000, currency: "dzd", checkout_url: "https://pay.chargily.net/test/checkout/chk_eur" }]
    : [200, { id: "chk_eur", entity: "checkout", status: "paid", amount: 20000, currency: "eur", livemode: false, checkout_url: null }]));
  const eur = await startOnlineTopUp(agency, 20000, "carte CIB", "https://clipboost.example");
  await assert.rejects(resumeOnlineTopUp(agency, eur.id), (e: Error & { status?: number }) => e.status === 400 && e.message === "Devise du paiement inattendue");
  assert.deepEqual([await statusOf(eur.id), await creditOf()], ["En cours", before + 75000]);

  // Chargily refuse la création : la recharge est effacée (rien n'a été payé), l'erreur renvoyée, rien n'est crédité.
  const rows = async () => (await (await getDb()).select().from(T).where(eq(T.userId, agency.id))).length;
  const count = await rows();
  mockFetch(() => [422, { message: "The amount must be at least 50." }]);
  await assert.rejects(startOnlineTopUp(agency, 75000, "carte CIB", "https://clipboost.example"), (e: Error & { status?: number }) => e.status === 502);
  assert.deepEqual([await rows(), await creditOf()], [count, before + 75000]);
});
