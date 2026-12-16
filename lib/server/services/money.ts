import { eq, inArray, sql } from "drizzle-orm";
import { schema } from "../db";
import type { Tx } from "../events";

export type Balances = { available: number; pending: number; earned: number };

/**
 * Soldes en DA, sommés sur les opérations d'un compte (mêmes règles pour balances et balancesOf) :
 * - available, retirable : gains validés dont la rétention est passée, moins les retraits en cours ou validés ;
 * - pending, en rétention : gains validés pas encore retirables ;
 * - earned : tous les gains validés.
 */
function balanceSums(now: Date) {
  const t = schema.transactions;
  return {
    available: sql<number>`coalesce(sum(case when ${t.type} = 'gain' and ${t.status} = 'Validé' and ${t.availableAt} <= ${now} then ${t.amount} when ${t.type} = 'retrait' and ${t.status} <> 'Refusé' then ${t.amount} else 0 end), 0)`,
    pending: sql<number>`coalesce(sum(case when ${t.type} = 'gain' and ${t.status} = 'Validé' and ${t.availableAt} > ${now} then ${t.amount} else 0 end), 0)`,
    earned: sql<number>`coalesce(sum(case when ${t.type} = 'gain' and ${t.status} = 'Validé' then ${t.amount} else 0 end), 0)`,
  };
}
const toBalances = (row: { available: number | string; pending: number | string; earned: number | string }): Balances =>
  ({ available: Number(row.available), pending: Number(row.pending), earned: Number(row.earned) });

/** Soldes d'un clipper, en DA. */
export async function balances(db: Tx, userId: string): Promise<Balances> {
  const t = schema.transactions;
  const [row] = await db.select(balanceSums(new Date())).from(t).where(eq(t.userId, userId));
  return toBalances(row);
}

/**
 * Retraits d'un clipper en DA, montants demandés (frais compris, comme ils sont retirés du solde) : withdrawn, versés
 * (validés) ; withdrawing, en cours de traitement. Affichage seulement (portefeuille) : avec les soldes, earned = pending
 * + available + withdrawing + withdrawn, les retraits refusés étant rendus au solde.
 */
export async function withdrawalTotals(db: Tx, userId: string): Promise<{ withdrawn: number; withdrawing: number }> {
  const t = schema.transactions;
  const [row] = await db.select({
    withdrawn: sql<number>`coalesce(sum(case when ${t.type} = 'retrait' and ${t.status} = 'Validé' then -${t.amount} else 0 end), 0)`,
    withdrawing: sql<number>`coalesce(sum(case when ${t.type} = 'retrait' and ${t.status} = 'En cours' then -${t.amount} else 0 end), 0)`,
  }).from(t).where(eq(t.userId, userId));
  return { withdrawn: Number(row?.withdrawn ?? 0), withdrawing: Number(row?.withdrawing ?? 0) };
}

/**
 * Soldes de plusieurs clippers en une seule requête (état de l'équipe, qui affiche le solde de chaque clipper) : les
 * mêmes sommes que balances, groupées par compte ; un compte sans opération a des soldes nuls.
 */
export async function balancesOf(db: Tx, userIds: string[]): Promise<Map<string, Balances>> {
  const t = schema.transactions;
  const out = new Map<string, Balances>(userIds.map((id) => [id, { available: 0, pending: 0, earned: 0 }]));
  if (!userIds.length) return out;
  const rows = await db.select({ userId: t.userId, ...balanceSums(new Date()) }).from(t).where(inArray(t.userId, userIds)).groupBy(t.userId);
  for (const r of rows) out.set(r.userId, toBalances(r));
  return out;
}
