// Argent des comptes : retraits des clippers (POST /api/withdrawals), recharges des agences (POST /api/credit, paiement en
// ligne POST /api/credit/checkout, page simulée POST /api/payments/simulate/[id], webhook de Chargily), décision de
// l'équipe (POST /api/transactions/[id]/review), factures et reçus (GET /api/transactions/[id]/document), export CSV
// (GET /api/admin/transactions/export). Montants, soldes, verrous, alertes de risque et accès contrôlés par le serveur.
import assert from "node:assert/strict";
import { test } from "node:test";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "../../lib/server/db";
import { signPayload } from "../../lib/server/chargily";
import { admin, fails, liveCampaign, ok, signup, state, submitClip, txOf, verifiedClipper, type Actor } from "./actors";
import { client, setEnv, withTestDb, warmPool, type Client } from "./harness";

withTestDb("cb-routes-wallet-");

type Tx = { id: string; ref: string; userId: string; type: string; amount: number; fee: number; status: string; method: string | null; payoutAccount: string | null; label: string; document: string | null; firstWithdrawal?: boolean };
type Note = { text: string };
const BARIDIMOB = "00799999000012345678";
const review = (c: Actor, id: string, decision: object) => c("POST", `/api/transactions/${id}/review`, decision);
const withdraw = (c: Client, amount: number, instant = false) => c("POST", "/api/withdrawals", { amount, instant });

/** Clipper dont un clip relevé à `views` vues est validé par l'équipe (200 DA les 1 000 vues, plafond 20 000 DA). */
async function earner(team: Actor, campaignId: string, views: number, o: { confirmRisk?: boolean } = {}) {
  const clipper = await verifiedClipper(["TikTok"]);
  const [id] = await submitClip(clipper, campaignId, ["TikTok"]);
  ok(await team("POST", `/api/clips/${id}/views`, { views, likes: Math.round(views / 20) }), "relevé");
  ok(await team("POST", `/api/clips/${id}/review`, { approve: true, ...o }), "validation");
  return clipper;
}

/** Les jours de rétention passent (simulé en base) : les gains du clipper deviennent retirables. */
async function releaseGains(userId: string) {
  const T = schema.transactions;
  await (await getDb()).update(T).set({ availableAt: new Date(Date.now() - 1_000) }).where(and(eq(T.userId, userId), eq(T.type, "gain")));
}

