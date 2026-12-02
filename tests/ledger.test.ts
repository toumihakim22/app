// Règles pures du registre des mouvements d'argent (lib/server/ledger.ts) : mouvements de chaque opération, soldes,
// commission gagnée au fil du budget consommé, ouverture du registre sur des données existantes, indicateurs du tableau
// de bord (aucun double comptage, budgets réservés jamais comptés en revenus), contrôle de cohérence et export CSV.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BRAND_NAME } from "../lib/brand";
import {
  accountRef, bonusMove, campaignReserveLeft, entryView, financeIndicators, financeRange, fundingMove, gainMoves, groupKinds, ledgerBalances, ledgerCsv,
  ledgerOpening, manualDate, manualMove, NO_FLOW, rechargeMove, reconcile, refundMove, withdrawalMoves, OPENING_CREDIT_NOTE, OPENING_GAIN_NOTE,
  type Holdings, type LedgerMove, type ReconcileData,
} from "../lib/server/ledger";
import { commissionOn, endRefund, fundingCost, topUpCost } from "../lib/server/rules";

const names = { users: new Map([["ag", "Tassili Sport"], ["cl", "Yacine"]]), campaigns: new Map([["c1", "Derby"]]) };

test("mouvements : un montant positif d'un compte à un autre, soldes = entrées moins sorties", () => {
  assert.deepEqual(rechargeMove({ id: "t1", userId: "ag", amount: 5000 }, "adm"), { kind: "recharge", fromAccount: "externe", toAccount: "agence:ag", amount: 5000, userId: "ag", transactionId: "t1", actorId: "adm" });
  assert.deepEqual(fundingMove("financement", { id: "c1", ownerId: "ag" }, 1150, "adm").toAccount, "campagne:c1");
  assert.deepEqual(refundMove({ id: "c1", ownerId: "ag" }, 300, null).fromAccount, "campagne:c1");
  assert.deepEqual(bonusMove("prime", { id: "t2", userId: "cl", amount: 1000 }), { kind: "prime", fromAccount: "clipboost", toAccount: "clipper:cl", amount: 1000, userId: "cl", transactionId: "t2" });
  // Retrait validé de 2 000 DA dont 100 DA de frais : 1 900 DA versés, 100 DA à la plateforme ; sans frais, un seul mouvement.
  const w = withdrawalMoves({ id: "w", userId: "cl", amount: -2000, fee: 100 }, "adm");
  assert.deepEqual(w.map((m) => [m.kind, m.fromAccount, m.toAccount, m.amount]), [["retrait", "clipper:cl", "externe", 1900], ["frais_retrait", "clipper:cl", "clipboost", 100]]);
  assert.deepEqual(withdrawalMoves({ id: "w", userId: "cl", amount: -2000, fee: 0 }, null).map((m) => m.kind), ["retrait"]);
  const b = ledgerBalances([rechargeMove({ id: "t1", userId: "ag", amount: 5000 }, null), fundingMove("financement", { id: "c1", ownerId: "ag" }, 1150, null)]);
  assert.deepEqual([...b], [["externe", -5000], ["agence:ag", 3850], ["campagne:c1", 1150]]);
  // L'argent ne se crée ni ne se perd : la somme de tous les soldes est nulle.
  assert.equal([...b.values()].reduce((s, v) => s + v, 0), 0);
});

test("commission gagnée au fil du budget consommé : jamais plus ni moins que commissionOn du budget consommé", () => {
  const c = { id: "c1", ownerId: "ag", team: false, commissionRate: 15 };
  let spent = 0, commission = 0;
  // 3 DA à 15 % : 0,45 DA arrondi à 0 ; cumulés, les petits gains rattrapent l'arrondi.
  for (const amount of [3333, 3, 3, 3, 2000, 667, 1]) {
    const moves = gainMoves({ transactionId: `g${spent}`, clipperId: "cl", amount }, { ...c, spent });
    assert.equal(moves[0].kind, "gain");
    assert.equal(moves[0].amount, amount);
    commission += moves.find((m) => m.kind === "commission")?.amount ?? 0;
    spent += amount;
    assert.equal(commission, commissionOn(spent, 15));
  }
  // Campagne de l'équipe : la plateforme paie elle-même, aucune commission.
  assert.deepEqual(gainMoves({ transactionId: "g", clipperId: "cl", amount: 500 }, { ...c, team: true, spent: 0 }).map((m) => [m.kind, m.fromAccount]), [["gain_interne", "clipboost"]]);
  assert.deepEqual(gainMoves({ transactionId: "g", clipperId: "cl", amount: 500 }, { ...c, ownerId: null, spent: 0 }).map((m) => m.kind), ["gain_interne"]);
});

