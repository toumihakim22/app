// Tableau de bord financier de l'équipe (#/admin/finances, GET /api/admin/finance) : indicateurs d'une période d'après le
// registre des mouvements d'argent (règles et définitions : lib/server/ledger.ts), argent détenu aujourd'hui, contrôle de
// cohérence entre le registre, les soldes enregistrés et les statistiques de la vue d'ensemble, détail des mouvements
// (filtres, pages, export CSV) et écritures de l'équipe (correction du crédit d'une agence, frais d'un prestataire de
// paiement). Lecture seule, sauf addManualEntry. Copie hors ligne : web/offline/finance.ts.
import { and, asc, desc, eq, gte, inArray, isNull, lt, notExists, sql, type SQL } from "drizzle-orm";
import { getDb, schema } from "../db";
import type { User } from "../auth";
import { audit, logActivity, notify } from "../events";
import { badRequest, notFound } from "../http";
import {
  accountLabel, agencyAccount, campaignAccount, campaignReserveLeft, clipperAccount, correctionNegativeText, correctionNotice, correctionText, entryView,
  FINANCE_PAGE_SIZE, financeIndicators, financeRange, FUTURE_DATE_TEXT, groupKinds, ledgerCsv, manualDate, manualMove, providerFeeText, reconcile, STALE_DAYS,
  type AccountNames, type FinanceFilters, type Flow, type KindFlows, type LedgerKind, type ManualEntry,
} from "../ledger";
import { isTeamCampaign, utcDay } from "../rules";
import { balancesOf } from "./money";
import { accountingState } from "./state";
import { LEDGER_JOB, recordMoves } from "./ledger";

const L = schema.ledgerEntries, T = schema.transactions, U = schema.users, C = schema.campaigns, P = schema.publications;
const sums = { amount: sql<string>`coalesce(sum(${L.amount}), 0)`, count: sql<string>`count(*)` };
const flowOf = (r: { amount: string | number | null; count: string | number | null } | undefined): Flow => ({ amount: Number(r?.amount ?? 0), count: Number(r?.count ?? 0) });
const byKind = (rows: { kind: LedgerKind; amount: string; count: string }[]): KindFlows => Object.fromEntries(rows.map((r) => [r.kind, flowOf(r)]));

/** Période des filtres sur une colonne de date (jours UTC inclus, comme l'export des transactions). */
function inPeriod(column: typeof L.occurredAt | typeof T.createdAt, filters: FinanceFilters): SQL | undefined {
  const { from, to } = financeRange(filters);
  return and(from !== null ? gte(column, new Date(from)) : undefined, to !== null ? lt(column, new Date(to)) : undefined);
}
/** Mouvements de la période et du groupe choisis (détail des opérations, export). */
const entriesWhere = (filters: FinanceFilters) => {
  const kinds = groupKinds(filters.group);
  return and(inPeriod(L.occurredAt, filters), kinds ? inArray(L.kind, [...kinds]) : undefined);
};

async function accountNames(db: Awaited<ReturnType<typeof getDb>>): Promise<AccountNames> {
  const users = await db.select({ id: U.id, name: U.name }).from(U);
  const campaigns = await db.select({ id: C.id, title: C.title }).from(C);
  return { users: new Map(users.map((u) => [u.id, u.name])), campaigns: new Map(campaigns.map((c) => [c.id, c.title])) };
}

/**
 * Tableau de bord financier pour la période et le groupe choisis (page : détail des opérations, 50 par page).
 * - indicators : financeIndicators (mouvements de la période sommés une fois par sorte, argent détenu aujourd'hui) ;
 * - anomalies : reconcile (registre comparé au crédit des agences, aux réserves des campagnes, aux gains des clippers, aux
 *   transactions validées et aux statistiques de la vue d'ensemble ; demandes en attente depuis plus de STALE_DAYS jours) ;
 * - entries : mouvements du plus récent au plus ancien, comptes nommés ; openedAt : ouverture du registre.
 */
