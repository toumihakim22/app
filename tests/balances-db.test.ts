// Soldes des clippers (services/money.ts) sur une base PGlite neuve : balancesOf, une seule requête pour tous les clippers
// de l'état de l'équipe, donne pour chaque compte exactement les soldes de balances (celle que vérifie une demande de
// retrait), sur toutes les sortes d'opérations : gain retirable, gain en rétention, gain en cours ou refusé, retrait en
// cours, validé ou refusé, recharge d'agence. Un compte sans opération a des soldes nuls. Les retraits versés et en cours
// du portefeuille (withdrawalTotals) complètent les soldes : gains validés = en rétention + retirable + retraits.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { getDb, schema } from "../lib/server/db";
import { newId, newRef } from "../lib/server/ids";
import { balances, balancesOf, withdrawalTotals, type Balances } from "../lib/server/services/money";
import { addUser, setEnv, tempPglite } from "./fixtures";

after(tempPglite("loop-balances-"));
for (const k of ["DATABASE_URL", "VERCEL_ENV"]) delete process.env[k];
setEnv({ NODE_ENV: "test" });

type Kind = { type: "gain" | "retrait" | "recharge"; status: "Validé" | "En cours" | "Refusé"; amount: number; availableAt?: Date };

test("balancesOf : pour chaque compte, les soldes de balances, calculés en une requête", async () => {
  const db = await getDb(), now = Date.now(), DAY = 86_400_000;
  const kinds: Kind[] = [
    { type: "gain", status: "Validé", amount: 1_000, availableAt: new Date(now - DAY) }, // retirable
    { type: "gain", status: "Validé", amount: 700, availableAt: new Date(now + 2 * DAY) }, // en rétention
    { type: "gain", status: "En cours", amount: 300, availableAt: new Date(now - DAY) }, // pas encore validé : rien
    { type: "gain", status: "Refusé", amount: 900, availableAt: new Date(now - DAY) }, // rien
    { type: "retrait", status: "En cours", amount: -400 }, // retiré du solde retirable
    { type: "retrait", status: "Validé", amount: -200 }, // retiré du solde retirable
    { type: "retrait", status: "Refusé", amount: -5_000 }, // rendu : rien
    { type: "recharge", status: "Validé", amount: 50_000 }, // crédit d'agence : rien
  ];
  // Règles écrites une seconde fois ici, pour vérifier les deux fonctions et pas seulement leur accord.
  const expected = (rows: Kind[]): Balances => {
    const gains = rows.filter((r) => r.type === "gain" && r.status === "Validé");
    const ready = gains.filter((r) => r.availableAt!.getTime() <= now), held = gains.filter((r) => r.availableAt!.getTime() > now);
    const withdrawn = rows.filter((r) => r.type === "retrait" && r.status !== "Refusé");
    const sum = (list: Kind[]) => list.reduce((s, r) => s + r.amount, 0);
    return { available: sum(ready) + sum(withdrawn), pending: sum(held), earned: sum(gains) };
  };

  const want = new Map<string, Balances>();
  for (let i = 0; i < 6; i++) {
    const u = await addUser(db, "clipper");
    // Chaque compte a sa propre combinaison d'opérations, certaines en double.
    const rows = kinds.filter((_, k) => (i + k) % 3 !== 0).flatMap((kind, k) => Array.from({ length: 1 + ((i + k) % 2) }, () => kind));
    await db.insert(schema.transactions).values(rows.map((r) => ({ id: newId(), ref: newRef(), userId: u.id, label: "Essai", ...r })));
    want.set(u.id, expected(rows));
  }
  const empty = (await addUser(db, "clipper")).id;
  want.set(empty, { available: 0, pending: 0, earned: 0 });
  assert.ok([...want.values()].some((b) => b.available !== 0 && b.pending !== 0), "soldes variés");

  const grouped = await balancesOf(db, [...want.keys()]);
  assert.equal(grouped.size, want.size);
  for (const [id, b] of want) {
    assert.deepEqual(await balances(db, id), b, `balances ${id}`);
    assert.deepEqual(grouped.get(id), b, `balancesOf ${id}`);
  }
  assert.deepEqual(await balancesOf(db, []), new Map());
});

test("withdrawalTotals : retraits versés et en cours, frais compris ; gains validés = rétention + retirable + retraits", async () => {
  const db = await getDb(), now = Date.now(), DAY = 86_400_000;
  const u = await addUser(db, "clipper"), other = await addUser(db, "clipper");
  const rows: (Kind & { fee?: number })[] = [
    { type: "gain", status: "Validé", amount: 5_000, availableAt: new Date(now - 10 * DAY) },
    { type: "gain", status: "Validé", amount: 1_200, availableAt: new Date(now + 3 * DAY) }, // en rétention
    { type: "gain", status: "Refusé", amount: 900, availableAt: new Date(now - DAY) },
    { type: "retrait", status: "Validé", amount: -2_000, fee: 0 }, // versé
    { type: "retrait", status: "Validé", amount: -1_000, fee: 100 }, // versé (instantané : 900 reçus, 1 000 retirés du solde)
    { type: "retrait", status: "En cours", amount: -500 }, // en cours
    { type: "retrait", status: "Refusé", amount: -700 }, // rendu au solde : ni versé ni en cours
  ];
  await db.insert(schema.transactions).values(rows.map((r) => ({ id: newId(), ref: newRef(), userId: u.id, label: "Essai", ...r })));
  // Les opérations d'un autre compte ne comptent pas.
  await db.insert(schema.transactions).values({ id: newId(), ref: newRef(), userId: other.id, label: "Essai", type: "retrait", status: "Validé", amount: -4_000 });

  const w = await withdrawalTotals(db, u.id), b = await balances(db, u.id);
  assert.deepEqual(w, { withdrawn: 3_000, withdrawing: 500 });
  assert.deepEqual(b, { available: 5_000 - 3_000 - 500, pending: 1_200, earned: 6_200 });
  assert.equal(b.earned, b.pending + b.available + w.withdrawing + w.withdrawn, "chaque dinar validé est quelque part");
  assert.deepEqual(await withdrawalTotals(db, (await addUser(db, "clipper")).id), { withdrawn: 0, withdrawing: 0 });
});
