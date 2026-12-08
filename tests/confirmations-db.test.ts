// Confirmations de l'équipe sur les actions sensibles, contrôlées par le serveur, sur une base PGlite neuve dans un
// dossier temporaire (services/clips.ts, services/appeals.ts, services/wallet.ts, services/campaigns.ts) :
// - clip à risque élevé : validation ou recours accepté refusés sans confirmRisk (409), acceptés avec, trace au journal ;
//   risque moyen : aucune confirmation demandée ;
// - retrait : montant confirmé égal à celui de l'opération (409 sinon) ; retrait à risque (clipper suspendu, clip validé à
//   risque élevé) payé seulement avec confirmRisk, trace au journal ; rien n'est écrit tant que c'est refusé ; un refus
//   ne demande aucun montant ;
// - recharge annoncée : montant confirmé égal au montant annoncé avant de créditer l'agence ;
// - approbation d'une campagne : montant débité (budget + commission) obligatoire, refusé si le budget a changé entre
//   l'affichage et la décision ; pause et reprise ne demandent rien.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "../lib/server/db";
import { ApiError } from "../lib/server/http";
import { newId, newRef } from "../lib/server/ids";
import {
  amountChangedText, EXPECTED_COST_MISSING, fundingChangedText, RISK_SPIKE, RISK_LOW_LIKES, RISK_UNCONFIRMED, riskAcceptedText,
  WITHDRAWAL_RISK_UNCONFIRMED, withdrawalRiskAcceptedText,
} from "../lib/server/rules";
import { reviewAppeal } from "../lib/server/services/appeals";
import { setCampaignStatus } from "../lib/server/services/campaigns";
import { reviewClip } from "../lib/server/services/clips";
import { reviewTransaction } from "../lib/server/services/wallet";
import { addCampaign, addPublication, addUser, setEnv, tempPglite } from "./fixtures";

after(tempPglite("clipboost-confirmations-"));
for (const k of ["DATABASE_URL", "VERCEL_ENV"]) delete process.env[k];
setEnv({ NODE_ENV: "test" });

const P = schema.publications, T = schema.transactions, A = schema.activity;
const isApiError = (status: number, text: string) => (err: unknown) => err instanceof ApiError && err.status === status && err.message === text;
const logged = async (text: string) => (await (await getDb()).select().from(A).where(eq(A.text, text))).length;

test("clip à risque élevé : validation et recours acceptés seulement avec la confirmation de l'équipe, inscrite au journal", async () => {
  const db = await getDb();
  const admin = await addUser(db, "admin", { name: "Samia Admin" }), clipper = await addUser(db, "clipper", { name: "Lina Mansouri" });
  const campaign = await addCampaign(db, { rate: 100, minPayout: 0, maxPayout: 50_000, budget: 100_000 });
  const clip = (extra: Partial<typeof P.$inferInsert>) => addPublication(db, clipper.id, campaign.id, { ownership: "verified", views: 20_000, ...extra });
  const row = async (id: string) => (await db.select().from(P).where(eq(P.id, id)))[0];
  const gains = async (id: string) => (await db.select().from(T).where(and(eq(T.publicationId, id), eq(T.type, "gain")))).length;

  // Score 80 (pic de vues, peu de likes) : refusée sans confirmation, même avec confirmRisk: false ; rien n'est écrit.
  const risky = await clip({ riskScore: 80, riskFlags: [RISK_SPIKE, RISK_LOW_LIKES] });
  await assert.rejects(reviewClip(admin, risky.id, { approve: true }), isApiError(409, RISK_UNCONFIRMED));
  await assert.rejects(reviewClip(admin, risky.id, { approve: true, confirmRisk: false }), isApiError(409, RISK_UNCONFIRMED));
  assert.deepEqual([(await row(risky.id)).status, (await row(risky.id)).paid, await gains(risky.id)], ["En attente", 0, 0]);
  // Avec la confirmation : validée, gain crédité, risque accepté inscrit au journal (nom de l'admin, score).
  await reviewClip(admin, risky.id, { approve: true, confirmRisk: true });
  assert.deepEqual([(await row(risky.id)).status, (await row(risky.id)).paid, await gains(risky.id)], ["Validée", 2000, 1]);
  assert.equal(await logged(riskAcceptedText(risky.title, 80, "Samia Admin")), 1);
  assert.equal(riskAcceptedText("Derby", 80, "Samia Admin"), "Risque élevé accepté par Samia Admin pour le clip « Derby » (score 80/100).");

  // Risque moyen (59) : validé sans confirmation, sans ligne de risque au journal. Refus : jamais de confirmation.
  const medium = await clip({ riskScore: 59 });
  await reviewClip(admin, medium.id, { approve: true });
  assert.equal((await row(medium.id)).status, "Validée");
  assert.equal(await logged(riskAcceptedText(medium.title, 59, "Samia Admin")), 0);
  const refused = await clip({ riskScore: 100 });
  await reviewClip(admin, refused.id, { approve: false, reason: "Vues suspectes ou achetées" });
  assert.equal((await row(refused.id)).status, "Refusée");

  // Recours accepté sur un clip à risque élevé : même règle (le recours reste en attente sans la confirmation).
  const contested = await clip({ status: "Refusée", reason: "Doublon d'un clip existant", riskScore: 65 });
  await db.insert(schema.appeals).values({ id: "ap1", publicationId: contested.id, userId: clipper.id, message: "La vidéo est bien la mienne, voici la preuve.", proof: "media:preuve" });
  await assert.rejects(reviewAppeal(admin, "ap1", { approve: true, reason: "Preuve vérifiée" }), isApiError(409, RISK_UNCONFIRMED));
  assert.equal((await db.select().from(schema.appeals).where(eq(schema.appeals.id, "ap1")))[0].status, "En attente");
  await reviewAppeal(admin, "ap1", { approve: true, reason: "Preuve vérifiée", confirmRisk: true });
  assert.deepEqual([(await row(contested.id)).status, (await row(contested.id)).paid], ["Validée", 2000]);
  assert.equal(await logged(riskAcceptedText(contested.title, 65, "Samia Admin")), 1);
});

