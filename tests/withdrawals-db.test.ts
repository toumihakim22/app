// Retraits sur une base PGlite neuve dans un dossier temporaire (services/wallet.ts, services/profile.ts) :
// - migration 0015 : compte des retraits déjà demandés (compte actuel du profil), aucun pour les autres opérations ;
// - frais : une demande dont les frais atteignent le montant demandé (frais minimum d'un retrait instantané sur un petit
//   montant, quand l'équipe baisse le retrait minimum) est refusée et rien n'est écrit ; un retrait demandé avant ce
//   contrôle ne peut pas être payé, seulement rejeté (montant rendu au solde du clipper) ;
// - compte : celui du profil au moment de la demande est enregistré avec elle ; un changement de compte ensuite ne le
//   modifie pas (noté au journal tant qu'un retrait attend l'équipe) ; un retrait sans compte enregistré est seulement rejeté.
import assert from "node:assert/strict";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { getDb, schema } from "../lib/server/db";
import { ApiError } from "../lib/server/http";
import { newId, newRef } from "../lib/server/ids";
import { instantFeeTooHighText, payoutChangedText, WITHDRAWAL_ACCOUNT_MISSING, WITHDRAWAL_FEE_TOO_HIGH } from "../lib/server/rules";
import { saveSettings } from "../lib/server/settings";
import { balances } from "../lib/server/services/money";
import { updateProfile } from "../lib/server/services/profile";
import { stateFor } from "../lib/server/services/state";
import { requestWithdrawal, reviewTransaction } from "../lib/server/services/wallet";
import { addUser, setEnv, tempPglite } from "./fixtures";

after(tempPglite("clipboost-withdrawals-"));
for (const k of ["DATABASE_URL", "VERCEL_ENV"]) delete process.env[k];
setEnv({ NODE_ENV: "test" });

const T = schema.transactions;
const isApiError = (status: number, text: string) => (err: unknown) => err instanceof ApiError && err.status === status && err.message === text;

test("migration 0015 : compte des retraits déjà demandés (compte actuel du profil), aucun pour les autres opérations", async () => {
  // Base au schéma d'avant (migrations 0000 à 0014) : retraits en cours et versé, gain et recharge, un clipper sans compte.
  const old = join(dirname(process.env.PGLITE_DIR!), "drizzle-0014");
  cpSync("drizzle", old, { recursive: true });
  const journal = JSON.parse(readFileSync(join(old, "meta/_journal.json"), "utf8"));
  journal.entries = journal.entries.filter((e: { idx: number }) => e.idx <= 14);
  writeFileSync(join(old, "meta/_journal.json"), JSON.stringify(journal));
  const client = new PGlite(process.env.PGLITE_DIR);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: old });
  await client.query(`insert into users (id, role, email, password_hash, name, payout_method, payout_account) values
    ('m1', 'clipper', 'm1@test.dz', '', 'Clipper Un', 'CCP', '0021234567 clé 89'), ('m2', 'clipper', 'm2@test.dz', '', 'Clipper Deux', null, null),
    ('ag', 'agence', 'ag@test.dz', '', 'Agence', null, null)`);
  await client.query(`insert into transactions (id, ref, user_id, type, label, amount, status, method) values
    ('wp', 'T-MIG001', 'm1', 'retrait', 'Retrait vers CCP', -2000, 'En cours', 'CCP'), ('wv', 'T-MIG002', 'm1', 'retrait', 'Retrait vers CCP', -3000, 'Validé', 'CCP'),
    ('wn', 'T-MIG003', 'm2', 'retrait', 'Retrait vers CCP', -2500, 'En cours', 'CCP'), ('g1', 'T-MIG004', 'm1', 'gain', 'Gain', 5000, 'Validé', null),
    ('r1', 'T-MIG005', 'ag', 'recharge', 'Recharge par virement bancaire', 50000, 'En cours', 'virement bancaire')`);

  await migrate(db, { migrationsFolder: "drizzle" });
  const accounts = async () => (await db.select({ id: T.id, account: T.payoutAccount }).from(T).orderBy(T.id)).map((r) => [r.id, r.account]);
  const expected = [["g1", null], ["r1", null], ["wn", null], ["wp", "0021234567 clé 89"], ["wv", "0021234567 clé 89"]];
  assert.deepEqual(await accounts(), expected);
  // Relancée : rien ne change.
  await migrate(db, { migrationsFolder: "drizzle" });
  assert.deepEqual(await accounts(), expected);
  await client.close();
});

