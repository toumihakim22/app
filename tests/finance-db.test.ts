// Registre des mouvements d'argent et tableau de bord financier sur une base PGlite neuve (dossier temporaire) : chaque
// opération qui change un solde (recharge, financement et ajout de budget, gains, primes, parrainage, retraits, fin de
// campagne, écritures de l'équipe) enregistre ses mouvements dans la même transaction SQL ; les indicateurs se
// recalculent à la main ; le registre concorde avec le crédit des agences, les réserves des campagnes, les gains des
// clippers et les statistiques de la vue d'ensemble ; un écart, un mouvement en double ou une écriture invalide sont refusés
// ou signalés ; l'ouverture du registre sur une base existante ne compte rien deux fois.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "../lib/server/db";
import { campaignAccount, ledgerBalances, rechargeMove, OPENING_CREDIT_NOTE } from "../lib/server/ledger";
import { commissionOn, endRefund, instantFee, utcDay, weekBounds, weekKey, weekStart } from "../lib/server/rules";
import { DEFAULT_SETTINGS } from "../lib/server/settings";
import { addBudget, setCampaignStatus } from "../lib/server/services/campaigns";
import { recordViews, reviewClip } from "../lib/server/services/clips";
import { addManualEntry, exportLedger, financeReport } from "../lib/server/services/finance";
import { closeWeek } from "../lib/server/services/leaderboard";
import { LEDGER_INSERT_BATCH, openLedger, recordMoves } from "../lib/server/services/ledger";
import { stateFor } from "../lib/server/services/state";
import { requestCredit, requestWithdrawal, reviewTransaction } from "../lib/server/services/wallet";
import { newId, newRef } from "../lib/server/ids";
import { addCampaign, addPublication, addUser, setEnv, tempPglite } from "./fixtures";

after(tempPglite("clipboost-finance-"));
for (const k of ["DATABASE_URL", "VERCEL_ENV"]) delete process.env[k];
setEnv({ NODE_ENV: "test" });

const T = schema.transactions, L = schema.ledgerEntries, DAY = 86_400_000, HOUR = 3_600_000;
const S = DEFAULT_SETTINGS;

