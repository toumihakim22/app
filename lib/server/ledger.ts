// Registre des mouvements d'argent : règles pures (sans base de données), partagées par l'API
// (lib/server/services/ledger.ts), la version hors ligne (web/offline) et les tests.
//
// Chaque mouvement fait passer un montant positif d'un compte à un autre, en une seule ligne : un mouvement n'est jamais
// compté deux fois, et le solde d'un compte est ce qui y est entré moins ce qui en est sorti.
//
//   externe ─recharge─▶ agence ─financement, ajout de budget─▶ campagne ─gain─▶ clipper ─retrait─▶ externe
//                         ◀──────────remboursement─────────────   │ commission    │ frais de retrait
//                                                                 ▼               ▼
//   externe ◀─frais de prestataire── clipboost ◀──────────────────┴───────────────┘
//                                    clipboost ─gain interne, prime, parrainage─▶ clipper
//
// Fonds des clients : les comptes agence (crédit prépayé), campagne (budget réservé, commission pas encore gagnée
// comprise) et clipper (gains pas encore retirés). Argent de ClipBoost : le compte clipboost, où entrent les commissions et
// les frais de retrait, et d'où sortent les primes, le parrainage, les gains de ses propres campagnes et les frais des
// prestataires de paiement. Un budget réservé n'est jamais un revenu : la commission n'est gagnée qu'avec le budget consommé.
import type { LedgerKind } from "./db/schema";
import { csvCell, exportRange } from "./documents";
import { link } from "./links";
import { commissionOn, isTeamCampaign, sentence } from "./rules";
import { BRAND_NAME, BRAND_SLUG } from "../brand";

export type { LedgerKind };
export const LEDGER_KINDS = [
  "recharge", "financement", "complement", "remboursement", "gain", "commission", "gain_interne", "prime", "parrainage",
  "retrait", "frais_retrait", "frais_prestataire", "correction", "ouverture",
] as const satisfies readonly LedgerKind[];

/** Comptes du registre. */
export const EXTERNAL = "externe";
export const PLATFORM = "clipboost";
export const agencyAccount = (id: string) => `agence:${id}`;
export const campaignAccount = (id: string) => `campagne:${id}`;
export const clipperAccount = (id: string) => `clipper:${id}`;

/**
 * Mouvement à enregistrer, sans identifiant ni date d'enregistrement (ajoutés par l'appelant). occurredAt : date du fait,
 * en millisecondes (maintenant si absente). userId : l'agence ou le clipper concerné ; actorId : qui l'a déclenché (null :
 * automatique, ou repris à l'ouverture).
 */
export type LedgerMove = {
  kind: LedgerKind; fromAccount: string; toAccount: string; amount: number;
  userId?: string | null; campaignId?: string | null; transactionId?: string | null; actorId?: string | null; note?: string | null; occurredAt?: number;
};

// ---------- Mouvements de chaque opération ----------

/** Recharge validée (équipe ou paiement en ligne) : l'argent reçu entre dans le crédit de l'agence. */
export const rechargeMove = (t: { id: string; userId: string; amount: number }, actorId: string | null): LedgerMove =>
  ({ kind: "recharge", fromAccount: EXTERNAL, toAccount: agencyAccount(t.userId), amount: t.amount, userId: t.userId, transactionId: t.id, actorId });

/** Financement à l'approbation (budget + commission) ou ajout de budget d'une campagne d'agence : du crédit à la réserve de la campagne. */
export const fundingMove = (kind: "financement" | "complement", c: { id: string; ownerId: string }, amount: number, actorId: string | null): LedgerMove =>
  ({ kind, fromAccount: agencyAccount(c.ownerId), toAccount: campaignAccount(c.id), amount, userId: c.ownerId, campaignId: c.id, actorId });

/** Fin d'une campagne : le budget non consommé et sa commission (endRefund) reviennent au crédit de l'agence. */
export const refundMove = (c: { id: string; ownerId: string }, amount: number, actorId: string | null): LedgerMove =>
  ({ kind: "remboursement", fromAccount: campaignAccount(c.id), toAccount: agencyAccount(c.ownerId), amount, userId: c.ownerId, campaignId: c.id, actorId });