test("retraits et recharges : montant confirmé contrôlé, retrait à risque payé seulement avec la confirmation de l'équipe", async () => {
  const db = await getDb();
  const admin = await addUser(db, "admin", { name: "Karim Admin" });
  const campaign = await addCampaign(db);
  const op = async (userId: string, type: "retrait" | "recharge", amount: number, fee = 0) => {
    const [t] = await db.insert(T).values({
      id: newId(), ref: newRef(), userId, type, amount, fee, status: "En cours", method: type === "retrait" ? "BaridiMob" : "virement bancaire",
      payoutAccount: type === "retrait" ? "00799999000111222333" : null, label: type,
    }).returning();
    return t;
  };
  const status = async (id: string) => (await db.select().from(T).where(eq(T.id, id)))[0].status;

  // Retrait d'un clipper dont un clip validé est à risque élevé (le score a monté après la validation).
  const lina = await addUser(db, "clipper", { name: "Lina Mansouri", payoutMethod: "BaridiMob", payoutAccount: "00799999000111222333" });
  await addPublication(db, lina.id, campaign.id, { status: "Validée", ownership: "verified", riskScore: 70 });
  await addPublication(db, lina.id, campaign.id, { status: "En attente", ownership: "verified", riskScore: 90 });
  const w1 = await op(lina.id, "retrait", -5000, 100);
  // Montant différent de celui de l'opération, ou absent du type : refusé (409), rien n'est écrit.
  await assert.rejects(reviewTransaction(admin, w1.id, { approve: true, expectedAmount: 4900 }), isApiError(409, amountChangedText(5000, 4900)));
  assert.equal(amountChangedText(5000, 4900), "Le montant de cette opération est de 5 000 DA, et non 4 900 DA : vérifiez-la de nouveau");
  // Bon montant mais alertes non confirmées : refusé (409) ; un clip en attente à risque élevé ne compte pas (rien payé).
  await assert.rejects(reviewTransaction(admin, w1.id, { approve: true, expectedAmount: 5000 }), isApiError(409, WITHDRAWAL_RISK_UNCONFIRMED));
  assert.equal(await status(w1.id), "En cours");
  await reviewTransaction(admin, w1.id, { approve: true, expectedAmount: 5000, confirmRisk: true });
  assert.equal(await status(w1.id), "Validé");
  assert.equal(await logged(withdrawalRiskAcceptedText(5000, "Lina Mansouri", "1 clip validé à risque élevé", "Karim Admin")), 1);
  assert.equal(withdrawalRiskAcceptedText(5000, "Lina Mansouri", "1 clip validé à risque élevé", "Karim Admin"),
    "Alerte de risque acceptée par Karim Admin pour le retrait de 5 000 DA de Lina Mansouri : 1 clip validé à risque élevé.");

  // Clipper suspendu, sans clip à risque : confirmation demandée aussi, trace « compte suspendu ».
  const amira = await addUser(db, "clipper", { name: "Amira Khelifi", status: "Suspendu" });
  const w2 = await op(amira.id, "retrait", -3000);
  await assert.rejects(reviewTransaction(admin, w2.id, { approve: true, expectedAmount: 3000 }), isApiError(409, WITHDRAWAL_RISK_UNCONFIRMED));
  await reviewTransaction(admin, w2.id, { approve: true, expectedAmount: 3000, confirmRisk: true });
  assert.equal(await logged(withdrawalRiskAcceptedText(3000, "Amira Khelifi", "compte suspendu", "Karim Admin")), 1);

  // Retrait sans alerte : payé avec le bon montant, sans confirmation de risque ni ligne de risque au journal.
  const yacine = await addUser(db, "clipper", { name: "Yacine Benali" });
  await addPublication(db, yacine.id, campaign.id, { status: "Validée", ownership: "verified", riskScore: 45 });
  const w3 = await op(yacine.id, "retrait", -2000);
  await reviewTransaction(admin, w3.id, { approve: true, expectedAmount: 2000 });
  assert.equal(await status(w3.id), "Validé");
  assert.equal((await db.select().from(A)).filter((a) => a.text.startsWith("Alerte de risque acceptée") && a.text.includes("Yacine")).length, 0);
  // Refus : aucun montant à confirmer, même pour un retrait à risque (l'argent revient au solde du clipper).
  const w4 = await op(lina.id, "retrait", -1500);
  await reviewTransaction(admin, w4.id, { approve: false, reason: "Alertes de risque à examiner" });
  assert.equal(await status(w4.id), "Refusé");

  // Recharge annoncée : l'agence n'est créditée que si le montant confirmé est celui annoncé.
  const agency = await addUser(db, "agence", { name: "Atlas Média", credit: 10_000 });
  const r1 = await op(agency.id, "recharge", 50_000);
  await assert.rejects(reviewTransaction(admin, r1.id, { approve: true, expectedAmount: 5000 }), isApiError(409, amountChangedText(50_000, 5000)));
  const credit = async () => (await db.select().from(schema.users).where(eq(schema.users.id, agency.id)))[0].credit;
  assert.deepEqual([await status(r1.id), await credit()], ["En cours", 10_000]);
  await reviewTransaction(admin, r1.id, { approve: true, expectedAmount: 50_000 });
  assert.deepEqual([await status(r1.id), await credit()], ["Validé", 60_000]);
});

