// Clips de l'équipe, page par page (GET /api/admin/clips) et leurs compteurs dans l'état : mêmes réponses que
// lib/server/services/clip-pages.ts, sur les données du navigateur. Seule différence : l'historique jour par jour de chaque
// clip est inclus (p.history), comme dans le reste de la version autonome (le serveur l'envoie à part).
import { newestFirst, type PubRow, type Store } from "./db";
import { dailyGains, HIGH_RISK_SCORE, ownershipPayable, RISK_WINDOW_DAYS, utcDay } from "../../lib/server/rules";
import { CLIP_PAGE_SIZE } from "../../lib/server/validation";
import type { ClipListQuery } from "../../lib/server/services/clip-pages";
import { adminUserViews } from "./user-pages";

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

/**
 * Clip tel que l'interface le reçoit (publicationView du serveur). Équipe : score de risque, signaux, historique des
 * RISK_WINDOW_DAYS derniers jours (avec le gain de chaque jour) et propriété de la vidéo (ownershipToConfirm : à confirmer
 * par l'équipe). Renvoie la fonction de conversion (relevés lus une fois par requête).
 */
export function publicationViews(db: Store, admin: boolean) {
  const snapSince = Date.now() - 45 * 86_400_000, windowStart = utcDay(Date.now() - (RISK_WINDOW_DAYS - 1) * 86_400_000);
  const snapsOf = new Map<string, Store["snapshots"]>();
  if (admin) for (const x of db.snapshots) if (x.day >= utcDay(snapSince)) snapsOf.set(x.publicationId, [...(snapsOf.get(x.publicationId) ?? []), x]);
  const historyOf = (p: PubRow) => dailyGains(snapsOf.get(p.id) ?? [], p.createdAt >= snapSince ? utcDay(p.createdAt) : undefined)
    .filter((h) => h.day >= windowStart).map(({ day, views, likes, gain }) => ({ day, views, likes, gain }));
  return (p: PubRow) => ({
    id: p.id, userId: p.userId, campaign: p.campaignId, title: p.title, platform: p.platform, url: p.url, batch: p.batch, views: p.views, likes: p.likes,
    checkedAt: iso(p.checkedAt), status: p.status, reason: p.reason, paid: p.paid, date: day(p.createdAt),
    ...(admin ? {
      riskScore: p.riskScore, riskFlags: p.riskFlags, history: historyOf(p), duplicateOf: p.duplicateOf,
      ownership: p.ownership, ownershipNote: p.ownershipNote, ownershipCheckedAt: iso(p.ownershipCheckedAt), ownershipToConfirm: !ownershipPayable(p.ownership, true),
    } : {}),
  });
}

/** Compteurs de ces clips : par statut, et vues des clips validés (clipCounts du serveur). */
export function clipCounts(rows: PubRow[]) {
  const n = (status: string) => rows.filter((p) => p.status === status).length;
  const views = rows.reduce((s, p) => s + (p.status === "Validée" ? p.views : 0), 0);
  return { pending: n("En attente"), validated: n("Validée"), refused: n("Refusée"), total: rows.length, views };
}

/** Clips en attente sous le seuil de paiement de leur campagne : vues × tarif < seuil × 1 000 (pendingUnderThreshold). */
export function pendingUnderThreshold(db: Store) {
  const camp = new Map(db.campaigns.map((c) => [c.id, c]));
  return db.publications.filter((p) => {
    const c = camp.get(p.campaignId);
    return p.status === "En attente" && !!c && p.views * c.rate < c.minPayout * 1000;
  }).length;
}

/** Clips de chaque campagne : reçus, en attente, vues des clips validés (campaignClipStats). */
export function campaignClipStats(db: Store) {
  const stats = new Map<string, { total: number; pending: number; views: number }>();
  for (const p of db.publications) {
    const s = stats.get(p.campaignId) ?? { total: 0, pending: 0, views: 0 };
    s.total++;
    if (p.status === "En attente") s.pending++;
    if (p.status === "Validée") s.views += p.views;
    stats.set(p.campaignId, s);
  }
  return stats;
}
export const NO_CLIP_STATS = { total: 0, pending: 0, views: 0 };

/** Autres plateformes des mêmes envois que ces clips, absentes de la liste (batchSiblings). */
function batchSiblings(db: Store, rows: PubRow[]) {
  const batches = new Set(rows.flatMap((p) => (p.batch ? [p.batch] : []))), listed = new Set(rows.map((p) => p.id));
  return batches.size ? newestFirst(db.publications.filter((p) => p.batch !== null && batches.has(p.batch) && !listed.has(p.id))) : [];
}

/**
 * Clips envoyés à l'équipe avec l'état (adminWorkingSet) : ceux des recours, les clips validés à risque élevé des clippers
 * qui attendent un retrait, et les autres plateformes de leurs envois.
 */
export function adminWorkingSet(db: Store) {
  const appealed = new Set(db.appeals.map((a) => a.publicationId));
  const waiting = new Set(db.transactions.filter((t) => t.type === "retrait" && t.status === "En cours").map((t) => t.userId));
  const rows = newestFirst(db.publications.filter((p) => appealed.has(p.id) || (waiting.has(p.userId) && p.status === "Validée" && p.riskScore >= HIGH_RISK_SCORE)));
  return [...rows, ...batchSiblings(db, rows)];
}

/** Une page de clips pour l'équipe → { items, related, users, total, page, pageSize, counts } (adminClipPage du serveur). */
export function adminClipPage(db: Store, q: ClipListQuery) {
  const view = publicationViews(db, true);
  const scoped = q.ids ? db.publications : db.publications.filter((p) => (!q.user || p.userId === q.user) && (!q.campaign || p.campaignId === q.campaign));
  const counts = clipCounts(scoped);
  let items: PubRow[], total: number, page = 0;
  if (q.ids) {
    const wanted = new Set(q.ids);
    items = newestFirst(db.publications.filter((p) => wanted.has(p.id)));
    total = items.length;
  } else {
    // Les plus récents ; risque : score décroissant, puis les plus récents (tri stable).
    const recent = newestFirst(scoped.filter((p) => !q.status || p.status === q.status));
    const sorted = q.sort === "risk" ? recent.sort((a, b) => b.riskScore - a.riskScore) : recent;
    total = sorted.length;
    page = Math.min(Math.max(0, q.page ?? 0), Math.max(1, Math.ceil(total / CLIP_PAGE_SIZE)) - 1);
    items = sorted.slice(page * CLIP_PAGE_SIZE, (page + 1) * CLIP_PAGE_SIZE);
  }
  const related = batchSiblings(db, items), authorIds = new Set([...items, ...related].map((p) => p.userId));
  return { items: items.map(view), related: related.map(view), users: adminUserViews(db, newestFirst(db.users.filter((u) => authorIds.has(u.id)))), total, page, pageSize: CLIP_PAGE_SIZE, counts };
}
