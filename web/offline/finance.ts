// Tableau de bord financier de la version autonome : la copie de lib/server/services/finance.ts (mêmes indicateurs,
// même contrôle de cohérence, mêmes écritures de l'équipe), calculée sur la base locale. Les règles et les définitions
// viennent de lib/server/ledger.ts.
import {
  accountLabel, agencyAccount, campaignAccount, campaignReserveLeft, clipperAccount, correctionNegativeText, correctionNotice, correctionText, entryView,
  FINANCE_PAGE_SIZE, financeIndicators, financeRange, FUTURE_DATE_TEXT, groupKinds, ledgerBalances, ledgerCsv, manualDate, manualMove, providerFeeText, reconcile,
  STALE_DAYS, type AccountNames, type FinanceFilters, type Flow, type KindFlows, type ManualEntry,
} from "../../lib/server/ledger";
import { isTeamCampaign, utcDay } from "../../lib/server/rules";
import { badRequest, logActivity, notFound, notify, recordMoves, type LedgerRow, type Store, type UserRow } from "./db";
import { balances, type Ctx } from "./services";
import { accountingState } from "./state";

const LEDGER_JOB = "ledger";
const flowOf = <T>(rows: T[], amount: (r: T) => number): Flow => ({ amount: rows.reduce((s, r) => s + amount(r), 0), count: rows.length });