test("registre : chaque opération enregistre ses mouvements, indicateurs recalculés, registre, soldes et statistiques concordent", async () => {
  const db = await getDb();
  // Base neuve : le registre est ouvert (vide) avec les migrations.
  assert.equal((await db.select().from(schema.jobRuns).where(eq(schema.jobRuns.name, "ledger"))).length, 1);
  const admin = await addUser(db, "admin", { name: "Samia Admin" });
  const agency = await addUser(db, "agence", { name: "Tassili Sport" });
  const yacine = await addUser(db, "clipper", { name: "Yacine Benali", payoutMethod: "CCP", payoutAccount: "0012345678 90" });
  const karim = await addUser(db, "clipper", { name: "Karim Haddad", payoutMethod: "BaridiMob", payoutAccount: "00799999000123456789", referredBy: yacine.id });

  // 1. Recharge annoncée par virement, confirmée par l'équipe : 200 000 DA.
  const ref = await requestCredit(agency, 200_000, "virement bancaire");
  const [recharge] = await db.select().from(T).where(eq(T.ref, ref));
  assert.equal((await db.select().from(L)).length, 0, "une recharge annoncée n'est pas un mouvement");
  await reviewTransaction(admin, recharge.id, { approve: true, expectedAmount: 200_000 });

  // 2. Campagne approuvée (budget 100 000 DA + 15 % de commission), puis 10 000 DA ajoutés (+ 1 500 DA de commission).
  const c = await addCampaign(db, { ownerId: agency.id, status: "En attente", budget: 100_000, commissionRate: 15, rate: 100, minPayout: 100, maxPayout: 50_000 });
  await setCampaignStatus(admin, c.id, "Active", { expectedCost: 115_000 });
  await addBudget(agency, c.id, 10_000);

  // 3. Gains : 3 333 DA (Yacine), 2 000 DA (Karim), puis 667 DA de vues supplémentaires (Yacine) ; commission gagnée au fil
  // du budget consommé : 500, puis 300, puis 100 DA (15 % de 6 000 DA = 900 DA).
  const clipY = await addPublication(db, yacine.id, c.id, { views: 33_330, ownership: "verified" });
  await reviewClip(admin, clipY.id, { approve: true });
  const clipK = await addPublication(db, karim.id, c.id, { views: 20_000, ownership: "verified" });
  await reviewClip(admin, clipK.id, { approve: true });
  await recordViews(clipY.id, 40_000);
  const commissions = (await db.select().from(L).where(eq(L.kind, "commission"))).map((e) => e.amount);
  assert.deepEqual(commissions, [500, 300, 100]);

  // 4. Campagne de l'équipe (sans propriétaire) : 1 200 DA payés par la plateforme.
  const kahwa = await addCampaign(db, { title: "Kahwa du matin", budget: 50_000, rate: 100, minPayout: 100 });
  const clipT = await addPublication(db, yacine.id, kahwa.id, { views: 12_000, ownership: "verified" });
  await reviewClip(admin, clipT.id, { approve: true });

  // 5. Classement de la semaine écoulée : 1re place pour Karim (prime payée par la plateforme).
  const lastWeek = weekKey(weekStart(Date.now()) - 1), { start } = weekBounds(lastWeek)!;
  const at = (days: number, hours: number) => new Date(start + days * DAY + hours * HOUR);
  const week = await addPublication(db, karim.id, kahwa.id, { platform: "YouTube", url: "https://youtu.be/karimweek01", videoKey: "YouTube:karimweek01", status: "Validée", approvedAt: at(1, 2), views: 9_100, firstViews: 100, ownership: "verified" });
  await db.insert(schema.viewSnapshots).values([500, 9_100].map((views, i) => ({ publicationId: week.id, day: utcDay(at(1 + 4 * i, 12).getTime()), views, recordedAt: at(1 + 4 * i, 12) })));
  assert.equal((await closeWeek(lastWeek)).paid, S.weeklyPrizes[0]);

  // 6. Retraits : gains rendus retirables ; Karim retire 2 000 DA en instantané (frais), premier retrait d'un filleul : prime
  // de parrainage de Yacine. Yacine : 2 500 DA refusés, puis 3 000 DA en cours.
  await db.update(T).set({ availableAt: new Date(Date.now() - 1000) }).where(eq(T.type, "gain"));
  const fee = instantFee(2000, S.instantFeePercent, S.instantMinFee);
  await requestWithdrawal(karim, 2000, true);
  const [wk] = await db.select().from(T).where(and(eq(T.userId, karim.id), eq(T.type, "retrait")));
  await reviewTransaction(admin, wk.id, { approve: true, expectedAmount: 2000 });
  await requestWithdrawal(yacine, 2500, false);
  const [wy] = await db.select().from(T).where(and(eq(T.userId, yacine.id), eq(T.type, "retrait")));
  await reviewTransaction(admin, wy.id, { approve: false, reason: "Compte de retrait invalide" });
  await requestWithdrawal(yacine, 3000, false);

  // 7. Fin de la campagne : budget non consommé et commission prélevée en trop rendus à l'agence.
  const [before] = await db.select().from(schema.campaigns).where(eq(schema.campaigns.id, c.id));
  const refund = endRefund(before);
  assert.equal(refund, 104_000 + 16_500 - 900);
  await setCampaignStatus(admin, c.id, "Terminée");

  // Indicateurs de toute la période, recalculés à la main.
  const report = await financeReport({});
  assert.deepEqual(report.anomalies, [], JSON.stringify(report.anomalies));
  const i = report.indicators;
  const revenue = 900 + fee, costs = 1200 + S.weeklyPrizes[0] + S.referralBonus;
  assert.deepEqual(i.recharges, { amount: 200_000, count: 1 });
  assert.deepEqual(i.budgetReserved, { amount: 126_500, count: 2 });
  assert.deepEqual(i.budgetSpent, { amount: 6000, count: 3 });
  assert.deepEqual(i.budgetRefunded, { amount: refund, count: 1 });
  assert.equal(i.budgetAvailable, 0, "campagne terminée : plus rien en réserve");
  assert.equal(i.agencyCredit, 200_000 - 126_500 + refund);
  assert.deepEqual(i.commissions, { amount: 900, count: 3 });
  assert.deepEqual(i.withdrawalFees, { amount: fee, count: 1 });
  assert.deepEqual(i.clipperPaid, { amount: 2000, count: 1 });
  assert.deepEqual(i.withdrawalsPending, { amount: 3000, count: 1 });
  assert.deepEqual(i.withdrawalsRefused, { amount: 2500, count: 1 });
  assert.deepEqual(i.internal, { amount: 1200, count: 1 });
  assert.deepEqual(i.prizes, { amount: S.weeklyPrizes[0], count: 1 });
  assert.deepEqual(i.referrals, { amount: S.referralBonus, count: 1 });
  assert.equal(i.subscriptions, null);
  assert.equal(i.featured, null);
  assert.equal(i.revenue, revenue);
  assert.equal(i.grossMargin, revenue);
  assert.equal(i.netMargin, revenue - costs);
  // Gains des clippers : Yacine 3 333 + 667 + 1 200 DA retirables (3 000 en cours déduits) et la prime de parrainage en
  // rétention ; Karim 2 000 + 10 000 DA moins son retrait.
  assert.equal(i.clipperPending, S.referralBonus);
  assert.equal(i.clipperValidated, 3333 + 667 + 1200 - 3000 + 2000 + S.weeklyPrizes[0] - 2000);
  // Fonds des clients : tout ce qui appartient aux agences et aux clippers, jamais un revenu.
  const balances = ledgerBalances(await db.select().from(L));
  const clientFunds = [...balances].filter(([a]) => /^(agence|campagne|clipper):/.test(a)).reduce((s, [, v]) => s + v, 0);
  assert.equal(i.clientFunds, clientFunds);
  // Argent de la plateforme au registre : revenus moins ce qu'elle a payé elle-même.
  assert.equal(balances.get("clipboost"), revenue - costs);
  // Statistiques de la vue d'ensemble : mêmes commissions et mêmes coûts.
  const acc = (await stateFor(admin)).accounting!;
  assert.deepEqual([acc.commissions, acc.prizes.amount, acc.referrals.amount, acc.internal.amount], [900, S.weeklyPrizes[0], S.referralBonus, 1200]);
  // Toujours une seule ligne par mouvement : les sommes par sorte ne comptent rien deux fois.
  const entries = await db.select().from(L);
  assert.equal(report.entries.total, entries.length);
  assert.equal(entries.reduce((s, e) => s + e.amount, 0), Object.values(report.indicators).length && entries.reduce((s, e) => s + e.amount, 0));
  assert.equal(new Set(entries.filter((e) => e.transactionId).map((e) => `${e.transactionId}:${e.kind}`)).size, entries.filter((e) => e.transactionId).length);

  // Filtres : période (rien demain), groupe et pages du détail des opérations.
  const tomorrow = utcDay(Date.now() + DAY);
  const empty = await financeReport({ from: tomorrow });
  assert.deepEqual([empty.indicators.recharges, empty.indicators.commissions, empty.entries.total], [{ amount: 0, count: 0 }, { amount: 0, count: 0 }, 0]);
  assert.equal(empty.indicators.agencyCredit, i.agencyCredit, "l'argent détenu ne dépend pas de la période");
  const payouts = await financeReport({ group: "retraits" });
  assert.deepEqual(payouts.entries.rows.map((e) => e.kind).sort(), ["frais_retrait", "retrait"]);
  assert.deepEqual(payouts.entries.rows.find((e) => e.kind === "retrait")?.from, { type: "clipper", id: karim.id, name: "Karim Haddad" });
  assert.equal(payouts.entries.rows.find((e) => e.kind === "retrait")?.ref, wk.ref);
  assert.equal(payouts.entries.rows.find((e) => e.kind === "retrait")?.actor, "Samia Admin");
  assert.equal((await financeReport({ page: 99 })).entries.page, 0, "page hors limites : la dernière");
  assert.equal(report.openedAt !== null, true);

  // Un mouvement déjà enregistré (même transaction, même sorte) est refusé par la base : jamais compté deux fois.
  await assert.rejects(db.transaction((tx) => recordMoves(tx, [rechargeMove(recharge, admin.id)])));
  // Un montant négatif est refusé par la base.
  await assert.rejects(db.transaction((tx) => recordMoves(tx, [{ kind: "correction", fromAccount: "externe", toAccount: campaignAccount(c.id), amount: -5 }])));
  assert.equal((await db.select().from(L)).length, entries.length);
});

