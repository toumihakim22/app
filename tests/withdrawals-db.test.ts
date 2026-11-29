// Retraits sur une base PGlite neuve dans un dossier temporaire (services/wallet.ts) :
// - frais : une demande dont les frais atteignent le montant demandé (frais minimum d'un retrait instantané sur un petit
//   montant, quand l'équipe baisse le retrait minimum) est refusée et rien n'est écrit ; un retrait demandé avant ce
//   contrôle ne peut pas être payé, seulement rejeté (montant rendu au solde du clipper).
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "../lib/server/db";
import { ApiError } from "../lib/server/http";
import { newId, newRef } from "../lib/server/ids";
import { instantFeeTooHighText, WITHDRAWAL_FEE_TOO_HIGH } from "../lib/server/rules";
import { saveSettings } from "../lib/server/settings";
import { balances } from "../lib/server/services/money";
import { requestWithdrawal, reviewTransaction } from "../lib/server/services/wallet";
import { addUser, setEnv, tempPglite } from "./fixtures";

after(tempPglite("clipboost-withdrawals-"));
for (const k of ["DATABASE_URL", "VERCEL_ENV"]) delete process.env[k];
setEnv({ NODE_ENV: "test" });

const T = schema.transactions;
const isApiError = (status: number, text: string) => (err: unknown) => err instanceof ApiError && err.status === status && err.message === text;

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
  const [old] = await db.insert(T).values({ id: newId(), ref: newRef(), userId: lina.id, type: "retrait", amount: -80, fee: 100, status: "En cours", method: "BaridiMob", label: "Retrait instantané vers BaridiMob" }).returning();
  assert.equal(await available(), 769);
  await assert.rejects(reviewTransaction(admin, old.id, { approve: true, expectedAmount: 80, confirmRisk: true }), isApiError(400, WITHDRAWAL_FEE_TOO_HIGH));
  assert.equal((await db.select().from(T).where(eq(T.id, old.id)))[0].status, "En cours");
  await reviewTransaction(admin, old.id, { approve: false });
  assert.deepEqual([(await db.select().from(T).where(eq(T.id, old.id)))[0].status, await available()], ["Refusé", 849]);
});