test("retrait : moyen de retrait, minimum, gains retirables après le délai, frais du retrait instantané, solde jamais dépassé", async () => {
  const team = await admin(), agency = await signup("agence");
  const clipper = await earner(team, await liveCampaign(agency, team), 40_000); // 8 000 DA
  fails(await withdraw(client(), 3_000), 401);
  fails(await withdraw(agency, 3_000), 403);
  fails(await withdraw(clipper, 3_000), 400, "Ajoutez d'abord un moyen de retrait (BaridiMob, CCP ou RIB) dans votre profil");
  ok(await clipper("PATCH", "/api/me", { payoutMethod: "BaridiMob", payoutAccount: BARIDIMOB }), "moyen de retrait");
  fails(await withdraw(clipper, 1_000), 400, "Le retrait minimum est de 2 000 DA");
  fails(await withdraw(clipper, 3_000), 400, "Solde disponible insuffisant (0 DA)"); // gain retenu 3 jours
  await releaseGains(clipper.id);
  fails(await withdraw(clipper, 9_000), 400, "Solde disponible insuffisant (8 000 DA)");
  ok(await withdraw(clipper, 3_000, true), "retrait instantané"); // frais : 2 %, 100 DA minimum
  // Cinq demandes simultanées du solde restant (5 000 DA) : une seule passe.
  await warmPool();
  const all = await Promise.all(Array.from({ length: 5 }, () => withdraw(clipper, 5_000)));
  assert.deepEqual(all.map((r) => r.status).sort(), [201, 400, 400, 400, 400]);
  assert.ok(all.filter((r) => r.status === 400).every((r) => r.data.error === "Solde disponible insuffisant (0 DA)"));
  let s = await state(clipper);
  assert.deepEqual([s.me.available, s.me.pending, s.me.earned], [0, 0, 8_000]);
  // Portefeuille : retraits versés et en cours, montants demandés (frais compris).
  assert.deepEqual([s.me.withdrawn, s.me.withdrawing], [0, 8_000]);
  const instant = s.transactions.find((t: Tx) => t.type === "retrait" && t.fee > 0) as Tx;
  assert.deepEqual([instant.amount, instant.fee, instant.status, instant.method, instant.payoutAccount, instant.label], [-3_000, 100, "En cours", "BaridiMob", BARIDIMOB, "Retrait instantané vers BaridiMob"]);
  // Équipe : ses deux retraits en cours, chacun le premier du clipper tant qu'aucun n'est validé (alerte de la prime de
  // parrainage ; l'historique n'est plus dans l'état de l'équipe) ; indication réservée à l'équipe.
  const queue = async () => (await state(team)).transactions.filter((t: Tx) => t.userId === clipper.id).map((t: Tx) => [t.amount, t.firstWithdrawal]);
  assert.deepEqual((await queue()).sort(), [[-3_000, true], [-5_000, true]]);
  assert.ok(s.transactions.every((t: Tx) => !("firstWithdrawal" in t)));

  // Compte de retrait changé pendant que le retrait attend : noté au journal ; le versement va au compte de la demande.
  ok(await clipper("PATCH", "/api/me", { payoutAccount: "00799999000098765432" }), "compte changé");
  assert.ok((await state(team)).activity.some((a: Note) => a.text === `${clipper.displayName} a changé de compte de retrait : ses retraits en cours restent versés sur le compte de leur demande.`));
  fails(await review(clipper, instant.id, { approve: true, expectedAmount: 3_000 }), 403);
  fails(await review(agency, instant.id, { approve: true, expectedAmount: 3_000 }), 403);
  fails(await review(team, instant.id, { approve: true }), 400, "Confirmez le montant de l'opération");
  fails(await review(team, instant.id, { approve: true, expectedAmount: 2_900 }), 409, "Le montant de cette opération est de 3 000 DA, et non 2 900 DA");
  ok(await review(team, instant.id, { approve: true, expectedAmount: 3_000 }), "retrait payé");
  fails(await review(team, instant.id, { approve: false, reason: "Doublon" }), 400, "Cette transaction a déjà été traitée");
  s = await state(clipper);
  const paid = s.transactions.find((t: Tx) => t.id === instant.id) as Tx;
  assert.deepEqual([paid.status, paid.payoutAccount], ["Validé", BARIDIMOB]);
  assert.match(paid.document ?? "", /^[A-Z]{3}-\d{4}-\d{5}$/);
  assert.ok(s.notifications.some((n: Note) => n.text === "Votre retrait de 3 000 DA a été validé (2 900 DA versés après 100 DA de frais)."));
  // Le retrait payé quitte la file de l'équipe ; celui qui reste n'est plus le premier retrait du clipper.
  assert.deepEqual(await queue(), [[-5_000, false]]);
  // Retrait refusé : son montant revient au solde disponible.
  const other = s.transactions.find((t: Tx) => t.type === "retrait" && t.status === "En cours") as Tx;
  ok(await review(team, other.id, { approve: false, reason: "Compte de retrait invalide" }), "retrait refusé");
  s = await state(clipper);
  assert.equal(s.me.available, 5_000);
  // Gains validés = rétention + retirable + retraits en cours + retraits versés (le retrait refusé est rendu).
  assert.deepEqual([s.me.withdrawn, s.me.withdrawing], [3_000, 0]);
  assert.equal(s.me.earned, s.me.pending + s.me.available + s.me.withdrawing + s.me.withdrawn);
  assert.ok(s.notifications.some((n: Note) => n.text === "Votre retrait de 5 000 DA a été refusé : Compte de retrait invalide."));
  // Une demande des gains d'un autre : impossible, le solde est celui du compte connecté (aucun identifiant accepté).
  fails(await withdraw(await signup("clipper"), 2_000), 400, "Ajoutez d'abord un moyen de retrait");
});