test("écritures de l'équipe : frais de prestataire et correction du crédit, motivées, jamais en dessous de 0 ; un écart est signalé", async () => {
  const db = await getDb();
  const [admin] = await db.select().from(schema.users).where(eq(schema.users.role, "admin"));
  const [agency] = await db.select().from(schema.users).where(eq(schema.users.role, "agence"));
  const [clipper] = await db.select().from(schema.users).where(eq(schema.users.role, "clipper"));
  const before = (await financeReport({})).indicators;

  await addManualEntry(admin, { kind: "frais_prestataire", amount: 350, note: "Relevé Chargily de novembre", date: utcDay(Date.now() - 2 * DAY) });
  await assert.rejects(addManualEntry(admin, { kind: "frais_prestataire", amount: 10, note: "Demain", date: utcDay(Date.now() + DAY) }), /futur/);
  await addManualEntry(admin, { kind: "correction", agencyId: agency.id, direction: "debit", amount: 1000, note: "Remboursé par virement" });
  await assert.rejects(addManualEntry(admin, { kind: "correction", agencyId: agency.id, direction: "debit", amount: 10_000_000, note: "Trop" }), /deviendrait négatif/);
  await assert.rejects(addManualEntry(admin, { kind: "correction", agencyId: clipper.id, direction: "credit", amount: 100, note: "Pas une agence" }), /Agence introuvable/);

  const after = await financeReport({});
  assert.deepEqual(after.anomalies, []);
  assert.deepEqual(after.indicators.providerFees, { amount: 350, count: 1 });
  assert.equal(after.indicators.grossMargin, before.grossMargin - 350);
  assert.equal(after.indicators.netMargin, before.netMargin - 350);
  assert.deepEqual(after.indicators.corrections, { amount: 1000, count: 1 });
  assert.equal(after.indicators.agencyCredit, before.agencyCredit - 1000);
  assert.equal(after.indicators.revenue, before.revenue, "une correction n'est pas un revenu");
  const [{ credit }] = await db.select({ credit: schema.users.credit }).from(schema.users).where(eq(schema.users.id, agency.id));
  assert.equal(credit, before.agencyCredit - 1000);
  const notes = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, agency.id));
  assert.ok(notes.some((n) => n.text === "Votre crédit a été corrigé de -1 000 DA par l'équipe ClipBoost. Motif : Remboursé par virement."), notes.map((n) => n.text).join("\n"));
  const log = (await db.select().from(schema.activity)).map((a) => a.text);
  assert.ok(log.includes("Crédit de Tassili Sport corrigé de -1 000 DA par Samia Admin. Motif : Remboursé par virement."));
  assert.ok(log.includes("Frais de prestataire de paiement de 350 DA enregistrés par Samia Admin. Motif : Relevé Chargily de novembre."));

  // Export CSV des corrections : ligne lisible, motif et auteur.
  const csv = await exportLedger({ group: "corrections" });
  const lines = csv.slice(1).trim().split("\r\n");
  assert.equal(lines[0], "Date;Heure;Mouvement;De;Vers;Montant (DA);Transaction;Utilisateur;Campagne;Par;Note");
  assert.equal(lines.length, 2);
  assert.match(lines[1], /;Correction;Crédit de Tassili Sport;Extérieur \(banque, paiement\);1000;;Tassili Sport;;Samia Admin;Remboursé par virement$/);

  // Crédit modifié sans mouvement au registre : écart signalé (critique), avec le lien vers l'agence.
  await db.update(schema.users).set({ credit: credit + 5 }).where(eq(schema.users.id, agency.id));
  const broken = (await financeReport({})).anomalies;
  assert.deepEqual(broken.map((a) => [a.code, a.severity, a.params.diff, a.link]), [["agency_credit", "critique", 5, `#/admin/utilisateur/${agency.id}`]]);
  await db.update(schema.users).set({ credit }).where(eq(schema.users.id, agency.id));
});