export async function financeReport(filters: FinanceFilters & { page?: number }) {
  const db = await getDb();
  const now = Date.now(), staleBefore = new Date(now - STALE_DAYS * 86_400_000);

  // Mouvements par sorte : dans la période (indicateurs), et depuis l'ouverture (statistiques, reprise).
  const flows = byKind(await db.select({ kind: L.kind, ...sums }).from(L).where(inPeriod(L.occurredAt, filters)).groupBy(L.kind));
  const totals = byKind(await db.select({ kind: L.kind, ...sums }).from(L).groupBy(L.kind));
  // Solde de chaque compte du registre : ce qui y est entré moins ce qui en est sorti.
  const ledger = new Map<string, number>();
  for (const r of await db.select({ account: L.toAccount, amount: sums.amount }).from(L).groupBy(L.toAccount)) ledger.set(r.account, (ledger.get(r.account) ?? 0) + Number(r.amount));
  for (const r of await db.select({ account: L.fromAccount, amount: sums.amount }).from(L).groupBy(L.fromAccount)) ledger.set(r.account, (ledger.get(r.account) ?? 0) - Number(r.amount));
  const ledgerOf = (account: string) => ledger.get(account) ?? 0;

  const users = await db.select({ id: U.id, name: U.name, role: U.role, credit: U.credit }).from(U);
  const campaigns = await db.select({ id: C.id, title: C.title, status: C.status, ownerId: C.ownerId, reserved: C.reserved, spent: C.spent, commissionRate: C.commissionRate, top: C.top }).from(C);
  const roleOf = new Map(users.map((u) => [u.id, u.role]));
  const team = (c: { ownerId: string | null }) => isTeamCampaign(c.ownerId, c.ownerId ? roleOf.get(c.ownerId) : null);

  // Gains versés sur les clips de chaque campagne (transactions validées).
  const gainsOf = new Map((await db.select({ campaignId: P.campaignId, amount: sql<string>`coalesce(sum(${T.amount}), 0)` }).from(T)
    .innerJoin(P, eq(P.id, T.publicationId)).where(and(eq(T.type, "gain"), eq(T.status, "Validé"))).groupBy(P.campaignId)).map((r) => [r.campaignId, Number(r.amount)]));
  // Clippers : soldes de leur espace (balancesOf : retirable, en rétention, gagné) et retraits validés ou en cours, frais compris.
  const clippers = users.filter((u) => u.role === "clipper");
  const wallets = await balancesOf(db, clippers.map((u) => u.id));
  const withdrawals = new Map((await db.select({
    userId: T.userId,
    withdrawn: sql<string>`coalesce(sum(case when ${T.status} = 'Validé' then -${T.amount} else 0 end), 0)`,
    pending: sql<string>`coalesce(sum(case when ${T.status} = 'En cours' then -${T.amount} else 0 end), 0)`,
  }).from(T).where(eq(T.type, "retrait")).groupBy(T.userId)).map((r) => [r.userId, { withdrawn: Number(r.withdrawn), pending: Number(r.pending) }]));

  const pendingOf = async (type: "retrait" | "recharge", before?: Date) => flowOf((await db.select({ amount: sql<string>`coalesce(sum(abs(${T.amount})), 0)`, count: sql<string>`count(*)` }).from(T)
    .where(and(eq(T.type, type), eq(T.status, "En cours"), type === "recharge" ? isNull(T.provider) : undefined, before ? lt(T.createdAt, before) : undefined)))[0]);
  const agencies = users.filter((u) => u.role === "agence");
  const agencyCampaigns = campaigns.filter((c) => !team(c));
  const holdings = {
    agencyCredit: agencies.reduce((s, u) => s + u.credit, 0),
    campaignAvailable: agencyCampaigns.reduce((s, c) => s + campaignReserveLeft(c), 0),
    clipperPending: clippers.reduce((s, u) => s + (wallets.get(u.id)?.pending ?? 0), 0),
    clipperAvailable: clippers.reduce((s, u) => s + (wallets.get(u.id)?.available ?? 0), 0),
    withdrawalsPending: await pendingOf("retrait"),
    rechargesPending: await pendingOf("recharge"),
  };
  // Faits de la période : retraits refusés (demandés dans la période), recharges payées en ligne (Chargily), campagnes
  // mises en avant aujourd'hui (gratuitement : aucun revenu).
  const [refused] = await db.select({ amount: sql<string>`coalesce(sum(-${T.amount}), 0)`, count: sql<string>`count(*)` }).from(T)
    .where(and(eq(T.type, "retrait"), eq(T.status, "Refusé"), inPeriod(T.createdAt, filters)));
  const [online] = await db.select(sums).from(L).innerJoin(T, eq(T.id, L.transactionId))
    .where(and(eq(L.kind, "recharge"), eq(T.provider, "chargily"), inPeriod(L.occurredAt, filters)));
  const facts = { withdrawalsRefused: flowOf(refused), onlineRecharges: flowOf(online), featured: campaigns.filter((c) => c.top).length };

  // Contrôle de cohérence.
  const statistics = await accountingState(db, campaigns, users);
  const unrecorded = await db.select({ id: T.id, ref: T.ref, type: T.type, amount: T.amount, userId: T.userId }).from(T)
    .where(and(eq(T.status, "Validé"), notExists(db.select({ id: L.id }).from(L).where(eq(L.transactionId, T.id))))).orderBy(asc(T.createdAt)).limit(50);
  const anomalies = reconcile({
    agencies: agencies.map((u) => ({ id: u.id, name: u.name, credit: u.credit, ledger: ledgerOf(agencyAccount(u.id)) })),
    campaigns: campaigns.map((c) => ({ ...c, team: team(c), gains: gainsOf.get(c.id) ?? 0, ledger: ledgerOf(campaignAccount(c.id)) })),
    clippers: clippers.map((u) => {
      const w = withdrawals.get(u.id) ?? { withdrawn: 0, pending: 0 };
      return { id: u.id, name: u.name, earned: wallets.get(u.id)?.earned ?? 0, withdrawn: w.withdrawn, pending: w.pending, ledger: ledgerOf(clipperAccount(u.id)) };
    }),
    unrecorded,
    stale: { recharges: await pendingOf("recharge", staleBefore), withdrawals: await pendingOf("retrait", staleBefore) },
    statistics: { commissions: statistics.commissions, prizes: statistics.prizes.amount, referrals: statistics.referrals.amount, internal: statistics.internal.amount },
    totals: { commissions: totals.commission?.amount ?? 0, prizes: totals.prime?.amount ?? 0, referrals: totals.parrainage?.amount ?? 0, internal: totals.gain_interne?.amount ?? 0 },
    opening: totals.ouverture ?? { amount: 0, count: 0 },
  });

  // Détail des opérations : la page demandée, du plus récent au plus ancien.
  const where = entriesWhere(filters);
  const [{ count }] = await db.select({ count: sql<string>`count(*)` }).from(L).where(where);
  const total = Number(count), pages = Math.max(1, Math.ceil(total / FINANCE_PAGE_SIZE)), page = Math.min(Math.max(0, filters.page ?? 0), pages - 1);
  const rows = await db.select({ e: L, ref: T.ref }).from(L).leftJoin(T, eq(T.id, L.transactionId)).where(where)
    .orderBy(desc(L.occurredAt), desc(L.createdAt), desc(L.id)).limit(FINANCE_PAGE_SIZE).offset(page * FINANCE_PAGE_SIZE);
  const names: AccountNames = { users: new Map(users.map((u) => [u.id, u.name])), campaigns: new Map(campaigns.map((c) => [c.id, c.title])) };
  const [opened] = await db.select({ at: schema.jobRuns.lastRunAt }).from(schema.jobRuns).where(eq(schema.jobRuns.name, LEDGER_JOB));

  return {
    period: financeRange(filters),
    indicators: financeIndicators(flows, holdings, facts),
    anomalies,
    entries: { rows: rows.map(({ e, ref }) => entryView({ ...e, occurredAt: e.occurredAt.getTime() }, ref, names)), total, page, pageSize: FINANCE_PAGE_SIZE },
    openedAt: opened?.at.getTime() ?? null,
    checkedAt: now,
  };
}