/**
 * Gain d'un clip (transaction « gain » du clipper). Campagne d'agence : le montant passe de la réserve de la campagne aux
 * gains du clipper, et la commission de ClipBoost sur ce montant passe de la réserve au compte clipboost : commissionOn du
 * budget consommé après ce gain moins celle d'avant (spent), si bien que les commissions d'une campagne font toujours
 * commissionOn de son budget consommé, comme platformAccounting. Campagne de l'équipe (team) : ClipBoost paie lui-même.
 */
export function gainMoves(g: { transactionId: string; clipperId: string; amount: number }, c: { id: string; ownerId: string | null; team: boolean; commissionRate: number; spent: number }): LedgerMove[] {
  const base = { userId: g.clipperId, campaignId: c.id, transactionId: g.transactionId };
  if (c.team || !c.ownerId) return [{ kind: "gain_interne", fromAccount: PLATFORM, toAccount: clipperAccount(g.clipperId), amount: g.amount, ...base }];
  const commission = commissionOn(c.spent + g.amount, c.commissionRate) - commissionOn(c.spent, c.commissionRate);
  const moves: LedgerMove[] = [{ kind: "gain", fromAccount: campaignAccount(c.id), toAccount: clipperAccount(g.clipperId), amount: g.amount, ...base }];
  if (commission > 0) moves.push({ kind: "commission", fromAccount: campaignAccount(c.id), toAccount: PLATFORM, amount: commission, userId: c.ownerId, campaignId: c.id, transactionId: g.transactionId });
  return moves;
}

/** Prime du classement ou de parrainage (gain sans clip) : payée par ClipBoost. */
export const bonusMove = (kind: "prime" | "parrainage", t: { id: string; userId: string; amount: number }): LedgerMove =>
  ({ kind, fromAccount: PLATFORM, toAccount: clipperAccount(t.userId), amount: t.amount, userId: t.userId, transactionId: t.id });

/**
 * Retrait validé (montant négatif, frais compris) : le montant versé (hors frais) sort vers le compte du clipper, les frais
 * vont à ClipBoost. Un retrait en cours ou refusé n'est pas un mouvement : l'argent reste dans les gains du clipper.
 */
export function withdrawalMoves(t: { id: string; userId: string; amount: number; fee: number }, actorId: string | null): LedgerMove[] {
  const gross = Math.abs(t.amount), fee = Math.max(0, Math.min(t.fee, gross)), net = gross - fee;
  const base = { userId: t.userId, transactionId: t.id, actorId };
  const moves: LedgerMove[] = [];
  if (net > 0) moves.push({ kind: "retrait", fromAccount: clipperAccount(t.userId), toAccount: EXTERNAL, amount: net, ...base });
  if (fee > 0) moves.push({ kind: "frais_retrait", fromAccount: clipperAccount(t.userId), toAccount: PLATFORM, amount: fee, ...base });
  return moves;
}

// ---------- Écritures de l'équipe ----------

/**
 * Écriture saisie par l'équipe, signée et motivée (jamais modifiée ni effacée ; une erreur se corrige par une écriture
 * inverse) :
 * - correction du crédit d'une agence (credit : ajout, debit : retrait), quand le crédit enregistré ne correspond pas à
 *   l'argent reçu ou rendu (virement reçu sans recharge annoncée, crédit remboursé par virement…) ;
 * - frais d'un prestataire de paiement payés par ClipBoost (relevé de Chargily ou de la banque), à leur date.
 */
export type ManualEntry =
  | { kind: "correction"; agencyId: string; direction: "credit" | "debit"; amount: number; note: string }
  | { kind: "frais_prestataire"; amount: number; note: string; date?: string };

export function manualMove(e: ManualEntry, actorId: string, occurredAt: number): LedgerMove {
  if (e.kind === "frais_prestataire") return { kind: e.kind, fromAccount: PLATFORM, toAccount: EXTERNAL, amount: e.amount, actorId, note: e.note, occurredAt };
  const agency = agencyAccount(e.agencyId);
  return {
    kind: "correction", fromAccount: e.direction === "credit" ? EXTERNAL : agency, toAccount: e.direction === "credit" ? agency : EXTERNAL,
    amount: e.amount, userId: e.agencyId, actorId, note: e.note, occurredAt,
  };
}