test("approbation d'une campagne : montant débité confirmé, refusé si le budget a changé pendant l'examen", async () => {
  const db = await getDb();
  const admin = await addUser(db, "admin", { name: "Samia Admin" }), agency = await addUser(db, "agence", { name: "Atlas Média", credit: 200_000 });
  const c = await addCampaign(db, { status: "En attente", ownerId: agency.id, budget: 100_000, commissionRate: 15 });
  const read = async () => ({
    campaign: (await db.select().from(schema.campaigns).where(eq(schema.campaigns.id, c.id)))[0],
    credit: (await db.select().from(schema.users).where(eq(schema.users.id, agency.id)))[0].credit,
  });

  // Sans montant confirmé : refusé (400). L'agence modifie son budget pendant l'examen : l'ancien montant est refusé (409).
  await assert.rejects(setCampaignStatus(admin, c.id, "Active"), isApiError(400, EXPECTED_COST_MISSING));
  await db.update(schema.campaigns).set({ budget: 120_000 }).where(eq(schema.campaigns.id, c.id));
  await assert.rejects(setCampaignStatus(admin, c.id, "Active", { expectedCost: 115_000 }), isApiError(409, fundingChangedText(138_000, 115_000)));
  assert.equal(fundingChangedText(138_000, 115_000),
    "Le budget de cette campagne a changé pendant votre examen : 138 000 DA seront débités à l'agence, et non 115 000 DA. Vérifiez-la de nouveau");
  let s = await read();
  assert.deepEqual([s.campaign.status, s.campaign.reserved, s.credit], ["En attente", 0, 200_000]);
  // Le montant d'aujourd'hui : approuvée, débitée.
  await setCampaignStatus(admin, c.id, "Active", { expectedCost: 138_000 });
  s = await read();
  assert.deepEqual([s.campaign.status, s.campaign.reserved, s.credit], ["Active", 138_000, 62_000]);

  // Pause et reprise (agence ou équipe) : aucun débit, aucune confirmation de montant.
  await setCampaignStatus(agency, c.id, "En pause");
  await setCampaignStatus(admin, c.id, "Active");
  s = await read();
  assert.deepEqual([s.campaign.status, s.credit], ["Active", 62_000]);
});