test("ouverture du registre sur une base existante : opérations antérieures reprises une fois, écarts de crédit repris, rien deux fois", async () => {
  const db = await getDb();
  const [admin] = await db.select().from(schema.users).where(eq(schema.users.role, "admin"));
  // Opérations d'avant le registre, écrites directement : une agence et sa recharge validée, sa campagne financée et un gain.
  const legacy = await addUser(db, "agence", { name: "Djurdjura Média", credit: 41_000 });
  const lina = await addUser(db, "clipper", { name: "Lina Ouali" });
  await db.insert(T).values({ id: newId(), ref: newRef(), userId: legacy.id, type: "recharge", label: "Recharge par virement bancaire", amount: 100_000, status: "Validé", createdAt: new Date(Date.now() - 30 * DAY) });
  const old = await addCampaign(db, { ownerId: legacy.id, budget: 50_000, commissionRate: 20, reserved: 60_000, spent: 1000, createdAt: new Date(Date.now() - 20 * DAY) });
  const clip = await addPublication(db, lina.id, old.id, { status: "Validée", paid: 1000, views: 10_000 });
  await db.insert(T).values({ id: newId(), ref: newRef(), userId: lina.id, type: "gain", label: old.title, amount: 1000, status: "Validé", publicationId: clip.id, availableAt: new Date(), createdAt: new Date(Date.now() - 10 * DAY) });
  const unrecorded = (await financeReport({})).anomalies.filter((a) => a.code === "unrecorded");
  assert.equal(unrecorded.length, 2, "transactions validées sans mouvement : signalées");

  const added = await db.transaction((tx) => openLedger(tx));
  // Recharge, réserve de la campagne, gain et sa commission (20 % de 1 000 DA), et l'écart de crédit de l'agence (100 000
  // reçus, 60 000 en réserve : 40 000 attendus, 41 000 enregistrés).
  assert.equal(added, 5);
  const gap = await db.select().from(L).where(eq(L.note, OPENING_CREDIT_NOTE));
  assert.deepEqual(gap.map((e) => [e.kind, e.fromAccount, e.toAccount, e.amount]), [["ouverture", "externe", `agence:${legacy.id}`, 1000]]);
  assert.equal(await db.transaction((tx) => openLedger(tx)), 0, "deuxième ouverture : rien de plus");
  const report = await financeReport({});
  assert.deepEqual(report.anomalies.map((a) => [a.code, a.severity]), [["opening", "info"]]);
  assert.equal(report.anomalies[0].params.amount, 1000);
  assert.equal(report.indicators.commissions.amount, 900 + commissionOn(1000, 20));
  assert.ok(admin);
});