/** Date d'une écriture de frais : le jour choisi (midi UTC, jamais après maintenant) ; maintenant par défaut. */
export function manualDate(day: string | undefined, now: number): number {
  if (!day) return now;
  return Math.min(Date.parse(`${day}T12:00:00Z`), now);
}

/** Motif d'une écriture de l'équipe : 3 caractères au moins (validation.ts). */
export const MANUAL_NOTE_MIN = 3;
export const FUTURE_DATE_TEXT = "La date ne peut pas être dans le futur";
// Montants « 1 200 DA » (espaces ordinaires, comme amountText de rules.ts) ; signe + ou - devant une correction.
const da = (n: number) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} DA`;
const signedDa = (n: number) => `${n < 0 ? "-" : "+"}${da(Math.abs(n))}`;
export const correctionNegativeText = (credit: number) => `Correction impossible : le crédit de l'agence (${da(credit)}) deviendrait négatif`;
/** Notification de l'agence dont le crédit est corrigé, et ligne du journal (delta : montant signé). */
export const correctionNotice = (delta: number, note: string) => `Votre crédit a été corrigé de ${signedDa(delta)} par l'équipe ${BRAND_NAME}. Motif : ${sentence(note)}`;
export const correctionText = (agency: string, delta: number, note: string, admin: string) => `Crédit de ${agency} corrigé de ${signedDa(delta)} par ${admin}. Motif : ${sentence(note)}`;
export const providerFeeText = (amount: number, note: string, admin: string) => `Frais de prestataire de paiement de ${da(amount)} enregistrés par ${admin}. Motif : ${sentence(note)}`;

// ---------- Soldes ----------

/** Solde de chaque compte : ce qui y est entré moins ce qui en est sorti. */
export function ledgerBalances(moves: Iterable<{ fromAccount: string; toAccount: string; amount: number }>) {
  const out = new Map<string, number>();
  for (const m of moves) {
    out.set(m.fromAccount, (out.get(m.fromAccount) ?? 0) - m.amount);
    out.set(m.toAccount, (out.get(m.toAccount) ?? 0) + m.amount);
  }
  return out;
}

/**
 * Réserve d'une campagne d'agence selon ses colonnes : ce qui a été prélevé (reserved, remboursements déduits), moins le
 * budget versé aux clippers et la commission gagnée sur ce budget. Égale au solde de son compte dans le registre.
 */
export const campaignReserveLeft = (c: { reserved: number; spent: number; commissionRate: number }) => c.reserved - c.spent - commissionOn(c.spent, c.commissionRate);

// ---------- Ouverture du registre ----------

export const OPENING_NOTE = "Repris à l'ouverture du registre";
export const OPENING_RESERVE_NOTE = "Réserve de la campagne à l'ouverture du registre (financement, ajouts et remboursements antérieurs compris)";
export const OPENING_GAIN_NOTE = "Gain sans clip ni prime connus, repris à l'ouverture du registre";
export const OPENING_CREDIT_NOTE = "Écart entre le crédit enregistré et les mouvements connus, repris à l'ouverture du registre";

export type OpeningData = {
  users: { id: string; role: string; credit: number }[];
  campaigns: { id: string; ownerId: string | null; reserved: number; commissionRate: number; startedAt: number | null; createdAt: number }[];
  transactions: { id: string; userId: string; type: string; status: string; amount: number; fee: number; publicationId: string | null; createdAt: number }[];
  /** Campagne de chaque clip (publication → campagne). */
  clipCampaign: ReadonlyMap<string, string>;
  /** Gains versés comme prime du classement (weekly_awards) ou de parrainage (referral_rewards). */
  prizes: ReadonlySet<string>;
  referrals: ReadonlySet<string>;
  /** Mouvements déjà enregistrés : aucun pour une base qui ouvre son registre. */
  existing: { kind: string; fromAccount: string; toAccount: string; amount: number; transactionId: string | null; campaignId: string | null }[];
};