/** Export CSV des mouvements de la période et du groupe choisis, du plus ancien au plus récent (ledgerCsv). */
export async function exportLedger(filters: FinanceFilters) {
  const db = await getDb();
  const names = await accountNames(db);
  const rows = await db.select({ e: L, ref: T.ref }).from(L).leftJoin(T, eq(T.id, L.transactionId)).where(entriesWhere(filters)).orderBy(asc(L.occurredAt), asc(L.createdAt), asc(L.id));
  return ledgerCsv(rows.map(({ e, ref }) => ({
    occurredAt: e.occurredAt.getTime(), kind: e.kind, from: accountLabel(e.fromAccount, names), to: accountLabel(e.toAccount, names), amount: e.amount, ref,
    user: e.userId ? names.users.get(e.userId) ?? null : null, campaign: e.campaignId ? names.campaigns.get(e.campaignId) ?? null : null,
    actor: e.actorId ? names.users.get(e.actorId) ?? null : null, note: e.note,
  })));
}

/**
 * Écriture de l'équipe au registre (ManualEntry), signée et motivée, jamais modifiée ni effacée :
 * - correction du crédit d'une agence (verrouillée) : crédit et registre changent ensemble, jamais en dessous de 0 ;
 *   l'agence est notifiée, et la correction est inscrite au journal ;
 * - frais d'un prestataire de paiement, au jour choisi (pas dans le futur) : inscrits au journal ; aucun solde enregistré
 *   ne change (le compte clipboost n'existe qu'au registre).
 */