test("frais d'un retrait : refusé quand ils atteignent le montant demandé ; un ancien retrait dans ce cas est seulement rejeté", async () => {
  const db = await getDb();
  const admin = await addUser(db, "admin", { name: "Samia Admin" });
  const lina = await addUser(db, "clipper", { name: "Lina Mansouri", payoutMethod: "BaridiMob", payoutAccount: "00799999000111222333" });
  // 1 000 DA retirables (gain validé, rétention passée).
  await db.insert(T).values({ id: newId(), ref: newRef(), userId: lina.id, type: "gain", label: "Gain", amount: 1000, status: "Validé", availableAt: new Date(Date.now() - 60_000) });
  const withdrawals = async () => (await db.select().from(T).where(eq(T.userId, lina.id))).filter((t) => t.type === "retrait");
  const available = async () => (await balances(db, lina.id)).available;

  // L'équipe baisse le retrait minimum à 50 DA ; frais du retrait instantané : 2 %, 100 DA au minimum.
  await saveSettings({ minWithdraw: 50, instantFeePercent: 2, instantMinFee: 100 });
  // 50 DA ou 100 DA en instantané : 100 DA de frais, rien ne serait versé. Refusé, rien n'est écrit, le solde est intact.
  for (const amount of [50, 100]) await assert.rejects(requestWithdrawal(lina, amount, true), isApiError(400, instantFeeTooHighText(amount, 100)));
  assert.equal(instantFeeTooHighText(50, 100), "Les frais du retrait instantané (100 DA) atteignent le montant demandé (50 DA) : demandez davantage, ou un retrait standard, sans frais");
  assert.deepEqual([(await withdrawals()).length, await available()], [0, 1000]);
  // 101 DA en instantané (1 DA versé) et 50 DA en standard (aucun frais) : acceptés.
  await requestWithdrawal(lina, 101, true);
  await requestWithdrawal(lina, 50, false);
  assert.deepEqual((await withdrawals()).map((t) => [t.amount, t.fee]).sort((a, b) => a[0] - b[0]), [[-101, 100], [-50, 0]]);
  assert.equal(await available(), 849);

  // Retrait demandé avant ce contrôle (80 DA, 100 DA de frais) : jamais payé, même confirmé ; rejeté, le montant revient.
  const [old] = await db.insert(T).values({ id: newId(), ref: newRef(), userId: lina.id, type: "retrait", amount: -80, fee: 100, status: "En cours", method: "BaridiMob", payoutAccount: lina.payoutAccount, label: "Retrait instantané vers BaridiMob" }).returning();
  assert.equal(await available(), 769);
  await assert.rejects(reviewTransaction(admin, old.id, { approve: true, expectedAmount: 80, confirmRisk: true }), isApiError(400, WITHDRAWAL_FEE_TOO_HIGH));
  assert.equal((await db.select().from(T).where(eq(T.id, old.id)))[0].status, "En cours");
  await reviewTransaction(admin, old.id, { approve: false, reason: "Frais supérieurs au montant" });
  assert.deepEqual([(await db.select().from(T).where(eq(T.id, old.id)))[0].status, await available()], ["Refusé", 849]);
});

