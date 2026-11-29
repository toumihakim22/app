// Financement des campagnes d'agence sur une base PGlite neuve dans un dossier temporaire (services/campaigns.ts, règles
// fundingCost, topUpCost et endRefund) : approbation (budget + commission), ajouts de budget dont la commission est
// calculée sur le budget total (découper un ajout ne change rien), remboursement de fin de campagne jamais supérieur à ce
// qui a été prélevé ; une ancienne campagne dont les petits ajouts n'ont pas payé de commission ne la récupère pas.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "../lib/server/db";
import { addBudget, setCampaignStatus } from "../lib/server/services/campaigns";
import { addCampaign, addUser, setEnv, tempPglite } from "./fixtures";

after(tempPglite("clipboost-funding-"));
for (const k of ["DATABASE_URL", "VERCEL_ENV"]) delete process.env[k];
setEnv({ NODE_ENV: "test" });

const U = schema.users, C = schema.campaigns;

test("commission des ajouts de budget sur le budget total ; fin de campagne : rien de plus que ce qui a été prélevé", async () => {
  const db = await getDb();
  const admin = await addUser(db, "admin", { name: "Samia Admin" });
  const agency = await addUser(db, "agence", { name: "Tassili Sport", credit: 200_000 });
  const credit = async () => (await db.select({ credit: U.credit }).from(U).where(eq(U.id, agency.id)))[0].credit;
  const campaign = async (id: string) => (await db.select().from(C).where(eq(C.id, id)))[0];

  // Approbation : 50 003 DA de budget + 7 500 DA de commission (15 %).
  const c = await addCampaign(db, { ownerId: agency.id, status: "En attente", budget: 50_003, commissionRate: 15, maxPayout: 20_000 });
  await setCampaignStatus(admin, c.id, "Active", { expectedCost: 57_503 });
  assert.deepEqual([await credit(), (await campaign(c.id)).reserved], [142_497, 57_503]);
  // 100 ajouts de 3 DA (0,45 DA de commission chacun, arrondi à 0 avant) : 45 DA de commission en tout, comme un ajout de 300 DA.
  for (let i = 0; i < 100; i++) await addBudget(agency, c.id, 3);
  assert.deepEqual([(await campaign(c.id)).budget, (await campaign(c.id)).reserved, await credit()], [50_303, 57_848, 142_152]);
  // Fin sans rien consommer : tout ce qui a été prélevé revient, rien de plus.
  await setCampaignStatus(admin, c.id, "Terminée");
  assert.deepEqual([await credit(), (await campaign(c.id)).reserved], [200_000, 0]);

  // Une partie consommée (33 333 DA versés aux clippers) : l'agence paie ce budget et sa commission (5 000 DA).
  const d = await addCampaign(db, { ownerId: agency.id, status: "En attente", budget: 100_000, commissionRate: 15, maxPayout: 20_000 });
  await setCampaignStatus(admin, d.id, "Active", { expectedCost: 115_000 });
  await db.update(C).set({ spent: 33_333 }).where(eq(C.id, d.id));
  await setCampaignStatus(admin, d.id, "Terminée");
  assert.deepEqual([await credit(), (await campaign(d.id)).reserved], [200_000 - 38_333, 38_333]);

  // Ancienne campagne financée avant ce changement : 1 000 ajouts de 3 DA sans commission (60 503 DA prélevés pour
  // 53 003 DA de budget). Avant, sa fin rendait 60 953 DA (+450 DA pour l'agence, « réservé » à −450) ; maintenant 60 503.
  const e = await addCampaign(db, { ownerId: agency.id, status: "Active", budget: 53_003, reserved: 60_503, commissionRate: 15, maxPayout: 20_000 });
  const before = await credit();
  await setCampaignStatus(admin, e.id, "Terminée");
  assert.deepEqual([await credit() - before, (await campaign(e.id)).reserved], [60_503, 0]);
  // Campagne en attente : l'ajout s'ajoute au budget, rien n'est prélevé avant l'approbation.
  const f = await addCampaign(db, { ownerId: agency.id, status: "En attente", budget: 50_000, commissionRate: 15, maxPayout: 20_000 });
  const beforeF = await credit();
  await addBudget(agency, f.id, 3);
  assert.deepEqual([(await campaign(f.id)).budget, (await campaign(f.id)).reserved, await credit()], [50_003, 0, beforeF]);
});
