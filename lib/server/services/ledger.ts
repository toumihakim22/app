// Registre des mouvements d'argent (règles : lib/server/ledger.ts) : enregistrement dans la transaction SQL de chaque
// opération, et ouverture du registre sur une base qui en avait pas (openLedgerOnce, appelée avec les migrations).
import { eq, isNotNull } from "drizzle-orm";
import { isUniqueViolation, schema, type Db } from "../db";
import type { Tx } from "../events";
import { newId } from "../ids";
import { ledgerOpening, type LedgerMove } from "../ledger";

const L = schema.ledgerEntries;

/**
 * Mouvements par requête INSERT : une ouverture du registre sur un long historique en compte des dizaines de milliers,
 * au-delà de la limite de PostgreSQL (65 535 paramètres, une dizaine par mouvement) et de la pile de Node.js.
 */
export const LEDGER_INSERT_BATCH = 1000;

/**
 * Enregistre des mouvements dans la transaction de l'opération qui change les soldes : tout ou rien (par paquets de
 * LEDGER_INSERT_BATCH, dans la même transaction). Un mouvement de 0 DA n'est pas écrit ; un montant négatif est refusé par
 * la base (contrainte), et l'opération avec lui. Une recharge, un gain ou un retrait déjà enregistrés (même transaction,
 * même sorte) sont refusés par l'index unique : jamais comptés deux fois.
 */
export async function recordMoves(tx: Tx, moves: LedgerMove[]) {
  const rows = moves.filter((m) => m.amount !== 0).map(({ occurredAt, ...m }) => ({
    id: newId(), ...m, ...(occurredAt !== undefined ? { occurredAt: new Date(occurredAt) } : {}),
  }));
  for (let i = 0; i < rows.length; i += LEDGER_INSERT_BATCH) await tx.insert(L).values(rows.slice(i, i + LEDGER_INSERT_BATCH));
}

/**
 * Reprise des mouvements antérieurs au registre (ledgerOpening) : recharges, réserves des campagnes, gains et retraits
 * validés, puis l'écart éventuel du crédit de chaque agence. Renvoie le nombre de mouvements enregistrés. À n'appeler qu'à
 * l'ouverture (openLedgerOnce) ou juste après la création des données d'exemple (scripts/seed.mts).
 */
export async function openLedger(tx: Tx) {
  const U = schema.users, C = schema.campaigns, T = schema.transactions, P = schema.publications;
  const users = await tx.select({ id: U.id, role: U.role, credit: U.credit }).from(U);
  const campaigns = await tx.select({ id: C.id, ownerId: C.ownerId, reserved: C.reserved, commissionRate: C.commissionRate, startedAt: C.startedAt, createdAt: C.createdAt }).from(C);
  const transactions = await tx.select({ id: T.id, userId: T.userId, type: T.type, status: T.status, amount: T.amount, fee: T.fee, publicationId: T.publicationId, createdAt: T.createdAt })
    .from(T).where(eq(T.status, "Validé"));
  const clips = await tx.select({ id: P.id, campaignId: P.campaignId }).from(P);
  const prizes = await tx.select({ id: schema.weeklyAwards.transactionId }).from(schema.weeklyAwards).where(isNotNull(schema.weeklyAwards.transactionId));
  const referrals = await tx.select({ id: schema.referralRewards.transactionId }).from(schema.referralRewards).where(isNotNull(schema.referralRewards.transactionId));
  const existing = await tx.select({ kind: L.kind, fromAccount: L.fromAccount, toAccount: L.toAccount, amount: L.amount, transactionId: L.transactionId, campaignId: L.campaignId }).from(L);
  const moves = ledgerOpening({
    users,
    campaigns: campaigns.map((c) => ({ ...c, startedAt: c.startedAt?.getTime() ?? null, createdAt: c.createdAt.getTime() })),
    transactions: transactions.map((t) => ({ ...t, createdAt: t.createdAt.getTime() })),
    clipCampaign: new Map(clips.map((p) => [p.id, p.campaignId])),
    prizes: new Set(prizes.map((r) => r.id!)),
    referrals: new Set(referrals.map((r) => r.id!)),
    existing,
  }, Date.now());
  await recordMoves(tx, moves);
  return moves.length;
}

/** Tâche « ledger » de job_runs : ouverture du registre faite (une seule fois par base). */
export const LEDGER_JOB = "ledger";

/**
 * Ouverture du registre, une seule fois par base (après la migration 0020, avec les migrations : scripts/db.ts, et
 * lib/server/db pour PGlite) : la tâche est d'abord réservée dans job_runs (une deuxième ouverture simultanée attend puis
 * échoue sur la clé, sans rien écrire), puis les mouvements antérieurs sont repris. Renvoie le nombre de mouvements
 * repris, ou null si le registre était déjà ouvert.
 */
export async function openLedgerOnce(db: Db): Promise<number | null> {
  const J = schema.jobRuns;
  const [done] = await db.select({ name: J.name }).from(J).where(eq(J.name, LEDGER_JOB));
  if (done) return null;
  try {
    return await db.transaction(async (tx) => {
      await tx.insert(J).values({ name: LEDGER_JOB, lastRunAt: new Date(), summary: {} });
      const entries = await openLedger(tx);
      await tx.update(J).set({ summary: { entries } }).where(eq(J.name, LEDGER_JOB));
      return entries;
    });
  } catch (err) {
    if (isUniqueViolation(err)) return null;
    throw err;
  }
}