test("retrait à risque (clip validé à risque élevé, compte suspendu) : payé seulement après confirmation de l'équipe", async () => {
  const team = await admin(), agency = await signup("agence");
  const live = await liveCampaign(agency, team);
  // 300 000 vues dès le premier relevé : pic de vues et compte récent, risque élevé accepté à la validation ; 20 000 DA (plafond).
  const risky = await earner(team, live, 300_000, { confirmRisk: true });
  const calm = await earner(team, live, 40_000);
  for (const c of [risky, calm]) {
    await releaseGains(c.id);
    ok(await c("PATCH", "/api/me", { payoutMethod: "CCP", payoutAccount: "0012345678 90" }), "moyen de retrait");
    ok(await withdraw(c, 5_000), "retrait demandé");
  }
  ok(await team("PATCH", `/api/admin/users/${calm.id}`, { status: "Suspendu", reason: "Fraude aux vues" }), "compte suspendu");
  for (const [c, detail] of [[risky, "1 clip validé à risque élevé"], [calm, "compte suspendu"]] as const) {
    const t = await txOf(team, c.id, "retrait");
    fails(await review(team, t.id, { approve: true, expectedAmount: 5_000 }), 409, "Retrait à risque (compte suspendu ou clips à risque élevé)");
    ok(await review(team, t.id, { approve: true, expectedAmount: 5_000, confirmRisk: true }), "retrait payé, alertes examinées");
    assert.ok((await state(team)).activity.some((a: Note) => a.text === `Alerte de risque acceptée par Équipe pour le retrait de 5 000 DA de ${c.displayName} : ${detail}.`));
  }
});

test("recharge par virement : créditée à la confirmation de l'équipe ; carte Visa / Mastercard refusée ; facture pour l'agence et l'équipe", async () => {
  const team = await admin(), agency = await signup("agence"), clipper = await signup("clipper");
  const credit = (c: Actor, body: object) => c("POST", "/api/credit", body);
  fails(await credit(clipper, { amount: 50_000, method: "virement bancaire" }), 403);
  fails(await credit(agency, { amount: 5_000, method: "virement bancaire" }), 400, "Recharge minimum : 10 000 DA");
  fails(await credit(agency, { amount: 50_000, method: "chèque" }), 400, "Moyen de paiement inconnu");
  fails(await credit(agency, { amount: 50_000, method: "carte CIB" }), 400, "Carte Edahabia ou CIB : utilisez le paiement en ligne");
  // Carte Visa / Mastercard : moyen retiré (aucun prestataire ne la débite), avec ou sans carte indiquée.
  fails(await credit(agency, { amount: 50_000, method: "carte Visa / Mastercard" }), 400, "Moyen de paiement inconnu");
  fails(await credit(agency, { amount: 20_000, method: "carte Visa / Mastercard", card: { brand: "Visa", last4: "4242" } }), 400, "Moyen de paiement inconnu");
  const unpaid = ok(await credit(agency, { amount: 20_000, method: "virement bancaire" }), "virement annoncé, jamais reçu").data.ref as string;
  const wire = ok(await credit(agency, { amount: 50_000, method: "virement bancaire" }), "virement annoncé").data.ref as string;
  let s = await state(agency);
  assert.equal(s.me.credit, 0);
  assert.equal(s.transactions.find((t: Tx) => t.ref === wire).label, "Recharge par virement bancaire");
  assert.ok((await state(team)).notifications.some((n: Note) => n.text.endsWith(`par virement bancaire (réf. ${wire}).`)), "équipe prévenue avec la référence");

  const t = await txOf(team, agency.id, "recharge", wire), c = await txOf(team, agency.id, "recharge", unpaid);
  fails(await review(agency, t.id, { approve: true, expectedAmount: 50_000 }), 403);
  fails(await review(team, t.id, { approve: true, expectedAmount: 5_000 }), 409, "Le montant de cette opération est de 50 000 DA, et non 5 000 DA");
  ok(await review(team, t.id, { approve: true, expectedAmount: 50_000 }), "virement reçu");
  fails(await review(team, t.id, { approve: true, expectedAmount: 50_000 }), 400, "Cette transaction a déjà été traitée");
  ok(await review(team, c.id, { approve: false, reason: "Virement non reçu" }), "virement non reçu");
  s = await state(agency);
  assert.equal(s.me.credit, 50_000);
  assert.ok(s.notifications.some((n: Note) => n.text === "Votre recharge de 50 000 DA a été validée."));
  assert.ok(s.notifications.some((n: Note) => n.text === "Votre recharge de 20 000 DA a été refusée : Virement non reçu."));
  const invoice = s.transactions.find((x: Tx) => x.id === t.id).document as string;
  assert.match(invoice, /^[A-Z]{3}-\d{4}-\d{5}$/);
  assert.equal(s.transactions.find((x: Tx) => x.id === c.id).document, null);

  // Facture PDF : l'agence et l'équipe seulement ; aucune pour une recharge refusée.
  const pdf = ok(await agency("GET", `/api/transactions/${t.id}/document`), "facture");
  assert.equal(pdf.headers.get("content-type"), "application/pdf");
  assert.equal(pdf.headers.get("content-disposition"), `attachment; filename="${invoice}.pdf"`);
  assert.equal((pdf.data as Buffer).subarray(0, 5).toString(), "%PDF-");
  ok(await team("GET", `/api/transactions/${t.id}/document`), "facture vue par l'équipe");
  fails(await (await signup("agence"))("GET", `/api/transactions/${t.id}/document`), 404, "Transaction introuvable");
  fails(await clipper("GET", `/api/transactions/${t.id}/document`), 404, "Transaction introuvable");
  fails(await client()("GET", `/api/transactions/${t.id}/document`), 401);
  fails(await agency("GET", `/api/transactions/${c.id}/document`), 404, "Aucun document pour cette transaction");
});