/**
 * Mouvements antérieurs au registre, à n'enregistrer qu'une fois, à son ouverture (openLedgerOnce) ou juste après la
 * création des données d'exemple : jamais pour faire disparaître un écart apparu ensuite, qui se corrige par une écriture
 * de l'équipe. Reprend, à leur date : les recharges validées ; la réserve actuelle de chaque campagne d'agence financée
 * (un seul financement, remboursements déjà déduits) ; les gains validés (gain et commission sur le budget consommé
 * cumulé, gain interne, prime, parrainage) ; les retraits validés (montant versé et frais). Puis, pour chaque agence, l'écart
 * entre son crédit enregistré et ces mouvements (« ouverture », daté de maintenant). Ignore ce qui est déjà enregistré.
 */
export function ledgerOpening(d: OpeningData, now: number): LedgerMove[] {
  const out: LedgerMove[] = [];
  const recorded = new Set(d.existing.filter((e) => e.transactionId).map((e) => `${e.transactionId}:${e.kind}`));
  const add = (m: LedgerMove) => {
    if (m.amount > 0 && !(m.transactionId && recorded.has(`${m.transactionId}:${m.kind}`))) out.push(m);
  };
  const roleOf = new Map(d.users.map((u) => [u.id, u.role]));
  const team = (c: { ownerId: string | null }) => isTeamCampaign(c.ownerId, c.ownerId ? roleOf.get(c.ownerId) : null);
  const campaigns = new Map(d.campaigns.map((c) => [c.id, c]));
  const funded = new Set(d.existing.filter((e) => e.campaignId && (e.kind === "financement" || e.kind === "complement")).map((e) => e.campaignId));

  for (const t of d.transactions) {
    if (t.type === "recharge" && t.status === "Validé") add({ ...rechargeMove(t, null), occurredAt: t.createdAt, note: OPENING_NOTE });
  }
  for (const c of d.campaigns) {
    if (c.ownerId && !team(c) && c.reserved > 0 && !funded.has(c.id)) {
      add({ ...fundingMove("financement", { id: c.id, ownerId: c.ownerId }, c.reserved, null), occurredAt: c.startedAt ?? c.createdAt, note: OPENING_RESERVE_NOTE });
    }
  }
  // Gains dans l'ordre : la commission de chacun dépend du budget déjà consommé de sa campagne.
  const spent = new Map<string, number>();
  const gains = d.transactions.filter((t) => t.type === "gain" && t.status === "Validé")
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const t of gains) {
    const at = { occurredAt: t.createdAt, note: OPENING_NOTE };
    if (d.prizes.has(t.id)) { add({ ...bonusMove("prime", t), ...at }); continue; }
    if (d.referrals.has(t.id)) { add({ ...bonusMove("parrainage", t), ...at }); continue; }
    const campaignId = t.publicationId ? d.clipCampaign.get(t.publicationId) : undefined;
    const c = campaignId ? campaigns.get(campaignId) : undefined;
    if (!c) {
      add({ kind: "ouverture", fromAccount: EXTERNAL, toAccount: clipperAccount(t.userId), amount: t.amount, userId: t.userId, transactionId: t.id, occurredAt: t.createdAt, note: OPENING_GAIN_NOTE });
      continue;
    }
    const before = spent.get(c.id) ?? 0;
    spent.set(c.id, before + t.amount);
    for (const m of gainMoves({ transactionId: t.id, clipperId: t.userId, amount: t.amount }, { ...c, team: team(c), spent: before })) add({ ...m, ...at });
  }
  for (const t of d.transactions) {
    if (t.type === "retrait" && t.status === "Validé") for (const m of withdrawalMoves(t, null)) add({ ...m, occurredAt: t.createdAt, note: OPENING_NOTE });
  }
  const balances = ledgerBalances([...d.existing, ...out]);
  for (const u of d.users) {
    if (u.role !== "agence") continue;
    const diff = u.credit - (balances.get(agencyAccount(u.id)) ?? 0);
    if (diff !== 0) {
      out.push({
        kind: "ouverture", fromAccount: diff > 0 ? EXTERNAL : agencyAccount(u.id), toAccount: diff > 0 ? agencyAccount(u.id) : EXTERNAL,
        amount: Math.abs(diff), userId: u.id, occurredAt: now, note: OPENING_CREDIT_NOTE,
      });
    }
  }
  return out;
}

