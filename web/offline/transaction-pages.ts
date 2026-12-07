// Opérations de l'équipe, page par page (GET /api/admin/transactions) et opérations en cours de son état : mêmes réponses
// que lib/server/services/transaction-pages.ts, sur les données du navigateur.
import { newestFirst, type Store, type TxRow } from "./db";
import { adminUserViews } from "./user-pages";
import { TX_PAGE_SIZE } from "../../lib/server/validation";
import type { TxListQuery } from "../../lib/server/services/transaction-pages";

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const time = (ms: number) => new Date(ms).toISOString().slice(11, 16);

/** Opérations telles que l'interface les reçoit (transactionViews du serveur) : document ; équipe : providerRef, firstWithdrawal. */
export function transactionViews(db: Store, rows: TxRow[], admin: boolean) {
  const docOf = new Map(db.documents.map((d) => [d.transactionId, d.number]));
  const withdrew = new Set(admin ? db.transactions.filter((t) => t.type === "retrait" && t.status === "Validé").map((t) => t.userId) : []);
  return rows.map((t) => ({
    id: t.id, ref: t.ref, userId: t.userId, type: t.type, label: t.label, amount: t.amount, fee: t.fee, status: t.status, method: t.method, payoutAccount: t.payoutAccount,
    date: day(t.createdAt), time: time(t.createdAt), availableAt: t.availableAt === null ? null : new Date(t.availableAt).toISOString(),
    provider: t.provider, ...(admin ? { providerRef: t.providerRef } : {}), document: docOf.get(t.id) ?? null,
    ...(admin && t.type === "retrait" && t.status === "En cours" ? { firstWithdrawal: !withdrew.has(t.userId) } : {}),
  }));
}

/** Opérations en cours de l'équipe (état) : retraits et recharges à traiter, les plus récentes d'abord. */
export const pendingTransactions = (db: Store) => newestFirst(db.transactions.filter((t) => t.type !== "gain" && t.status === "En cours"));

// Ordre des pages : en cours d'abord, puis les plus récentes (tri stable).
const pagesOrder = (rows: TxRow[]) => newestFirst(rows).sort((a, b) => Number(b.status === "En cours") - Number(a.status === "En cours"));

/** Une page d'opérations pour l'équipe → { items, users, total, page, pageSize, type, at } (adminTransactionPage du serveur). */
export function adminTransactionPage(db: Store, q: TxListQuery) {
  let rows: TxRow[], total: number, page = 0, type = q.type ?? null, at: string | null = null;
  if (q.ids) {
    const wanted = new Set(q.ids);
    rows = pagesOrder(db.transactions.filter((t) => wanted.has(t.id) && t.type !== "gain"));
    total = rows.length;
  } else {
    const target = q.at ? db.transactions.find((t) => t.id === q.at && t.type !== "gain") : undefined;
    if (target && !type) type = target.type as "retrait" | "recharge";
    const list = pagesOrder(db.transactions.filter((t) => t.type !== "gain" && (!type || t.type === type) && (!q.user || t.userId === q.user)));
    total = list.length;
    const i = target ? list.indexOf(target) : -1;
    if (i >= 0) {
      page = Math.floor(i / TX_PAGE_SIZE);
      at = list[i].id;
    } else page = Math.min(Math.max(0, q.page ?? 0), Math.max(1, Math.ceil(total / TX_PAGE_SIZE)) - 1);
    rows = list.slice(page * TX_PAGE_SIZE, (page + 1) * TX_PAGE_SIZE);
  }
  const owners = new Set(rows.map((t) => t.userId));
  return { items: transactionViews(db, rows, true), users: adminUserViews(db, newestFirst(db.users.filter((u) => owners.has(u.id)))), total, page, pageSize: TX_PAGE_SIZE, type, at };
}