export async function addManualEntry(admin: User, input: ManualEntry) {
  const now = Date.now();
  if (input.kind === "frais_prestataire" && input.date && input.date > utcDay(now)) throw badRequest(FUTURE_DATE_TEXT);
  const db = await getDb();
  await db.transaction(async (tx) => {
    if (input.kind === "frais_prestataire") {
      const at = manualDate(input.date, now);
      await recordMoves(tx, [manualMove(input, admin.id, at)]);
      await logActivity(tx, "🧾", providerFeeText(input.amount, input.note, admin.name));
      await audit(tx, admin, "registre.frais", { type: "registre", id: "frais_prestataire" }, { reason: input.note, details: { amount: input.amount, date: utcDay(at) } });
      return;
    }
    const [agency] = await tx.select({ id: U.id, name: U.name, role: U.role, credit: U.credit }).from(U).where(eq(U.id, input.agencyId)).for("update");
    if (!agency || agency.role !== "agence") throw notFound("Agence introuvable");
    const delta = input.direction === "credit" ? input.amount : -input.amount;
    if (agency.credit + delta < 0) throw badRequest(correctionNegativeText(agency.credit));
    await tx.update(U).set({ credit: agency.credit + delta }).where(eq(U.id, agency.id));
    await recordMoves(tx, [manualMove(input, admin.id, now)]);
    await notify(tx, agency.id, "🧾", correctionNotice(delta, input.note), "#/agence/budget");
    await logActivity(tx, "🧾", correctionText(agency.name, delta, input.note, admin.name));
    await audit(tx, admin, "registre.correction", { type: "compte", id: agency.id }, { reason: input.note, details: { amount: delta, before: agency.credit, after: agency.credit + delta } });
  });
}