test("réserve d'une campagne : financement, ajouts, gains, commission et remboursement de fin laissent le compte à 0", () => {
  for (const [budget, rate, added, gains] of [[100_000, 15, [10_000, 3, 3], [3333, 2000, 667]], [60_000, 20, [], [60_000]], [50_000, 0, [7], []]] as const) {
    let b: number = budget, reserved = fundingCost(budget, rate), spent = 0;
    const moves: LedgerMove[] = [fundingMove("financement", { id: "c1", ownerId: "ag" }, reserved, null)];
    for (const a of added) {
      const cost = topUpCost(b, a, rate);
      moves.push(fundingMove("complement", { id: "c1", ownerId: "ag" }, cost, null));
      reserved += cost;
      b += a;
    }
    for (const g of gains) {
      moves.push(...gainMoves({ transactionId: `g${spent}`, clipperId: "cl", amount: g }, { id: "c1", ownerId: "ag", team: false, commissionRate: rate, spent }));
      spent += g;
    }
    const ledger = () => ledgerBalances(moves).get("campagne:c1") ?? 0;
    assert.equal(ledger(), campaignReserveLeft({ reserved, spent, commissionRate: rate }));
    const refund = endRefund({ budget: b, spent, reserved, commissionRate: rate });
    moves.push(refundMove({ id: "c1", ownerId: "ag" }, refund, null));
    assert.equal(ledger(), 0, `budget ${budget} : rien ne reste dans la campagne terminée`);
    assert.equal(campaignReserveLeft({ reserved: reserved - refund, spent, commissionRate: rate }), 0);
  }
});

test("écritures de l'équipe : correction du crédit d'une agence, frais de prestataire datés, jamais dans le futur", () => {
  const now = Date.parse("2026-12-01T09:00:00Z");
  assert.deepEqual(manualMove({ kind: "correction", agencyId: "ag", direction: "credit", amount: 500, note: "Virement reçu" }, "adm", now),
    { kind: "correction", fromAccount: "externe", toAccount: "agence:ag", amount: 500, userId: "ag", actorId: "adm", note: "Virement reçu", occurredAt: now });
  assert.deepEqual(manualMove({ kind: "correction", agencyId: "ag", direction: "debit", amount: 500, note: "Rendu" }, "adm", now).toAccount, "externe");
  assert.deepEqual(manualMove({ kind: "frais_prestataire", amount: 90, note: "Chargily" }, "adm", now).fromAccount, "clipboost");
  assert.equal(manualDate(undefined, now), now);
  assert.equal(manualDate("2026-11-20", now), Date.parse("2026-11-20T12:00:00Z"));
  assert.equal(manualDate("2026-12-01", now), now, "aujourd'hui avant midi UTC : maintenant, pas plus tard");
});