// ---------- Indicateurs ----------

/** Total et nombre de mouvements. */
export type Flow = { amount: number; count: number };
export const NO_FLOW: Flow = { amount: 0, count: 0 };
/** Mouvements d'une période, sommés par sorte. */
export type KindFlows = Partial<Record<LedgerKind, Flow>>;

/** Argent détenu aujourd'hui (soldes, pas une période). */
export type Holdings = {
  /** Crédit prépayé des agences (users.credit). */
  agencyCredit: number;
  /** Budget encore réservé dans les campagnes d'agences, commission pas encore gagnée comprise (comptes campagne du registre). */
  campaignAvailable: number;
  /** Gains des clippers en rétention (pas encore retirables). */
  clipperPending: number;
  /** Gains retirables des clippers, retraits en cours déduits. */
  clipperAvailable: number;
  /** Retraits demandés, pas encore traités par l'équipe (encore dans les gains des clippers). */
  withdrawalsPending: Flow;
  /** Recharges annoncées, pas encore confirmées : aucun argent compté tant qu'elles ne sont pas validées. */
  rechargesPending: Flow;
};

/** Faits d'une période qui ne sont pas des mouvements : retraits refusés (demandés dans la période), paiements en ligne. */
export type PeriodFacts = { withdrawalsRefused: Flow; onlineRecharges: Flow; featured: number };

const flowOf = (flows: KindFlows, ...kinds: LedgerKind[]): Flow =>
  kinds.reduce((a, k) => ({ amount: a.amount + (flows[k]?.amount ?? 0), count: a.count + (flows[k]?.count ?? 0) }), NO_FLOW);

/**
 * Indicateurs du tableau de bord financier : mouvements de la période (flows, sommés une fois par sorte), argent détenu
 * aujourd'hui (holdings) et faits de la période.
 * - Revenus de ClipBoost : commissions (budget consommé des campagnes d'agences) et frais de retrait ; aucun abonnement ni
 *   mise en avant payante n'existe dans l'application (null : non applicable, jamais un montant inventé).
 * - Marge brute estimée : revenus moins frais des prestataires de paiement saisis par l'équipe.
 * - Marge nette estimée : marge brute moins ce que ClipBoost paie lui-même (primes, parrainage, gains de ses campagnes).
 *   Hors charges de l'entreprise, impôts et taxes, que l'application n'enregistre pas.
 * - Fonds des clients : tout ce qui appartient aux agences et aux clippers (jamais un revenu).
 */
export function financeIndicators(flows: KindFlows, holdings: Holdings, facts: PeriodFacts) {
  const f = (...kinds: LedgerKind[]) => flowOf(flows, ...kinds);
  const revenue = f("commission", "frais_retrait").amount;
  const providerFees = f("frais_prestataire");
  const grossMargin = revenue - providerFees.amount;
  const platformCosts = f("prime", "parrainage", "gain_interne").amount;
  return {
    recharges: f("recharge"),
    rechargesPending: holdings.rechargesPending,
    onlineRecharges: facts.onlineRecharges,
    budgetReserved: f("financement", "complement"),
    budgetRefunded: f("remboursement"),
    budgetSpent: f("gain"),
    budgetAvailable: holdings.campaignAvailable,
    agencyCredit: holdings.agencyCredit,
    clipperPending: holdings.clipperPending,
    clipperValidated: holdings.clipperAvailable,
    clipperPaid: { amount: f("retrait", "frais_retrait").amount, count: f("retrait").count },
    withdrawalsPending: holdings.withdrawalsPending,
    withdrawalsRefused: facts.withdrawalsRefused,
    withdrawalFees: f("frais_retrait"),
    commissions: f("commission"),
    subscriptions: null,
    featured: null,
    featuredCampaigns: facts.featured,
    prizes: f("prime"),
    referrals: f("parrainage"),
    internal: f("gain_interne"),
    providerFees,
    corrections: f("correction"),
    revenue,
    platformCosts,
    grossMargin,
    netMargin: grossMargin - platformCosts,
    clientFunds: holdings.agencyCredit + holdings.campaignAvailable + holdings.clipperPending + holdings.clipperAvailable + holdings.withdrawalsPending.amount,
  };
}
export type FinanceIndicators = ReturnType<typeof financeIndicators>;