test("paiement en ligne (mode simulé) : page de paiement de l'agence seulement, crédité une fois, jamais confirmé à la main", async () => {
  const team = await admin(), agency = await signup("agence"), other = await signup("agence");
  const checkout = (c: Actor, body: object) => c("POST", "/api/credit/checkout", body);
  fails(await checkout(agency, { amount: 20_000, method: "virement bancaire" }), 400, "Paiement en ligne : carte Edahabia ou CIB");
  const r = ok(await checkout(agency, { amount: 20_000, method: "carte CIB" }), "paiement commencé").data;
  assert.deepEqual([r.simulated, r.checkoutUrl], [true, `#/agence/paiement/${r.id}`]);
  fails(await other("POST", `/api/payments/simulate/${r.id}`, { paid: true }), 404, "Paiement introuvable");
  fails(await other("POST", `/api/credit/checkout/${r.id}`), 404, "Paiement introuvable");
  fails(await review(team, r.id, { approve: true, expectedAmount: 20_000 }), 400, "Paiement en ligne : confirmé automatiquement par Chargily");
  assert.deepEqual(ok(await agency("POST", `/api/credit/checkout/${r.id}`), "reprise").data, { ok: true, status: "En cours", checkoutUrl: r.checkoutUrl });
  ok(await agency("POST", `/api/payments/simulate/${r.id}`, { paid: true }), "paiement réussi");
  fails(await agency("POST", `/api/payments/simulate/${r.id}`, { paid: true }), 400, "Ce paiement a déjà été traité");
  assert.deepEqual(ok(await agency("POST", `/api/credit/checkout/${r.id}`), "reprise").data, { ok: true, status: "Validé", checkoutUrl: null });
  const cancelled = ok(await checkout(agency, { amount: 15_000, method: "carte Edahabia" }), "paiement commencé").data;
  ok(await agency("POST", `/api/payments/simulate/${cancelled.id}`, { paid: false }), "paiement annulé");
  const s = await state(agency);
  assert.equal(s.me.credit, 20_000);
  assert.ok(s.transactions.find((t: Tx) => t.id === r.id).document, "facture du paiement réussi");
  assert.equal(s.transactions.find((t: Tx) => t.id === cancelled.id).status, "Refusé");
  // Hors développement, sans clé Chargily : aucun paiement simulé possible.
  setEnv({ NODE_ENV: "production" });
  try {
    fails(await checkout(agency, { amount: 20_000, method: "carte CIB" }), 503, "Paiement en ligne non configuré");
  } finally {
    setEnv({ NODE_ENV: "test" });
  }
});