test("ouverture : recharges, réserves, gains et commissions, primes, parrainage, retraits et écarts de crédit repris une fois", () => {
  const day = (n: number) => Date.parse("2026-11-01T00:00:00Z") + n * 86_400_000;
  const data = {
    users: [{ id: "ag", role: "agence", credit: 80_000 }, { id: "cl", role: "clipper", credit: 0 }, { id: "adm", role: "admin", credit: 0 }],
    campaigns: [
      { id: "c1", ownerId: "ag", reserved: 23_000, commissionRate: 15, startedAt: day(2), createdAt: day(1) },
      { id: "team", ownerId: "adm", reserved: 0, commissionRate: 0, startedAt: day(2), createdAt: day(1) },
      { id: "wait", ownerId: "ag", reserved: 0, commissionRate: 15, startedAt: null, createdAt: day(3) },
    ],
    transactions: [
      { id: "r1", userId: "ag", type: "recharge", status: "Validé", amount: 100_000, fee: 0, publicationId: null, createdAt: day(1) },
      { id: "r2", userId: "ag", type: "recharge", status: "En cours", amount: 50_000, fee: 0, publicationId: null, createdAt: day(5) },
      { id: "g2", userId: "cl", type: "gain", status: "Validé", amount: 2000, fee: 0, publicationId: "p1", createdAt: day(4) },
      { id: "g1", userId: "cl", type: "gain", status: "Validé", amount: 3333, fee: 0, publicationId: "p1", createdAt: day(3) },
      { id: "gt", userId: "cl", type: "gain", status: "Validé", amount: 700, fee: 0, publicationId: "pt", createdAt: day(3) },
      { id: "pr", userId: "cl", type: "gain", status: "Validé", amount: 1000, fee: 0, publicationId: null, createdAt: day(6) },
      { id: "rf", userId: "cl", type: "gain", status: "Validé", amount: 500, fee: 0, publicationId: null, createdAt: day(6) },
      { id: "x", userId: "cl", type: "gain", status: "Validé", amount: 40, fee: 0, publicationId: null, createdAt: day(6) },
      { id: "w1", userId: "cl", type: "retrait", status: "Validé", amount: -2000, fee: 100, publicationId: null, createdAt: day(7) },
      { id: "w2", userId: "cl", type: "retrait", status: "Refusé", amount: -3000, fee: 0, publicationId: null, createdAt: day(7) },
    ],
    clipCampaign: new Map([["p1", "c1"], ["pt", "team"]]),
    prizes: new Set(["pr"]),
    referrals: new Set(["rf"]),
    existing: [],
  };
  const moves = ledgerOpening(data, day(10));
  const kinds = moves.map((m) => `${m.kind}:${m.amount}`);
  assert.deepEqual(kinds, [
    "recharge:100000", "financement:23000",
    // Gains dans l'ordre de leurs dates : commission de 500 DA (15 % de 3 333), puis 300 DA (15 % de 5 333 = 800, moins 500).
    "gain:3333", "commission:500", "gain_interne:700", "gain:2000", "commission:300", "prime:1000", "parrainage:500", "ouverture:40",
    "retrait:1900", "frais_retrait:100",
    // Crédit enregistré 80 000 DA, mouvements connus : 100 000 − 23 000 = 77 000 DA ; écart de 3 000 DA repris.
    "ouverture:3000",
  ]);
  assert.equal(moves.find((m) => m.kind === "ouverture" && m.amount === 40)?.note, OPENING_GAIN_NOTE);
  assert.equal(moves.at(-1)?.note, OPENING_CREDIT_NOTE);
  assert.equal(moves.at(-1)?.occurredAt, day(10));
  assert.equal(moves[0].occurredAt, day(1), "à la date de l'opération");
  // Soldes reconstitués : le crédit de l'agence, la réserve restante de la campagne et les gains du clipper.
  const b = ledgerBalances(moves);
  assert.equal(b.get("agence:ag"), 80_000);
  assert.equal(b.get("campagne:c1"), campaignReserveLeft({ reserved: 23_000, spent: 5333, commissionRate: 15 }));
  assert.equal(b.get("clipper:cl"), 3333 + 2000 + 700 + 1000 + 500 + 40 - 2000);
  // Deuxième passage avec ces mouvements déjà enregistrés : rien de plus.
  assert.deepEqual(ledgerOpening({ ...data, existing: moves.map((m) => ({ ...m, transactionId: m.transactionId ?? null, campaignId: m.campaignId ?? null })) }, day(11)), []);
});

const holdings: Holdings = { agencyCredit: 50_000, campaignAvailable: 20_000, clipperPending: 1000, clipperAvailable: 4000, withdrawalsPending: { amount: 2000, count: 1 }, rechargesPending: { amount: 9000, count: 2 } };
const facts = { withdrawalsRefused: { amount: 3000, count: 1 }, onlineRecharges: { amount: 10_000, count: 1 }, featured: 2 };

test("indicateurs : revenus, coûts et marges sans double comptage ; budgets réservés et fonds des clients jamais comptés en revenus", () => {
  const flows = {
    recharge: { amount: 30_000, count: 2 }, financement: { amount: 23_000, count: 1 }, complement: { amount: 1150, count: 1 }, remboursement: { amount: 4000, count: 1 },
    gain: { amount: 6000, count: 3 }, commission: { amount: 900, count: 3 }, gain_interne: { amount: 700, count: 1 }, prime: { amount: 1000, count: 1 }, parrainage: { amount: 500, count: 1 },
    retrait: { amount: 1900, count: 1 }, frais_retrait: { amount: 100, count: 1 }, frais_prestataire: { amount: 250, count: 2 }, correction: { amount: 400, count: 1 },
  };
  const i = financeIndicators(flows, holdings, facts);
  assert.deepEqual(i.budgetReserved, { amount: 24_150, count: 2 });
  assert.deepEqual(i.clipperPaid, { amount: 2000, count: 1 });
  assert.equal(i.revenue, 900 + 100, "commissions et frais de retrait seulement");
  assert.equal(i.grossMargin, 1000 - 250);
  assert.equal(i.platformCosts, 700 + 1000 + 500);
  assert.equal(i.netMargin, 750 - 2200);
  assert.equal(i.clientFunds, 50_000 + 20_000 + 1000 + 4000 + 2000, "recharges annoncées non comprises");
  assert.equal(i.subscriptions, null);
  assert.equal(i.featured, null);
  assert.equal(i.featuredCampaigns, 2);
  // Période sans mouvement : tout à zéro, l'argent détenu ne change pas.
  const none = financeIndicators({}, holdings, { ...facts, withdrawalsRefused: NO_FLOW, onlineRecharges: NO_FLOW });
  assert.deepEqual([none.recharges, none.revenue, none.netMargin, none.agencyCredit], [NO_FLOW, 0, 0, 50_000]);
});

