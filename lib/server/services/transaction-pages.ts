// Opérations de l'équipe, page par page (GET /api/admin/transactions ; audit final, constat C3) : Paiements (retraits des
// clippers, recharges des agences), retraits d'un clipper et recharges d'une agence (fiche du compte), page qui contient
// l'opération visée par un lien (notification, anomalie des Finances), ou opérations demandées par leur identifiant
// (modale ouverte). L'état (/api/state) n'envoie plus à l'équipe que les opérations en cours, sa file à traiter quel que
// soit leur âge : ses 500 dernières opérations y pesaient 390 Ko et y ajoutaient les comptes qu'elles nomment. Même chose
// hors ligne (web/offline/transaction-pages.ts).
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { getDb, schema, type Db } from "../db";
import { TX_PAGE_SIZE } from "../validation";
import { documentNumbers } from "./documents";
import { adminUserViews } from "./user-pages";

export { TX_PAGE_SIZE };
type TxRow = typeof schema.transactions.$inferSelect;
const T = schema.transactions;
const day = (d: Date) => d.toISOString().slice(0, 10);
const time = (d: Date) => d.toISOString().slice(11, 16);

/**
 * Opérations telles que l'interface les reçoit (état de chaque rôle, pages de l'équipe). document : numéro de la facture
 * (recharge) ou du reçu (retrait) d'une opération validée, pour le bouton de téléchargement ; payoutAccount : compte d'un
 * retrait, enregistré avec la demande (le titulaire et l'équipe seulement voient ces lignes). Équipe (admin) : identifiant
 * du paiement chez Chargily (providerRef, support) et, pour un retrait en cours, firstWithdrawal : le clipper n'a encore
 * aucun retrait validé (alerte de la prime de parrainage, qui suit le premier retrait validé : services/referrals.ts).
 */
export async function transactionViews(db: Db, rows: TxRow[], admin: boolean) {
  const docOf = await documentNumbers(rows.filter((t) => t.status === "Validé" && t.type !== "gain").map((t) => t.id));
  const waiting = admin ? [...new Set(rows.filter((t) => t.type === "retrait" && t.status === "En cours").map((t) => t.userId))] : [];
  const withdrew = new Set(waiting.length
    ? (await db.selectDistinct({ id: T.userId }).from(T).where(and(inArray(T.userId, waiting), eq(T.type, "retrait"), eq(T.status, "Validé")))).map((r) => r.id)
    : []);
  return rows.map((t) => ({
    id: t.id, ref: t.ref, userId: t.userId, type: t.type, label: t.label, amount: t.amount, fee: t.fee, status: t.status, method: t.method, payoutAccount: t.payoutAccount,
    date: day(t.createdAt), time: time(t.createdAt), availableAt: t.availableAt?.toISOString() ?? null,
    // Paiement en ligne : passerelle (« chargily ») ; son identifiant chez Chargily pour l'équipe seulement (support).
    provider: t.provider, ...(admin ? { providerRef: t.providerRef } : {}), document: docOf.get(t.id) ?? null,
    ...(admin && t.type === "retrait" && t.status === "En cours" ? { firstWithdrawal: !withdrew.has(t.userId) } : {}),
  }));
}

/** Opérations en cours de l'équipe (état) : retraits et recharges à traiter, quel que soit leur âge, les plus récentes d'abord. */
export async function pendingTransactions(db: Db) {
  return db.select().from(T).where(and(ne(T.type, "gain"), eq(T.status, "En cours"))).orderBy(desc(T.createdAt), desc(T.id));
}

// Ordre des pages : les opérations en cours d'abord (la file à traiter), puis les plus récentes.
const PENDING_FIRST = sql`(${T.status} = ${"En cours"}) desc`;
// Opérations placées avant celle-ci dans cet ordre, comparées en base à sa ligne (dates à la microseconde).
const before = (id: string) => sql`((${T.status} = ${"En cours"}), ${T.createdAt}, ${T.id}) > (select status = ${"En cours"}, created_at, id from ${T} where id = ${id})`;

export type TxListQuery = { type?: "retrait" | "recharge"; user?: string; at?: string; ids?: string[]; page?: number };

/**
 * Une page d'opérations pour l'équipe → { items, users, total, page, pageSize, type, at } : retraits et recharges (jamais
 * les gains), celles en cours d'abord, puis les plus récentes. Filtres : type, compte (user). Une page au-delà de la
 * dernière donne la dernière. at : la page qui contient cette opération, dans la liste de son type quand le type n'est
 * pas donné ; la réponse donne le type de la liste (type) et l'opération si elle y est (at, sinon null : page demandée).
 * ids : ces opérations seulement. users : leurs titulaires, tels que l'équipe reçoit les comptes (adminUserViews).
 */
export async function adminTransactionPage(q: TxListQuery) {
  const db = await getDb(), U = schema.users;
  let rows: TxRow[], total: number, page = 0, type = q.type ?? null, at: string | null = null;
  if (q.ids) {
    rows = await db.select().from(T).where(and(inArray(T.id, q.ids), ne(T.type, "gain"))).orderBy(PENDING_FIRST, desc(T.createdAt), desc(T.id));
    total = rows.length;
  } else {
    const [target] = q.at ? await db.select({ type: T.type, userId: T.userId }).from(T).where(and(eq(T.id, q.at), ne(T.type, "gain"))) : [];
    if (target && !type) type = target.type as "retrait" | "recharge";
    const where = and(ne(T.type, "gain"), type ? eq(T.type, type) : undefined, q.user ? eq(T.userId, q.user) : undefined);
    const [r] = await db.select({ n: sql<string>`count(*)` }).from(T).where(where);
    total = Number(r?.n ?? 0);
    if (q.at && target && target.type === type && (!q.user || target.userId === q.user)) {
      const [b] = await db.select({ n: sql<string>`count(*)` }).from(T).where(and(where, before(q.at)));
      page = Math.floor(Number(b?.n ?? 0) / TX_PAGE_SIZE);
      at = q.at;
    } else page = Math.min(Math.max(0, q.page ?? 0), Math.max(1, Math.ceil(total / TX_PAGE_SIZE)) - 1);
    rows = await db.select().from(T).where(where).orderBy(PENDING_FIRST, desc(T.createdAt), desc(T.id)).limit(TX_PAGE_SIZE).offset(page * TX_PAGE_SIZE);
  }
  const owners = [...new Set(rows.map((t) => t.userId))];
  return {
    items: await transactionViews(db, rows, true),
    users: owners.length ? await adminUserViews(db, await db.select().from(U).where(inArray(U.id, owners)).orderBy(desc(U.createdAt), desc(U.id))) : [],
    total, page, pageSize: TX_PAGE_SIZE, type, at,
  };
}