test("compte d'un retrait : celui de la demande, même si le clipper change de compte ensuite ; un retrait sans compte est seulement rejeté", async () => {
  const db = await getDb();
  const admin = await addUser(db, "admin", { name: "Karim Admin" });
  const amira = await addUser(db, "clipper", { name: "Amira Khelifi", payoutMethod: "BaridiMob", payoutAccount: "00799999001234567890" });
  const other = await addUser(db, "clipper", { name: "Autre Clipper" });
  await db.insert(T).values({ id: newId(), ref: newRef(), userId: amira.id, type: "gain", label: "Gain", amount: 10_000, status: "Validé", availableAt: new Date(Date.now() - 60_000) });
  const withdrawal = async (id: string) => (await db.select().from(T).where(eq(T.id, id)))[0];
  const ids = async () => (await db.select({ id: T.id }).from(T).where(and(eq(T.userId, amira.id), eq(T.type, "retrait")))).map((r) => r.id);
  const logged = async () => (await db.select().from(schema.activity).where(eq(schema.activity.text, payoutChangedText("Amira Khelifi")))).length;

  // Demande : moyen et compte du profil enregistrés avec elle.
  await requestWithdrawal(amira, 2000, false);
  const [w1] = await ids();
  assert.deepEqual([(await withdrawal(w1)).method, (await withdrawal(w1)).payoutAccount], ["BaridiMob", "00799999001234567890"]);
  // Changement de compte pendant que ce retrait attend l'équipe : le profil change, pas le retrait ; noté au journal.
  await updateProfile(amira, { payoutMethod: "CCP", payoutAccount: " 0029999999 clé 11 " });
  assert.equal((await withdrawal(w1)).payoutAccount, "00799999001234567890");
  assert.equal(await logged(), 1);
  assert.equal(payoutChangedText("Amira Khelifi"), "Amira Khelifi a changé de compte de retrait : ses retraits en cours restent versés sur le compte de leur demande.");
  // Ce que voient l'équipe et la clipper : le compte de la demande ; un autre clipper ne voit pas ce retrait.
  type Row = { id: string; payoutAccount: string | null };
  const seen = async (u: typeof amira) => ((await stateFor(u)).transactions as Row[]).find((t) => t.id === w1)?.payoutAccount;
  assert.deepEqual([await seen(admin), await seen(amira), await seen(other)], ["00799999001234567890", "00799999001234567890", undefined]);

  // Nouvelle demande, avec l'objet de session d'avant le changement : moyen et compte relus en base, sous verrou.
  await requestWithdrawal(amira, 1500, false);
  const w2 = (await ids()).find((id) => id !== w1)!;
  assert.deepEqual([(await withdrawal(w2)).method, (await withdrawal(w2)).payoutAccount, (await withdrawal(w2)).label], ["CCP", "0029999999 clé 11", "Retrait vers CCP"]);
  // L'équipe paie les deux retraits, chacun sur le compte de sa demande ; un changement ensuite n'est plus noté.
  await reviewTransaction(admin, w1, { approve: true, expectedAmount: 2000 });
  await reviewTransaction(admin, w2, { approve: true, expectedAmount: 1500 });
  assert.deepEqual([(await withdrawal(w1)).status, (await withdrawal(w2)).status], ["Validé", "Validé"]);
  await updateProfile(amira, { payoutAccount: "0021111111 clé 22" });
  assert.equal(await logged(), 1);

  // Retrait sans compte enregistré (profil sans compte à la migration 0015) : jamais payé, seulement rejeté.
  const [legacy] = await db.insert(T).values({ id: newId(), ref: newRef(), userId: amira.id, type: "retrait", amount: -1000, status: "En cours", method: "CCP", payoutAccount: null, label: "Retrait vers CCP" }).returning();
  await assert.rejects(reviewTransaction(admin, legacy.id, { approve: true, expectedAmount: 1000 }), isApiError(400, WITHDRAWAL_ACCOUNT_MISSING));
  assert.equal((await withdrawal(legacy.id)).status, "En cours");
  await reviewTransaction(admin, legacy.id, { approve: false, reason: "Compte de retrait manquant" });
  assert.equal((await withdrawal(legacy.id)).status, "Refusé");
});
