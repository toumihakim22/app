// Journal d'audit, page par page (GET /api/admin/audit ; mission globale, phase 3 D) : opérations sensibles de la plus
// récente à la plus ancienne, filtrées par famille (AUDIT_GROUPS), auteur ou élément visé. Chaque opération est donnée avec
// le nom et le rôle de son auteur et le nom de l'élément visé tels qu'ils sont aujourd'hui (null quand il a été supprimé :
// details garde le titre ou la référence notés au moment de l'opération), et son adresse dans l'administration.
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "../db";
import type { AuditTarget } from "../db/schema";
import { AUDIT_GROUPS, AUDIT_PAGE_SIZE, type AuditGroup } from "../audit";
import { link } from "../links";

export type AuditListQuery = { group?: AuditGroup; actor?: string; target?: string; page?: number };
type Row = typeof schema.auditLog.$inferSelect;
const A = schema.auditLog;

/** Nom actuel des éléments visés par ces opérations, par type puis identifiant (une requête par type présent). */
async function targetNames(rows: Row[]) {
  const db = await getDb(), ids = (type: AuditTarget) => [...new Set(rows.filter((r) => r.targetType === type).map((r) => r.targetId))];
  const names = new Map<string, string>(), key = (type: string, id: string) => `${type}:${id}`;
  const clips = ids("clip"), appeals = ids("recours"), campaigns = ids("campagne"), txs = ids("transaction"), users = ids("compte");
  const P = schema.publications, R = schema.appeals, C = schema.campaigns, T = schema.transactions, U = schema.users;
  if (clips.length) for (const p of await db.select({ id: P.id, title: P.title }).from(P).where(inArray(P.id, clips))) names.set(key("clip", p.id), p.title);
  if (appeals.length) {
    for (const a of await db.select({ id: R.id, title: P.title }).from(R).innerJoin(P, eq(P.id, R.publicationId)).where(inArray(R.id, appeals))) names.set(key("recours", a.id), a.title);
  }
  if (campaigns.length) for (const c of await db.select({ id: C.id, title: C.title }).from(C).where(inArray(C.id, campaigns))) names.set(key("campagne", c.id), c.title);
  if (txs.length) for (const t of await db.select({ id: T.id, ref: T.ref }).from(T).where(inArray(T.id, txs))) names.set(key("transaction", t.id), t.ref);
  if (users.length) for (const u of await db.select({ id: U.id, name: U.name }).from(U).where(inArray(U.id, users))) names.set(key("compte", u.id), u.name);
  return (r: Row) => names.get(key(r.targetType, r.targetId)) ?? null;
}

/** Adresse de l'élément visé dans l'administration (null : supprimé, ou sans page). */
function targetLink(r: Row, exists: boolean): string | null {
  switch (r.targetType) {
    case "clip": return exists ? link.adminClip(r.targetId) : null;
    case "recours": return exists ? link.adminAppeal(r.targetId) : null;
    case "campagne": return exists ? link.adminCampaign(r.targetId) : null;
    case "transaction": return exists ? link.adminPayment(r.targetId) : null;
    // Décision sur le profil d'un clipper : sa page « Vérification des clippers » (historique de l'examen).
    case "compte": return exists ? (r.action.startsWith("clipper.") ? link.adminClipperReview(r.targetId) : link.adminUser(r.targetId)) : null;
    case "reglages": return "#/admin/parametres";
    case "registre": return "#/admin/finances";
    default: return null;
  }
}

/**
 * Une page du journal → { items, total, page, pageSize } : opérations de la plus récente à la plus ancienne (50 par page),
 * filtrées par famille (group), auteur (actor) ou élément visé (target : son identifiant). Une page au-delà de la dernière
 * donne la dernière. Chaque opération : date (ISO), action, auteur { id, name, role } (null : script sur le serveur ;
 * name null : compte supprimé), élément visé { type, id, name, link }, motif et détails.
 */
export async function auditPage(q: AuditListQuery) {
  const db = await getDb(), U = schema.users;
  const where = and(
    q.group ? inArray(A.action, [...AUDIT_GROUPS[q.group]]) : undefined,
    q.actor ? eq(A.actorId, q.actor) : undefined,
    q.target ? eq(A.targetId, q.target) : undefined,
  );
  const [r] = await db.select({ n: sql<string>`count(*)` }).from(A).where(where);
  const total = Number(r?.n ?? 0);
  const page = Math.min(Math.max(0, q.page ?? 0), Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE)) - 1);
  const rows = await db.select().from(A).where(where).orderBy(desc(A.at), desc(A.id)).limit(AUDIT_PAGE_SIZE).offset(page * AUDIT_PAGE_SIZE);
  const actorIds = [...new Set(rows.map((x) => x.actorId).filter((x): x is string => !!x))];
  const actors = new Map((actorIds.length ? await db.select({ id: U.id, name: U.name, role: U.role }).from(U).where(inArray(U.id, actorIds)) : []).map((u) => [u.id, u]));
  const nameOf = await targetNames(rows);
  return {
    items: rows.map((x) => {
      const actor = x.actorId ? actors.get(x.actorId) : null, name = nameOf(x);
      return {
        id: x.id, at: x.at.toISOString(), action: x.action,
        actor: x.actorId ? { id: x.actorId, name: actor?.name ?? null, role: actor?.role ?? null } : null,
        target: { type: x.targetType, id: x.targetId, name, link: targetLink(x, name !== null) },
        reason: x.reason, details: x.details ?? {},
      };
    }),
    total, page, pageSize: AUDIT_PAGE_SIZE,
  };
}
