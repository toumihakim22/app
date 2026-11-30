// Comptabilité de la plateforme sur une base PGlite neuve dans un dossier temporaire (services/state.ts, accounting de
// l'admin, et services/documents.ts, colonne « Catégorie » de l'export CSV) : commissions des campagnes d'agences,
// primes du classement et de parrainage versées, gains versés sur les campagnes de l'équipe (sans propriétaire, ou
// propriétaire administrateur) ; la catégorie de chaque gain dit qui le paie.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { BRAND_NAME } from "../lib/brand";
import { getDb, schema } from "../lib/server/db";
import { newId, newRef } from "../lib/server/ids";
import { prizeLabel, referralLabel } from "../lib/server/rules";
import { reviewClip } from "../lib/server/services/clips";
import { exportTransactions } from "../lib/server/services/documents";
import { stateFor } from "../lib/server/services/state";
import { addCampaign, addPublication, addUser, setEnv, tempPglite } from "./fixtures";

after(tempPglite("clipboost-accounting-"));
for (const k of ["DATABASE_URL", "VERCEL_ENV"]) delete process.env[k];
setEnv({ NODE_ENV: "test" });

test("comptabilité de l'admin : commissions, primes, parrainages et campagnes de l'équipe ; catégorie de chaque gain dans l'export", async () => {
  const db = await getDb();
  const admin = await addUser(db, "admin", { name: "Samia Admin" });
  const agency = await addUser(db, "agence", { name: "Tassili Sport" });
  const yacine = await addUser(db, "clipper", { name: "Yacine Benali" }), lina = await addUser(db, "clipper", { name: "Lina Ouali" });
  // 100 DA les 1 000 vues. Campagne d'agence (commission de 15 %), campagne de l'équipe (sans propriétaire) et ancienne
  // campagne de l'équipe dont le propriétaire est un administrateur.
  const terms = { rate: 100, minPayout: 100, maxPayout: 30_000, budget: 100_000 };
  const derby = await addCampaign(db, { ...terms, title: "Derby Algérois", ownerId: agency.id, commissionRate: 15, reserved: 115_000 });
  const kahwa = await addCampaign(db, { ...terms, title: "Kahwa du matin" });
  const ramadan = await addCampaign(db, { ...terms, title: "Soirées de Ramadan", ownerId: admin.id });
  await addCampaign(db, { ...terms, title: "En attente", ownerId: agency.id, commissionRate: 15, status: "En attente" });
  for (const [campaignId, views] of [[derby.id, 33_330], [kahwa.id, 12_000], [ramadan.id, 6000]] as const) {
    const clip = await addPublication(db, yacine.id, campaignId, { views, ownership: "verified" });
    await reviewClip(admin, clip.id, { approve: true });
  }
  // Primes du classement de la semaine 47 (5 000 et 3 000 DA ; la 3e place à 0 DA n'est pas versée) et prime de parrainage.
  const gain = async (amount: number, label: string, userId = yacine.id) => {
    const id = newId();
    await db.insert(schema.transactions).values({ id, ref: newRef(), userId, type: "gain", label, amount, status: "Validé" });
    return id;
  };
  await db.insert(schema.weeklyAwards).values([
    { week: "2026-W47", rank: 1, userId: yacine.id, views: 90_000, amount: 5000, transactionId: await gain(5000, prizeLabel("2026-W47", 1)) },
    { week: "2026-W47", rank: 2, userId: lina.id, views: 60_000, amount: 3000, transactionId: await gain(3000, prizeLabel("2026-W47", 2), lina.id) },
    { week: "2026-W47", rank: 3, userId: agency.id, views: 1000, amount: 0, transactionId: null },
  ]);
  await db.insert(schema.referralRewards).values({ refereeId: lina.id, referrerId: yacine.id, amount: 500, transactionId: await gain(500, referralLabel("Lina Ouali")) });

  // Commission : 15 % de 3 333 DA consommés (499,95 → 500 DA). Coûts : 8 000 + 500 + 1 200 + 600 DA.
  assert.deepEqual((await stateFor(admin)).accounting, {
    commissions: 500, prizes: { amount: 8000, count: 2 }, referrals: { amount: 500, count: 1 }, internal: { amount: 1800, count: 2 }, costs: 10_300, balance: -9800,
  });
  // Réservée à l'admin.
  assert.equal((await stateFor(agency)).accounting, undefined);
  assert.equal((await stateFor(yacine)).accounting, undefined);

  // Export CSV des gains : catégorie (dernière colonne) et montant de chaque ligne.
  const lines = (await exportTransactions({ type: "gain" })).slice(1).trim().split("\r\n");
  assert.equal(lines[0].split(";").at(-1), "Catégorie");
  const rows = lines.slice(1).map((l) => l.split(";")).map((c) => `${c.at(-1)} : ${c[8]}`).sort();
  assert.deepEqual(rows, [
    "Gain de campagne d'agence : 3333", `Gain de campagne ${BRAND_NAME} : 1200`, `Gain de campagne ${BRAND_NAME} : 600`,
    "Prime de parrainage : 500", "Prime du classement : 3000", "Prime du classement : 5000",
  ].sort());
});
