// Comptes de l'équipe, page par page (GET /api/admin/users) et leurs compteurs dans l'état : mêmes réponses que
// lib/server/services/user-pages.ts, sur les données du navigateur.
import { newestFirst, type SocialRow, type Store, type UserRow } from "./db";
import { balances } from "./services";
import { PLATFORMS } from "../../lib/server/gradients";
import { USER_PAGE_SIZE } from "../../lib/server/validation";
import { CLIPPER_REVIEW_STATUSES, clipperReviewStatus, type ClipperReviewStatus } from "../../lib/server/clipper-review";
import type { UserListQuery } from "../../lib/server/services/user-pages";

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** verified : le badge bleu de vérification (agences). */
export function publicUser(u: UserRow) {
  return {
    id: u.id, role: u.role, name: u.name, avatar: u.avatar, verified: u.verification === "verified", country: u.country, status: u.status, level: u.level,
    joined: day(u.createdAt), handle: u.handles.tiktok || u.handles.instagram || u.handles.youtube || u.handles.facebook || "",
  };
}

/** emailVerified : adresse confirmée (code à l'inscription, ou fournisseur Google, Apple, Discord). referralCode, referredBy : parrainage. */
export function fullUser(u: UserRow) {
  return {
    ...publicUser(u), email: u.email, contact: u.contact, credit: u.credit, bio: u.bio, handles: u.handles, payoutMethod: u.payoutMethod, payoutAccount: u.payoutAccount,
    cover: u.cover, verification: u.role === "clipper" && u.anonymizedAt === null ? clipperReviewStatus(u.verification) : u.verification, verificationNote: u.verificationNote, locale: u.locale, emailVerified: true,
    referralCode: u.referralCode, referredBy: u.referredBy,
    // Suppression des comptes : réservée au serveur (aucune demande ni suppression dans cette version).
    deletionRequestedAt: u.deletionRequestedAt === null ? null : new Date(u.deletionRequestedAt).toISOString(),
    anonymizedAt: u.anonymizedAt === null ? null : new Date(u.anonymizedAt).toISOString(),
  };
}

/** Compte social tel que l'app le reçoit (socialView, lib/server/services/social.ts). */
export const socialView = (a: SocialRow) => ({
  id: a.id, platform: a.platform, handle: a.handle, code: a.code, status: a.status,
  verifiedAt: a.verifiedAt === null ? null : new Date(a.verifiedAt).toISOString(), checkedAt: a.checkedAt === null ? null : new Date(a.checkedAt).toISOString(),
});
/** Comptes sociaux d'un clipper, dans l'ordre des plateformes. */
export const socialOf = (db: Store, id: string) => db.social.filter((a) => a.userId === id).sort((a, b) => PLATFORMS.indexOf(a.platform) - PLATFORMS.indexOf(b.platform)).map(socialView);

/** Réponse du clipper à une demande d'informations, si c'est la dernière étape de son examen : sa date ISO (lastAnswers). */
function lastAnswer(db: Store, userId: string) {
  const last = db.clipperReviews.filter((r) => r.userId === userId).at(-1);
  return last?.kind === "reponse" ? new Date(last.createdAt).toISOString() : null;
}

/** Comptes tels que l'équipe les reçoit (adminUserViews du serveur) : soldes, comptes sociaux, filleuls et dernière réponse d'un clipper. */
export function adminUserViews(db: Store, rows: UserRow[]) {
  const referralsOf = new Map<string, number>();
  for (const u of db.users) if (u.referredBy) referralsOf.set(u.referredBy, (referralsOf.get(u.referredBy) ?? 0) + 1);
  return rows.map((u) => ({
    ...fullUser(u),
    ...(u.role === "clipper" ? { ...balances(db, u.id), socialAccounts: socialOf(db, u.id), referrals: referralsOf.get(u.id) ?? 0, verificationAnsweredAt: lastAnswer(db, u.id) } : {}),
  }));
}

/** Statut d'examen d'un clipper encore actif (comptes supprimés exclus), ou null. */
const reviewOf = (u: UserRow): ClipperReviewStatus | null => (u.role === "clipper" && u.anonymizedAt === null ? clipperReviewStatus(u.verification) : null);

/** Nombre de comptes par rôle, de clippers suspendus et de suppressions demandées (userCounts). */
export function userCounts(db: Store) {
  const n = (role: string) => db.users.filter((u) => u.role === role).length;
  return {
    total: db.users.length, clippers: n("clipper"), agencies: n("agence"), admins: n("admin"), suspendedClippers: db.users.filter((u) => u.role === "clipper" && u.status === "Suspendu").length,
    deletionRequests: db.users.filter((u) => u.deletionRequestedAt !== null && u.anonymizedAt === null).length,
    clipperReviews: Object.fromEntries(CLIPPER_REVIEW_STATUSES.map((st) => [st, db.users.filter((u) => reviewOf(u) === st).length])) as Record<ClipperReviewStatus, number>,
  };
}

/** Parrains de ces comptes absents de la liste (referrersOf). */
function referrersOf(db: Store, rows: UserRow[]) {
  const listed = new Set(rows.map((u) => u.id)), missing = new Set(rows.flatMap((u) => (u.referredBy && !listed.has(u.referredBy) ? [u.referredBy] : [])));
  return newestFirst(db.users.filter((u) => missing.has(u.id)));
}

/** Comptes envoyés à l'équipe avec l'état (adminUserWorkingSet) : agences, admins, comptes nommés par ses données, parrains. */
export function adminUserWorkingSet(db: Store, ids: string[]) {
  const wanted = new Set(ids.filter(Boolean));
  const rows = newestFirst(db.users.filter((u) => u.role === "agence" || u.role === "admin" || wanted.has(u.id)));
  return [...rows, ...referrersOf(db, rows)];
}

/** Une page de comptes pour l'équipe → { items, related, total, page, pageSize } (adminUserPage du serveur). */
export function adminUserPage(db: Store, q: UserListQuery) {
  let rows: UserRow[], total: number, page = 0;
  if (q.ids) {
    const wanted = new Set(q.ids);
    rows = newestFirst(db.users.filter((u) => wanted.has(u.id)));
    total = rows.length;
  } else {
    const text = q.q ? q.q.toLowerCase() : "", countries = new Set(q.countries ?? []);
    const found = (u: UserRow) => (!text && !countries.size) || [u.name, u.email, u.country].some((x) => text && String(x || "").toLowerCase().includes(text)) || countries.has(u.country);
    const list = newestFirst(db.users.filter((u) => (!q.role || u.role === q.role) && (!q.status || u.status === q.status) && (!q.verification || reviewOf(u) === q.verification) && found(u)));
    total = list.length;
    page = Math.min(Math.max(0, q.page ?? 0), Math.max(1, Math.ceil(total / USER_PAGE_SIZE)) - 1);
    rows = list.slice(page * USER_PAGE_SIZE, (page + 1) * USER_PAGE_SIZE);
  }
  return { items: adminUserViews(db, rows), related: adminUserViews(db, referrersOf(db, rows)), total, page, pageSize: USER_PAGE_SIZE };
}