test("webhook de Chargily : signature vérifiée, montant contrôlé, état relu chez Chargily, paiement crédité une seule fois", async () => {
  const agency = await signup("agence");
  const key = "test_sk_cle_des_tests";
  // Recharge commencée avant que la clé soit définie (mode simulé) : son identifiant Chargily n'est pas encore connu, le
  // webhook la retrouve par la transaction de ses métadonnées.
  const { id } = ok(await agency("POST", "/api/credit/checkout", { amount: 30_000, method: "carte Edahabia" }), "paiement commencé").data;
  const event = (type: string, amount: number) => JSON.stringify({ type, data: { id: `checkout_${id}`, amount, metadata: { transaction_id: id } } });
  const chargily = client({ origin: null }); // appel des serveurs de Chargily, sans cookie ni origine
  const send = (raw: string, signature?: string) => chargily("POST", "/api/payments/chargily/webhook", undefined, { raw, headers: signature ? { signature } : {} });
  fails(await send(event("checkout.paid", 30_000), signPayload(event("checkout.paid", 30_000), key)), 503, "Paiement en ligne non configuré");
  // Faux Chargily : un webhook ne crédite jamais seul, l'état du paiement est relu (GET /checkouts/<id>, API de test).
  const reads: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith("https://pay.chargily.net/")) return realFetch(input, init);
    assert.equal(url, `https://pay.chargily.net/test/api/v2/checkouts/checkout_${id}`);
    assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${key}`);
    reads.push(url);
    const body = { id: `checkout_${id}`, entity: "checkout", livemode: false, amount: 30_000, currency: "dzd", status: "paid", metadata: { transaction_id: id } };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  setEnv({ CHARGILY_SECRET_KEY: key });
  try {
    fails(await send(event("checkout.paid", 30_000)), 401, "Signature invalide");
    fails(await send(event("checkout.paid", 30_000), signPayload(event("checkout.paid", 30_000), "une-autre-cle")), 401, "Signature invalide");
    fails(await send(event("checkout.paid", 1_000), signPayload(event("checkout.paid", 1_000), key)), 400, "Montant du paiement inattendu");
    assert.deepEqual(ok(await send(event("checkout.pending", 30_000), signPayload(event("checkout.pending", 30_000), key)), "événement ignoré").data, { ok: true, handled: false });
    assert.equal(reads.length, 0);
    assert.deepEqual(ok(await send(event("checkout.paid", 30_000), signPayload(event("checkout.paid", 30_000), key)), "paiement confirmé").data, { ok: true, handled: true });
    assert.equal(reads.length, 1);
    // Le même webhook reçu deux fois, puis un échec tardif : rien ne change, rien n'est relu.
    assert.deepEqual(ok(await send(event("checkout.paid", 30_000), signPayload(event("checkout.paid", 30_000), key)), "webhook répété").data, { ok: true, handled: false });
    assert.deepEqual(ok(await send(event("checkout.failed", 30_000), signPayload(event("checkout.failed", 30_000), key)), "échec tardif").data, { ok: true, handled: false });
    assert.equal(reads.length, 1);
  } finally {
    setEnv({ CHARGILY_SECRET_KEY: undefined });
    globalThis.fetch = realFetch;
  }
  // Chaque événement traité est gardé (payment_events) : le paiement confirmé (montant et devise relus chez Chargily), puis
  // l'échec tardif noté « déjà traité » (montant de l'événement, sans devise).
  const logged = await (await getDb()).select().from(schema.paymentEvents).where(eq(schema.paymentEvents.transactionId, id));
  assert.deepEqual(logged.map((e) => [e.type, e.outcome, e.amount, e.currency]).sort(), [["checkout.failed", "déjà traité", 30_000, null], ["checkout.paid", "validé", 30_000, "dzd"]]);
  const s = await state(agency);
  assert.equal(s.me.credit, 30_000);
  assert.equal(s.transactions.find((t: Tx) => t.id === id).status, "Validé");
});

test("export CSV des transactions : équipe seulement, filtres contrôlés", async () => {
  const team = await admin(), agency = await signup("agence");
  fails(await client()("GET", "/api/admin/transactions/export"), 401);
  fails(await agency("GET", "/api/admin/transactions/export"), 403);
  const r = ok(await team("GET", "/api/admin/transactions/export"), "export");
  assert.equal(r.headers.get("content-type"), "text/csv; charset=utf-8");
  assert.match(r.headers.get("content-disposition") ?? "", /^attachment; filename="loop-transactions-\d{4}-\d{2}-\d{2}\.csv"$/);
  const rows = (csv: string) => csv.replace(/^﻿/, "").trim().split("\r\n").map((l) => l.split(";"));
  const [header, ...all] = rows(r.data);
  assert.equal(header.join(";"), "Référence;Date;Heure;Type;Utilisateur;Email;Rôle;Libellé;Montant (DA);Frais (DA);Statut;Moyen;Document;Catégorie");
  assert.deepEqual([...new Set(all.map((l) => l[3]))].sort(), ["Gain", "Recharge", "Retrait"]);
  const [, ...recharges] = rows(ok(await team("GET", "/api/admin/transactions/export?type=recharge&status=Validé"), "export filtré").data);
  assert.ok(recharges.length > 0 && recharges.every((l) => l[3] === "Recharge" && l[10] === "Validé"));
  fails(await team("GET", "/api/admin/transactions/export?type=bonus"), 400, "Type de transaction invalide");
  fails(await team("GET", "/api/admin/transactions/export?from=2026-13-01"), 400, "Date de début invalide (AAAA-MM-JJ)");
  fails(await team("GET", "/api/admin/transactions/export?from=2026-11-30&to=2026-11-01"), 400, "La date de début doit précéder la date de fin");
});