test("cohérence : données concordantes sans anomalie ; chaque écart signalé, les plus graves d'abord", () => {
  const clean: ReconcileData = {
    agencies: [{ id: "ag", name: "Tassili Sport", credit: 1000, ledger: 1000 }],
    campaigns: [{ id: "c1", title: "Derby", status: "Active", team: false, reserved: 11_500, spent: 1000, commissionRate: 15, gains: 1000, ledger: 10_350 }],
    clippers: [{ id: "cl", name: "Yacine", earned: 3000, withdrawn: 1000, pending: 500, ledger: 2000 }],
    unrecorded: [], stale: { recharges: NO_FLOW, withdrawals: NO_FLOW },
    statistics: { commissions: 150, prizes: 0, referrals: 0, internal: 0 }, totals: { commissions: 150, prizes: 0, referrals: 0, internal: 0 }, opening: NO_FLOW,
  };
  assert.deepEqual(reconcile(clean), []);
  const broken = reconcile({
    ...clean,
    agencies: [{ id: "ag", name: "Tassili Sport", credit: 1200, ledger: 1000 }],
    campaigns: [{ ...clean.campaigns[0], ledger: 10_000 }, { id: "c2", title: "Fini", status: "Terminée", team: false, reserved: 2000, spent: 1000, commissionRate: 0, gains: 900, ledger: 1000 }],
    clippers: [{ id: "cl", name: "Yacine", earned: 3000, withdrawn: 1000, pending: 2500, ledger: 2000 }],
    unrecorded: [{ id: "t9", ref: "T-9", type: "gain", amount: 50, userId: "cl" }],
    stale: { recharges: { amount: 5000, count: 1 }, withdrawals: NO_FLOW },
    statistics: { ...clean.statistics, commissions: 200 },
    opening: { amount: 300, count: 1 },
  });
  assert.deepEqual(broken.map((a) => [a.code, a.severity]), [
    ["agency_credit", "critique"], ["campaign_reserve", "critique"], ["campaign_spent", "critique"], ["clipper_overdrawn", "critique"], ["unrecorded", "critique"],
    ["campaign_closed_balance", "attention"], ["statistics", "attention"], ["stale_recharges", "attention"], ["opening", "info"],
  ]);
  assert.deepEqual(broken[0].params, { name: "Tassili Sport", recorded: 1200, ledger: 1000, diff: 200 });
  assert.equal(broken[0].link, "#/admin/utilisateur/ag");
  assert.equal(broken.find((a) => a.code === "unrecorded")?.link, "#/admin/utilisateur/cl");
});

test("détail et export : comptes nommés, filtres, CSV pour Excel sans formule exécutable", () => {
  assert.deepEqual(accountRef("agence:ag", names), { type: "agence", id: "ag", name: "Tassili Sport" });
  assert.deepEqual(accountRef("campagne:zz", names), { type: "campagne", id: "zz", name: null });
  assert.deepEqual(accountRef("clipboost", names), { type: "clipboost", id: null, name: BRAND_NAME });
  const view = entryView({ id: "e", occurredAt: 1, kind: "gain", amount: 5, fromAccount: "campagne:c1", toAccount: "clipper:cl", transactionId: "t", userId: "cl", campaignId: "c1", actorId: null, note: null }, "T-1", names);
  assert.deepEqual([view.from.name, view.to.name, view.user, view.campaign, view.ref], ["Derby", "Yacine", { id: "cl", name: "Yacine" }, { id: "c1", title: "Derby" }, "T-1"]);
  assert.deepEqual(groupKinds("retraits"), ["retrait", "frais_retrait"]);
  assert.equal(groupKinds(undefined), null);
  assert.deepEqual(financeRange({ from: "2026-11-01", to: "2026-11-30" }), { from: Date.parse("2026-11-01T00:00:00Z"), to: Date.parse("2026-12-01T00:00:00Z") });
  const csv = ledgerCsv([{ occurredAt: Date.parse("2026-11-05T08:07:00Z"), kind: "correction", from: "Extérieur (banque, paiement)", to: "Crédit de Tassili", amount: 500, ref: null, user: "Tassili", campaign: null, actor: "Samia", note: "=HYPERLINK(\"x\"); rendu" }]);
  assert.ok(csv.startsWith("\ufeffDate;Heure;Mouvement;"));
  assert.ok(csv.endsWith("\r\n"));
  assert.equal(csv.slice(1).split("\r\n")[1], `05/11/2026;08:07;Correction;Extérieur (banque, paiement);Crédit de Tassili;500;;Tassili;;Samia;"'=HYPERLINK(""x""); rendu"`);
});