// ---------- Contrôle de cohérence ----------

export type Severity = "critique" | "attention" | "info";
/**
 * Anomalie : code (texte traduit par l'interface), gravité, valeurs utiles au texte, lien vers l'élément concerné.
 * critique : un solde ne correspond pas au registre, ou de l'argent manque ; attention : à vérifier ; info : à savoir.
 */
export type Anomaly = { code: string; severity: Severity; params: Record<string, string | number>; link: string | null };

/** Recharges et retraits en attente depuis plus de STALE_DAYS jours : signalés à l'équipe. */
export const STALE_DAYS = 7;

export type ReconcileData = {
  /** Crédit enregistré de chaque agence et solde de son compte au registre. */
  agencies: { id: string; name: string; credit: number; ledger: number }[];
  /** Campagnes d'agences et de l'équipe : colonnes, gains versés sur leurs clips (transactions), solde de leur compte au registre. */
  campaigns: { id: string; title: string; status: string; team: boolean; reserved: number; spent: number; commissionRate: number; gains: number; ledger: number }[];
  /** Clippers : gains validés, retraits validés et en cours (transactions, montants frais compris), solde au registre. */
  clippers: { id: string; name: string; earned: number; withdrawn: number; pending: number; ledger: number }[];
  /** Transactions validées sans leur mouvement au registre. */
  unrecorded: { id: string; ref: string; type: string; amount: number; userId: string }[];
  /** En attente depuis plus de STALE_DAYS jours. */
  stale: { recharges: Flow; withdrawals: Flow };
  /** Statistiques de la vue d'ensemble (platformAccounting, depuis l'ouverture) et mêmes totaux selon le registre. */
  statistics: { commissions: number; prizes: number; referrals: number; internal: number };
  totals: { commissions: number; prizes: number; referrals: number; internal: number };
  /** Écarts repris à l'ouverture du registre. */
  opening: Flow;
};

const RANK: Record<Severity, number> = { critique: 0, attention: 1, info: 2 };

/**
 * Cohérence entre le registre, les soldes enregistrés (crédit des agences, réserves des campagnes, gains des clippers) et
 * les statistiques : chaque écart devient une anomalie, les plus graves d'abord.
 */
