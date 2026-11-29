// Parrainage sur une base PGlite neuve dans un dossier temporaire (services/referrals.ts, appelé par services/wallet.ts) :
// - inscription : le code d'un clipper est ignoré pour un compte de sa propre boîte mail (« +étiquette », points de
//   Gmail, googlemail.com), accepté pour une autre boîte ;
// - premier retrait validé d'un filleul : prime refusée, avec la raison au journal, si le parrain ou le filleul est
//   suspendu, si le filleul retire vers le même compte ou a la même boîte mail que son parrain, ou si des clips validés du
//   filleul sont à risque élevé (même quand l'équipe paie le retrait en acceptant ce risque) ; versée sinon, une seule fois.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "../lib/server/db";
import { newId, newRef } from "../lib/server/ids";
import { type ReferralRefusal, referralLabel, referralPaidText, referralRefusedText } from "../lib/server/rules";
import { DEFAULT_SETTINGS } from "../lib/server/settings";
import { referralFields } from "../lib/server/services/referrals";
import { reviewTransaction } from "../lib/server/services/wallet";
import { addCampaign, addPublication, addUser, setEnv, tempPglite } from "./fixtures";

after(tempPglite("clipboost-referrals-"));
for (const k of ["DATABASE_URL", "VERCEL_ENV"]) delete process.env[k];
setEnv({ NODE_ENV: "test" });

const U = schema.users, T = schema.transactions, R = schema.referralRewards, A = schema.activity;
const logged = async (text: string) => (await (await getDb()).select().from(A).where(eq(A.text, text))).length;

test("inscription : le code d'un parrain est ignoré pour un second compte de sa boîte mail", async () => {
  const db = await getDb();
  const yacine = await addUser(db, "clipper", { name: "Yacine Benali", email: "yacine.benali@gmail.com", referralCode: "YACINE26" });
  const karim = await addUser(db, "clipper", { name: "Karim Belkacem", email: "karim.b@clipboost.dz", referralCode: "KARIM026" });
  const referredBy = async (email: string, code: string) => (await referralFields(db, { id: newId(), role: "clipper", email }, code)).referredBy;
  assert.equal(await referredBy("nour@gmail.com", "yacine26"), yacine.id);
  // Même boîte que le parrain : points ignorés par Gmail, sous-adresse « +étiquette », googlemail.com, majuscules.
  for (const email of ["yacinebenali@gmail.com", "yacine.benali+2@gmail.com", "Y.a.c.i.n.e.Benali+x@googlemail.com"]) {
    assert.equal(await referredBy(email, "YACINE26"), null, email);
  }
  assert.equal(await referredBy("karim.b+second@clipboost.dz", "KARIM026"), null);
  // Ailleurs que chez Gmail, les points comptent : une autre boîte, le code est accepté.
  assert.equal(await referredBy("karimb@clipboost.dz", "KARIM026"), karim.id);
  // Une agence n'est jamais filleule ; le code reste créé pour un clipper même quand le parrain est refusé.
  assert.deepEqual(await referralFields(db, { id: newId(), role: "agence", email: "studio@test.dz" }, "YACINE26"), { referralCode: null, referredBy: null });
  assert.match((await referralFields(db, { id: newId(), role: "clipper", email: "yacinebenali@gmail.com" }, "YACINE26")).referralCode!, /^[A-Z2-9]{8}$/);
});