/** Dans la période des filtres (jours UTC inclus, comme l'export des transactions). */
function inPeriod(filters: FinanceFilters) {
  const { from, to } = financeRange(filters);
  return (at: number) => (from === null || at >= from) && (to === null || at < to);
}
function kindFlows(rows: LedgerRow[]): KindFlows {
  const out: KindFlows = {};
  for (const e of rows) {
    const f = out[e.kind] ?? { amount: 0, count: 0 };
    out[e.kind] = { amount: f.amount + e.amount, count: f.count + 1 };
  }
  return out;
}
/** Mouvements de la période et du groupe choisis (détail des opérations, export), du plus ancien au plus récent. */
function entriesOf(db: Store, filters: FinanceFilters) {
  const kinds = groupKinds(filters.group), within = inPeriod(filters);
  return db.ledger.filter((e) => within(e.occurredAt) && (!kinds || kinds.includes(e.kind)))
    .sort((a, b) => a.occurredAt - b.occurredAt || a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
const namesOf = (db: Store): AccountNames => ({ users: new Map(db.users.map((u) => [u.id, u.name])), campaigns: new Map(db.campaigns.map((c) => [c.id, c.title])) });

/** Tableau de bord financier (financeReport du serveur). */
export function financeReport(db: Store, filters: FinanceFilters & { page?: number }) {
  const now = Date.now(), staleBefore = now - STALE_DAYS * 86_400_000, within = inPeriod(filters);
  const flows = kindFlows(db.ledger.filter((e) => within(e.occurredAt))), totals = kindFlows(db.ledger);
  const ledger = ledgerBalances(db.ledger), ledgerOf = (account: string) => ledger.get(account) ?? 0;
  const roleOf = new Map(db.users.map((u) => [u.id, u.role]));
  const team = (c: { ownerId: string | null }) => isTeamCampaign(c.ownerId, c.ownerId ? roleOf.get(c.ownerId) : null);

  const campaignOf = new Map(db.publications.map((p) => [p.id, p.campaignId]));
  const gainsOf = new Map<string, number>();
  for (const t of db.transactions) {
    const campaignId = t.type === "gain" && t.status === "Validé" && t.publicationId ? campaignOf.get(t.publicationId) : undefined;
    if (campaignId) gainsOf.set(campaignId, (gainsOf.get(campaignId) ?? 0) + t.amount);
  }
  const clippers = db.users.filter((u) => u.role === "clipper"), agencies = db.users.filter((u) => u.role === "agence");
  const wallets = new Map(clippers.map((u) => [u.id, balances(db, u.id)]));
  const withdrawalsOf = (u: UserRow) => {
    const own = db.transactions.filter((t) => t.userId === u.id && t.type === "retrait");
    return { withdrawn: own.filter((t) => t.status === "Validé").reduce((s, t) => s - t.amount, 0), pending: own.filter((t) => t.status === "En cours").reduce((s, t) => s - t.amount, 0) };
  };
  const pendingOf = (type: "retrait" | "recharge", before = Infinity) =>
    flowOf(db.transactions.filter((t) => t.type === type && t.status === "En cours" && (type === "retrait" || t.provider === null) && t.createdAt < before), (t) => Math.abs(t.amount));
  const holdings = {
    agencyCredit: agencies.reduce((s, u) => s + u.credit, 0),
    campaignAvailable: db.campaigns.filter((c) => !team(c)).reduce((s, c) => s + campaignReserveLeft(c), 0),
    clipperPending: clippers.reduce((s, u) => s + (wallets.get(u.id)?.pending ?? 0), 0),
    clipperAvailable: clippers.reduce((s, u) => s + (wallets.get(u.id)?.available ?? 0), 0),
    withdrawalsPending: pendingOf("retrait"),
    rechargesPending: pendingOf("recharge"),
  };
  const providerOf = new Map(db.transactions.map((t) => [t.id, t.provider]));
  const facts = {
    withdrawalsRefused: flowOf(db.transactions.filter((t) => t.type === "retrait" && t.status === "Refusé" && within(t.createdAt)), (t) => -t.amount),
    onlineRecharges: flowOf(db.ledger.filter((e) => e.kind === "recharge" && e.transactionId && providerOf.get(e.transactionId) === "chargily" && within(e.occurredAt)), (e) => e.amount),
    featured: db.campaigns.filter((c) => c.top).length,
  };

  const statistics = accountingState(db);
  const recorded = new Set(db.ledger.map((e) => e.transactionId));
  const anomalies = reconcile({
    agencies: agencies.map((u) => ({ id: u.id, name: u.name, credit: u.credit, ledger: ledgerOf(agencyAccount(u.id)) })),
    campaigns: db.campaigns.map((c) => ({ ...c, team: team(c), gains: gainsOf.get(c.id) ?? 0, ledger: ledgerOf(campaignAccount(c.id)) })),
    clippers: clippers.map((u) => ({ id: u.id, name: u.name, earned: wallets.get(u.id)?.earned ?? 0, ...withdrawalsOf(u), ledger: ledgerOf(clipperAccount(u.id)) })),
    unrecorded: db.transactions.filter((t) => t.status === "Validé" && !recorded.has(t.id)).sort((a, b) => a.createdAt - b.createdAt).slice(0, 50)
      .map((t) => ({ id: t.id, ref: t.ref, type: t.type, amount: t.amount, userId: t.userId })),
    stale: { recharges: pendingOf("recharge", staleBefore), withdrawals: pendingOf("retrait", staleBefore) },
    statistics: { commissions: statistics.commissions, prizes: statistics.prizes.amount, referrals: statistics.referrals.amount, internal: statistics.internal.amount },
    totals: { commissions: totals.commission?.amount ?? 0, prizes: totals.prime?.amount ?? 0, referrals: totals.parrainage?.amount ?? 0, internal: totals.gain_interne?.amount ?? 0 },
    opening: totals.ouverture ?? { amount: 0, count: 0 },
  });

  const all = entriesOf(db, filters).reverse(), total = all.length;
  const pages = Math.max(1, Math.ceil(total / FINANCE_PAGE_SIZE)), page = Math.min(Math.max(0, filters.page ?? 0), pages - 1);
  const names = namesOf(db), refOf = new Map(db.transactions.map((t) => [t.id, t.ref]));
  const opened = db.jobRuns.find((j) => j.name === LEDGER_JOB);
  return {
    period: financeRange(filters),
    indicators: financeIndicators(flows, holdings, facts),
    anomalies,
    entries: {
      rows: all.slice(page * FINANCE_PAGE_SIZE, (page + 1) * FINANCE_PAGE_SIZE).map((e) => entryView(e, e.transactionId ? refOf.get(e.transactionId) ?? null : null, names)),
      total, page, pageSize: FINANCE_PAGE_SIZE,
    },
    openedAt: opened?.lastRunAt ?? null,
    checkedAt: now,
  };
}

/** Export CSV des mouvements (exportLedger du serveur). */
export function exportLedger(db: Store, filters: FinanceFilters) {
  const names = namesOf(db), refOf = new Map(db.transactions.map((t) => [t.id, t.ref]));
  return ledgerCsv(entriesOf(db, filters).map((e) => ({
    occurredAt: e.occurredAt, kind: e.kind, from: accountLabel(e.fromAccount, names), to: accountLabel(e.toAccount, names), amount: e.amount,
    ref: e.transactionId ? refOf.get(e.transactionId) ?? null : null, user: e.userId ? names.users.get(e.userId) ?? null : null,
    campaign: e.campaignId ? names.campaigns.get(e.campaignId) ?? null : null, actor: e.actorId ? names.users.get(e.actorId) ?? null : null, note: e.note,
  })));
}

/** Écriture de l'équipe au registre (addManualEntry du serveur). */
export function addManualEntry({ db }: Ctx, admin: UserRow, input: ManualEntry) {
  const now = Date.now();
  if (input.kind === "frais_prestataire") {
    if (input.date && input.date > utcDay(now)) throw badRequest(FUTURE_DATE_TEXT);
    recordMoves(db, [manualMove(input, admin.id, manualDate(input.date, now))]);
    logActivity(db, "🧾", providerFeeText(input.amount, input.note, admin.name));
    return;
  }
  const agency = db.users.find((u) => u.id === input.agencyId);
  if (!agency || agency.role !== "agence") throw notFound("Agence introuvable");
  const delta = input.direction === "credit" ? input.amount : -input.amount;
  if (agency.credit + delta < 0) throw badRequest(correctionNegativeText(agency.credit));
  agency.credit += delta;
  recordMoves(db, [manualMove(input, admin.id, now)]);
  notify(db, agency.id, "🧾", correctionNotice(delta, input.note), "#/agence/budget");
  logActivity(db, "🧾", correctionText(agency.name, delta, input.note, admin.name));
}