export function reconcile(d: ReconcileData): Anomaly[] {
  const out: Anomaly[] = [];
  const add = (code: string, severity: Severity, params: Record<string, string | number>, link: string | null = null) => out.push({ code, severity, params, link });
  for (const a of d.agencies) {
    if (a.credit !== a.ledger) add("agency_credit", "critique", { name: a.name, recorded: a.credit, ledger: a.ledger, diff: a.credit - a.ledger }, link.adminUser(a.id));
    if (a.credit < 0) add("agency_negative", "critique", { name: a.name, recorded: a.credit }, link.adminUser(a.id));
  }
  for (const c of d.campaigns) {
    const href = link.adminCampaign(c.id);
    if (c.spent !== c.gains) add("campaign_spent", "critique", { title: c.title, spent: c.spent, gains: c.gains, diff: c.spent - c.gains }, href);
    if (c.team) continue;
    const expected = campaignReserveLeft(c);
    if (expected !== c.ledger) add("campaign_reserve", "critique", { title: c.title, expected, ledger: c.ledger, diff: expected - c.ledger }, href);
    else if (c.ledger < 0) add("campaign_overspent", "critique", { title: c.title, ledger: c.ledger }, href);
    else if ((c.status === "Terminée" || c.status === "Refusée") && c.ledger !== 0) add("campaign_closed_balance", "attention", { title: c.title, ledger: c.ledger }, href);
    if ((c.status === "Active" || c.status === "En pause") && c.reserved <= 0) add("campaign_unfunded", "critique", { title: c.title }, href);
  }
  for (const u of d.clippers) {
    const expected = u.earned - u.withdrawn;
    if (expected !== u.ledger) add("clipper_balance", "critique", { name: u.name, expected, ledger: u.ledger, diff: expected - u.ledger }, link.adminUser(u.id));
    if (expected - u.pending < 0) add("clipper_overdrawn", "critique", { name: u.name, amount: expected - u.pending }, link.adminUser(u.id));
  }
  for (const t of d.unrecorded) add("unrecorded", "critique", { ref: t.ref, type: t.type, amount: t.amount }, t.type === "gain" ? link.adminUser(t.userId) : link.adminPayment(t.id));
  for (const k of ["commissions", "prizes", "referrals", "internal"] as const) {
    if (d.statistics[k] !== d.totals[k]) add("statistics", "attention", { what: k, statistics: d.statistics[k], ledger: d.totals[k], diff: d.statistics[k] - d.totals[k] });
  }
  if (d.stale.recharges.count) add("stale_recharges", "attention", { count: d.stale.recharges.count, amount: d.stale.recharges.amount, days: STALE_DAYS }, "#/admin/retraits");
  if (d.stale.withdrawals.count) add("stale_withdrawals", "attention", { count: d.stale.withdrawals.count, amount: d.stale.withdrawals.amount, days: STALE_DAYS }, "#/admin/retraits");
  if (d.opening.count) add("opening", "info", { count: d.opening.count, amount: d.opening.amount });
  return out.sort((a, b) => RANK[a.severity] - RANK[b.severity]);
}

// ---------- Filtres, libellés et export ----------

/** Filtre « type » du détail des opérations et de l'export : groupes de sortes de mouvements. */
export const LEDGER_GROUPS = {
  recharges: ["recharge"],
  budgets: ["financement", "complement", "remboursement"],
  gains: ["gain", "gain_interne"],
  commissions: ["commission"],
  primes: ["prime", "parrainage"],
  retraits: ["retrait", "frais_retrait"],
  prestataires: ["frais_prestataire"],
  corrections: ["correction", "ouverture"],
} as const satisfies Record<string, readonly LedgerKind[]>;
export type LedgerGroup = keyof typeof LEDGER_GROUPS;
export const LEDGER_GROUP_NAMES = Object.keys(LEDGER_GROUPS) as [LedgerGroup, ...LedgerGroup[]];

/** Filtres du tableau de bord : jours UTC « AAAA-MM-JJ » inclus (comme l'export des transactions), groupe de mouvements. */
export type FinanceFilters = { from?: string; to?: string; group?: LedgerGroup };
export const financeRange = (f: FinanceFilters) => exportRange(f);
export const groupKinds = (group: LedgerGroup | undefined): readonly LedgerKind[] | null => (group ? LEDGER_GROUPS[group] : null);

export const LEDGER_LABELS: Record<LedgerKind, string> = {
  recharge: "Recharge", financement: "Financement de campagne", complement: "Ajout de budget", remboursement: "Remboursement de fin de campagne",
  gain: "Gain d'un clip", commission: "Commission", gain_interne: `Gain d'un clip (campagne ${BRAND_NAME})`, prime: "Prime du classement",
  parrainage: "Prime de parrainage", retrait: "Retrait versé", frais_retrait: "Frais de retrait", frais_prestataire: "Frais de prestataire de paiement",
  correction: "Correction", ouverture: "Reprise à l'ouverture",
};

/** Noms des utilisateurs et titres des campagnes, pour nommer les comptes. */
export type AccountNames = { users: ReadonlyMap<string, string>; campaigns: ReadonlyMap<string, string> };
/** Compte d'un mouvement pour l'interface (qui le nomme dans sa langue) : sorte, identifiant et nom (null : supprimé). */
export type AccountRef = { type: "externe" | "clipboost" | "agence" | "campagne" | "clipper"; id: string | null; name: string | null };

