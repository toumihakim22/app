// Clips de l'équipe, page par page (GET /api/admin/clips ; audit final, constat C3) : modération (statut, tri), fiche d'un
// clipper, fiche d'une campagne, ou clips demandés par leur identifiant (fiche ouverte par un lien). L'état (/api/state)
// n'envoie plus tous les clips à l'équipe : ils y pesaient 8,9 Mo à 20 000 clips, au-delà des 4,5 Mo qu'une réponse peut
// faire chez Vercel. Il envoie leurs compteurs (clipCounts, clipStats de chaque campagne) et les seuls clips dont ses pages
// ont besoin d'emblée (adminWorkingSet) ; chaque liste est demandée page par page à l'affichage (web/src/admin/01-commun.js).
// Même chose hors ligne (web/offline/state.ts).
import { and, desc, eq, gte, inArray, or, sql, type SQL } from "drizzle-orm";
import { getDb, schema, type Db } from "../db";
import type { PublicationStatus } from "../db/schema";
import { HIGH_RISK_SCORE } from "../rules";
import { CLIP_PAGE_SIZE } from "../validation";
import { isOwnershipPayable } from "./ownership";
import { adminUserViews } from "./user-pages";

export { CLIP_PAGE_SIZE };
type PublicationRow = typeof schema.publications.$inferSelect;
const day = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Clip tel que l'interface le reçoit. Équipe (admin) : score de risque, signaux et propriété de la vidéo en plus
 * (ownershipToConfirm : à confirmer par l'équipe avant validation ou paiement, isOwnershipPayable) ; son historique jour
 * par jour est envoyé à part (clipHistory, services/state.ts).
 */
export function publicationView(p: PublicationRow, admin: boolean) {
  return {
    id: p.id, userId: p.userId, campaign: p.campaignId, title: p.title, platform: p.platform, url: p.url, batch: p.batch, views: p.views, likes: p.likes,
    checkedAt: p.checkedAt?.toISOString() ?? null, status: p.status, reason: p.reason, paid: p.paid, date: day(p.createdAt),
    ...(admin ? {
      riskScore: p.riskScore, riskFlags: p.riskFlags, duplicateOf: p.duplicateOf,
      ownership: p.ownership, ownershipNote: p.ownershipNote, ownershipCheckedAt: p.ownershipCheckedAt?.toISOString() ?? null, ownershipToConfirm: !isOwnershipPayable(p.ownership),
    } : {}),
  };
}

/** Compteurs des clips d'une portée (tous, ceux d'un clipper ou d'une campagne) : par statut, et vues des clips validés. */
export async function clipCounts(db: Db, scope?: SQL) {
  const P = schema.publications;
  const [r] = await db.select({
    pending: sql<string>`count(*) filter (where ${P.status} = 'En attente')`,
    validated: sql<string>`count(*) filter (where ${P.status} = 'Validée')`,
    refused: sql<string>`count(*) filter (where ${P.status} = 'Refusée')`,
    total: sql<string>`count(*)`,
    views: sql<string>`coalesce(sum(${P.views}) filter (where ${P.status} = 'Validée'), 0)`,
  }).from(P).where(scope);
  return { pending: Number(r?.pending ?? 0), validated: Number(r?.validated ?? 0), refused: Number(r?.refused ?? 0), total: Number(r?.total ?? 0), views: Number(r?.views ?? 0) };
}

/**
 * Clips en attente sous le seuil de paiement de leur campagne (vue d'ensemble) : vues × tarif < seuil × 1 000, la règle
 * de belowMin (web/src/ui.js) en nombres entiers ; ils ne rapporteraient rien s'ils étaient validés maintenant.
 */
export async function pendingUnderThreshold(db: Db) {
  const P = schema.publications, C = schema.campaigns;
  const [r] = await db.select({ n: sql<string>`count(*)` }).from(P).innerJoin(C, eq(C.id, P.campaignId))
    .where(and(eq(P.status, "En attente"), sql`${P.views}::bigint * ${C.rate} < ${C.minPayout}::bigint * 1000`));
  return Number(r?.n ?? 0);
}

/** Clips de chaque campagne (fiche d'examen d'une campagne, fiche d'une agence) : reçus, en attente, vues des clips validés. */
export async function campaignClipStats(db: Db) {
  const P = schema.publications;
  const rows = await db.select({
    id: P.campaignId, total: sql<string>`count(*)`, pending: sql<string>`count(*) filter (where ${P.status} = 'En attente')`,
    views: sql<string>`coalesce(sum(${P.views}) filter (where ${P.status} = 'Validée'), 0)`,
  }).from(P).groupBy(P.campaignId);
  return new Map(rows.map((r) => [r.id, { total: Number(r.total), pending: Number(r.pending), views: Number(r.views) }]));
}
export const NO_CLIP_STATS = { total: 0, pending: 0, views: 0 };

/**
 * Autres plateformes des mêmes envois (même lot) que ces clips, absentes de la liste : leur gain compte dans le plafond
 * par clip (otherLinksPaid, web/src/ui.js) et la liste les cite (« Aussi publié sur »).
 */
async function batchSiblings(db: Db, rows: PublicationRow[]) {
  const P = schema.publications;
  const batches = [...new Set(rows.flatMap((p) => (p.batch ? [p.batch] : [])))];
  if (!batches.length) return [];
  const listed = new Set(rows.map((p) => p.id));
  return (await db.select().from(P).where(inArray(P.batch, batches)).orderBy(desc(P.createdAt), desc(P.id))).filter((p) => !listed.has(p.id));
}

/**
 * Clips envoyés à l'équipe avec l'état : ceux des recours (onglet Recours, fiche d'un recours), les clips validés à
 * risque élevé des clippers qui attendent un retrait (alertes du retrait, withdrawalRisks de lib/server/rules.ts), et les
 * autres plateformes de leurs envois. Leur nombre suit celui des recours et des retraits en cours, pas celui des clips.
 */
export async function adminWorkingSet(db: Db, appealClipIds: string[]) {
  const P = schema.publications, T = schema.transactions;
  const waiting = db.select({ id: T.userId }).from(T).where(and(eq(T.type, "retrait"), eq(T.status, "En cours")));
  const rows = await db.select().from(P).where(or(
    appealClipIds.length ? inArray(P.id, appealClipIds) : undefined,
    and(inArray(P.userId, waiting), eq(P.status, "Validée"), gte(P.riskScore, HIGH_RISK_SCORE)),
  )).orderBy(desc(P.createdAt), desc(P.id));
  return [...rows, ...(await batchSiblings(db, rows))];
}

export type ClipListQuery = { status?: PublicationStatus; sort?: "recent" | "risk"; user?: string; campaign?: string; ids?: string[]; page?: number };
const COUNT_OF: Record<PublicationStatus, "pending" | "validated" | "refused"> = { "En attente": "pending", "Validée": "validated", "Refusée": "refused" };

/**
 * Une page de clips pour l'équipe → { items, related, users, total, page, pageSize, counts }.
 * Filtres : statut, clipper (user) ou campagne ; counts : compteurs de cette portée, tous statuts confondus ; total : clips
 * qui répondent aux filtres. Tri : les plus récents, ou le risque le plus élevé (score décroissant, puis les plus récents).
 * Une page au-delà de la dernière donne la dernière. ids : ces clips seulement, quel que soit leur statut (counts : tous
 * les clips). related : les autres plateformes de leurs envois, absentes de la page ; users : leurs auteurs (comptes vus
 * par l'équipe, adminUserViews), que l'état n'envoie plus tous.
 */
export async function adminClipPage(q: ClipListQuery) {
  const db = await getDb();
  const P = schema.publications, view = (p: PublicationRow) => publicationView(p, true);
  const scope = q.ids ? undefined : and(q.user ? eq(P.userId, q.user) : undefined, q.campaign ? eq(P.campaignId, q.campaign) : undefined);
  const counts = await clipCounts(db, scope);
  let items: PublicationRow[], total: number, page = 0;
  if (q.ids) {
    items = await db.select().from(P).where(inArray(P.id, q.ids)).orderBy(desc(P.createdAt), desc(P.id));
    total = items.length;
  } else {
    total = q.status ? counts[COUNT_OF[q.status]] : counts.total;
    page = Math.min(Math.max(0, q.page ?? 0), Math.max(1, Math.ceil(total / CLIP_PAGE_SIZE)) - 1);
    const order = q.sort === "risk" ? [desc(P.riskScore), desc(P.createdAt), desc(P.id)] : [desc(P.createdAt), desc(P.id)];
    items = await db.select().from(P).where(and(scope, q.status ? eq(P.status, q.status) : undefined))
      .orderBy(...order).limit(CLIP_PAGE_SIZE).offset(page * CLIP_PAGE_SIZE);
  }
  const related = await batchSiblings(db, items), authorIds = [...new Set([...items, ...related].map((p) => p.userId))];
  const authors = authorIds.length ? await db.select().from(schema.users).where(inArray(schema.users.id, authorIds)).orderBy(desc(schema.users.createdAt), desc(schema.users.id)) : [];
  return { items: items.map(view), related: related.map(view), users: await adminUserViews(db, authors), total, page, pageSize: CLIP_PAGE_SIZE, counts };
}