test("premier retrait d'un filleul : pas de prime pour un compte suspendu, le même compte, la même boîte mail ou des clips à risque élevé", async () => {
  const db = await getDb();
  const admin = await addUser(db, "admin", { name: "Samia Admin" });
  const campaign = await addCampaign(db);
  const parrain = await addUser(db, "clipper", { name: "Lyes Hamdi", email: "lyes@clipboost.dz", payoutMethod: "CCP", payoutAccount: "0021234567 clé 89" });
  let n = 0;
  const filleul = (name: string, extra: Partial<typeof U.$inferInsert> = {}) =>
    addUser(db, "clipper", { name, referredBy: parrain.id, payoutMethod: "BaridiMob", payoutAccount: `0079999900${String(++n).padStart(10, "0")}`, ...extra });
  // Retrait demandé puis payé par l'équipe, alertes de risque acceptées (confirmRisk) : le paiement n'est jamais bloqué.
  const withdraw = async (userId: string, amount = 2000) => {
    const [t] = await db.insert(T).values({ id: newId(), ref: newRef(), userId, type: "retrait", amount: -amount, status: "En cours", method: "BaridiMob", label: "Retrait vers BaridiMob" }).returning();
    await reviewTransaction(admin, t.id, { approve: true, expectedAmount: amount, confirmRisk: true });
    assert.equal((await db.select().from(T).where(eq(T.id, t.id)))[0].status, "Validé");
  };
  const bonuses = async () => (await db.select().from(T).where(and(eq(T.userId, parrain.id), eq(T.type, "gain")))).map((t) => [t.label, t.amount, t.status]);
  const rewarded = async (refereeId: string) => (await db.select().from(R).where(eq(R.refereeId, refereeId))).length;
  const refused = async (referee: { id: string; name: string }, reason: ReferralRefusal) => {
    assert.equal(await logged(referralRefusedText(parrain.name, referee.name, reason)), 1, `${referee.name} : ${reason}`);
    assert.equal(await rewarded(referee.id), 0);
  };

  // Même compte de retrait que le parrain, écrit autrement ; même boîte mail (filleul parrainé avant ce contrôle).
  const meme = await filleul("Lina Mansouri", { payoutAccount: "0021234567 CLÉ-89" });
  const bis = await filleul("Lyes Bis", { email: "Lyes+bis@clipboost.dz" });
  // Filleul suspendu par l'équipe après sa demande de retrait.
  const suspendu = await filleul("Amira Khelifi", { status: "Suspendu" });
  // Un clip validé à risque élevé (le score a monté après la validation) : prime refusée, même si l'équipe paie le retrait.
  const risque = await filleul("Rania Saadi");
  await addPublication(db, risque.id, campaign.id, { status: "Validée", ownership: "verified", riskScore: 75 });
  // Filleul sans alerte : un clip validé à risque moyen et un clip en attente à risque élevé ne comptent pas.
  const nour = await filleul("Nour Saidi");
  await addPublication(db, nour.id, campaign.id, { status: "Validée", ownership: "verified", riskScore: 45 });
  await addPublication(db, nour.id, campaign.id, { status: "En attente", ownership: "verified", riskScore: 95 });

  for (const u of [meme, bis, suspendu, risque, nour]) await withdraw(u.id);
  await refused(meme, "same-account");
  await refused(bis, "same-email");
  await refused(suspendu, "referee-suspended");
  await refused(risque, "risky-clips");
  const bonus = DEFAULT_SETTINGS.referralBonus;
  assert.equal(await logged(referralPaidText(parrain.name, nour.name, bonus)), 1);
  assert.deepEqual(await bonuses(), [[referralLabel(nour.name), bonus, "Validé"]]);
  assert.equal(await rewarded(nour.id), 1);

  // Deuxièmes retraits : rien de plus, pas même pour un filleul refusé dont le risque a disparu (seul le premier compte).
  await db.update(schema.publications).set({ riskScore: 10 }).where(eq(schema.publications.userId, risque.id));
  for (const u of [risque, nour]) await withdraw(u.id, 1500);
  assert.deepEqual(await bonuses(), [[referralLabel(nour.name), bonus, "Validé"]]);
  assert.equal(await logged(referralRefusedText(parrain.name, risque.name, "risky-clips")), 1);

  // Parrain suspendu : le premier retrait d'un nouveau filleul ne lui rapporte rien.
  const sami = await filleul("Sami Ouali");
  await db.update(U).set({ status: "Suspendu" }).where(eq(U.id, parrain.id));
  await withdraw(sami.id);
  await refused(sami, "suspended");
  assert.equal((await bonuses()).length, 1);
});