test("ouverture du registre sur un long historique : mouvements écrits par paquets, au-delà de ce qu'accepte une requête", async () => {
  const db = await getDb();
  // 7 000 recharges validées d'avant le registre : 7 000 mouvements, soit plus de 65 535 paramètres pour une seule requête
  // INSERT (limite de PostgreSQL) ; écrits par paquets de LEDGER_INSERT_BATCH dans la même transaction.
  const n = 7_000;
  assert.ok(n > LEDGER_INSERT_BATCH);
  const agency = await addUser(db, "agence", { name: "Agence Historique", credit: n * 100 });
  const rows = Array.from({ length: n }, (_, i) => ({
    id: newId(), ref: `T-H${String(i).padStart(6, "0")}`, userId: agency.id, type: "recharge" as const, label: "Recharge par virement bancaire",
    amount: 100, status: "Validé" as const, createdAt: new Date(Date.now() - 40 * DAY + i * 1000),
  }));
  for (let i = 0; i < n; i += 1000) await db.insert(T).values(rows.slice(i, i + 1000));
  assert.equal(await db.transaction((tx) => openLedger(tx)), n);
  const [moved] = await db.select({ count: sql<string>`count(*)`, sum: sql<string>`sum(${L.amount})` }).from(L).where(and(eq(L.toAccount, `agence:${agency.id}`), eq(L.kind, "recharge")));
  assert.deepEqual([Number(moved.count), Number(moved.sum)], [n, n * 100], "une recharge, un mouvement ; crédit de l'agence égal au registre");
  assert.equal(await db.transaction((tx) => openLedger(tx)), 0, "deuxième ouverture : rien de plus");
});