export function accountRef(account: string, names: AccountNames): AccountRef {
  if (account === EXTERNAL) return { type: "externe", id: null, name: null };
  if (account === PLATFORM) return { type: "clipboost", id: null, name: BRAND_NAME };
  const cut = account.indexOf(":"), kind = account.slice(0, cut), id = account.slice(cut + 1);
  if (kind === "campagne") return { type: "campagne", id, name: names.campaigns.get(id) ?? null };
  return { type: kind === "agence" ? "agence" : "clipper", id, name: names.users.get(id) ?? null };
}

/** Mouvement du détail des opérations (GET /api/admin/finance) : comptes nommés, transaction, auteur. */
export type FinanceEntryView = {
  id: string; occurredAt: number; kind: LedgerKind; amount: number; from: AccountRef; to: AccountRef; ref: string | null; transactionId: string | null;
  user: { id: string; name: string | null } | null; campaign: { id: string; title: string | null } | null; actor: string | null; note: string | null;
};
export function entryView(
  e: { id: string; occurredAt: number; kind: LedgerKind; amount: number; fromAccount: string; toAccount: string; transactionId: string | null; userId: string | null; campaignId: string | null; actorId: string | null; note: string | null },
  ref: string | null, names: AccountNames,
): FinanceEntryView {
  return {
    id: e.id, occurredAt: e.occurredAt, kind: e.kind, amount: e.amount, from: accountRef(e.fromAccount, names), to: accountRef(e.toAccount, names), ref, transactionId: e.transactionId,
    user: e.userId ? { id: e.userId, name: names.users.get(e.userId) ?? null } : null,
    campaign: e.campaignId ? { id: e.campaignId, title: names.campaigns.get(e.campaignId) ?? null } : null,
    actor: e.actorId ? names.users.get(e.actorId) ?? null : null, note: e.note,
  };
}

/** Nom lisible d'un compte (export CSV, en français), d'après les noms des utilisateurs et les titres des campagnes. */
export function accountLabel(account: string, names: AccountNames) {
  if (account === EXTERNAL) return "Extérieur (banque, paiement)";
  if (account === PLATFORM) return BRAND_NAME;
  const [kind, id] = [account.slice(0, account.indexOf(":")), account.slice(account.indexOf(":") + 1)];
  if (kind === "agence") return `Crédit de ${names.users.get(id) ?? "agence supprimée"}`;
  if (kind === "campagne") return `Campagne « ${names.campaigns.get(id) ?? "supprimée"} »`;
  if (kind === "clipper") return `Gains de ${names.users.get(id) ?? "clipper supprimé"}`;
  return account;
}

/** Détail des opérations : mouvements par page. */
export const FINANCE_PAGE_SIZE = 50;
export const ledgerCsvFilename = (now = new Date()) => `${BRAND_SLUG}-registre-${now.toISOString().slice(0, 10)}.csv`;

export type LedgerCsvRow = {
  occurredAt: number; kind: LedgerKind; from: string; to: string; amount: number; ref: string | null; user: string | null; campaign: string | null; actor: string | null; note: string | null;
};
export const LEDGER_CSV_COLUMNS = ["Date", "Heure", "Mouvement", "De", "Vers", "Montant (DA)", "Transaction", "Utilisateur", "Campagne", "Par", "Note"];

/** Export CSV du registre pour Excel en français : BOM UTF-8, séparateur « ; », fins de ligne CRLF, dates et heures UTC. */
export function ledgerCsv(rows: LedgerCsvRow[]): string {
  const lines = [LEDGER_CSV_COLUMNS.join(";")];
  for (const r of rows) {
    const iso = new Date(r.occurredAt).toISOString();
    lines.push([
      `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`, iso.slice(11, 16), csvCell(LEDGER_LABELS[r.kind] ?? r.kind), csvCell(r.from), csvCell(r.to),
      csvCell(r.amount, false), csvCell(r.ref ?? ""), csvCell(r.user ?? ""), csvCell(r.campaign ?? ""), csvCell(r.actor ?? ""), csvCell(r.note ?? ""),
    ].join(";"));
  }
  return `\ufeff${lines.join("\r\n")}\r\n`;
}
