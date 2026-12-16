// Comptes de l'équipe, page par page (GET /api/admin/users ; audit final, constat C3) : liste des utilisateurs (rôle,
// statut, recherche), fiche d'un compte ouverte par un lien, ou comptes demandés par leur identifiant. L'état
// (/api/state) n'envoie plus tous les comptes à l'équipe : ils y pesaient 1,6 Mo à 2 000 comptes, et leur poids suivait
// le nombre d'inscrits. Il envoie leurs compteurs (userCounts) et les seuls comptes dont ses pages ont besoin d'emblée
// (adminUserWorkingSet) ; les pages de clips apportent leurs auteurs (services/clip-pages.ts). Même chose hors ligne
// (web/offline/user-pages.ts).
import { and, desc, eq, ilike, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { getDb, schema, type Db } from "../db";
import { PLATFORMS } from "../gradients";
import { getSettings } from "../settings";
import { USER_PAGE_SIZE } from "../validation";
import { teamCan } from "../team";
import { clipperReviewStatus, type ClipperReviewStatus } from "../clipper-review";
import { clipperReviewCounts, lastAnswers } from "./clipper-review";
import { deletionBlockers } from "./deletion";
import { balancesOf } from "./money";
import { socialView } from "./social";

export { USER_PAGE_SIZE };
type UserRow = typeof schema.users.$inferSelect;
const day = (d: Date) => d.toISOString().slice(0, 10);

/** Ce que tout utilisateur visible peut voir d'un autre : photo et badge bleu (agence vérifiée) compris. */
export function publicUser(u: UserRow) {
  return {
    id: u.id, role: u.role, name: u.name, country: u.country, status: u.status, level: u.level, joined: day(u.createdAt),
    handle: u.handles.tiktok || u.handles.instagram || u.handles.youtube || u.handles.facebook || "", avatar: u.avatar, verified: u.verification === "verified",
  };
}

/**
 * Profil complet (soi-même ; tous les comptes pour l'admin). emailVerified : l'adresse a été vérifiée à l'inscription (code ou fournisseur).
 * referralCode : code de parrainage d'un clipper ; referredBy : identifiant de son parrain (l'admin affiche « Parrainé par »).
 * deletionRequestedAt : suppression demandée par le titulaire ; anonymizedAt : compte supprimé par l'équipe (services/deletion.ts).
 * verification : badge d'une agence, ou statut de l'examen du profil d'un clipper (clipperReviewStatus) ;
 * verificationNote : motif d'un refus ou informations demandées.
 */
export function fullUser(u: UserRow) {
  return {
    ...publicUser(u), email: u.email, contact: u.contact, credit: u.credit, bio: u.bio, handles: u.handles, payoutMethod: u.payoutMethod, payoutAccount: u.payoutAccount,
    cover: u.cover, verification: u.role === "clipper" && !u.anonymizedAt ? clipperReviewStatus(u.verification) : u.verification, verificationNote: u.verificationNote, locale: u.locale, emailVerified: true,
    referralCode: u.referralCode, referredBy: u.referredBy,
    deletionRequestedAt: u.deletionRequestedAt?.toISOString() ?? null, anonymizedAt: u.anonymizedAt?.toISOString() ?? null,
  };
}

/** Suppression demandée par le titulaire, pas encore faite : l'équipe doit la traiter. */
const deletionPending = (u: UserRow) => !!u.deletionRequestedAt && !u.anonymizedAt;

/**
 * Comptes tels que l'équipe les reçoit : profil complet ; pour un clipper, ses soldes (une requête pour tous), ses comptes
 * sociaux dans l'ordre des plateformes, son nombre de filleuls (referrals, fiche du compte) et la date de sa réponse à
 * une demande d'informations quand elle est la dernière étape de son examen (verificationAnsweredAt) ; pour un compte dont
 * la suppression est demandée, ce qui l'empêche encore (deletionBlockers : quelques comptes à la fois).
 */
export async function adminUserViews(db: Db, rows: UserRow[]) {
  const U = schema.users, SA = schema.socialAccounts;
  const clipperIds = rows.filter((u) => u.role === "clipper").map((u) => u.id);
  const balanceOf = await balancesOf(db, clipperIds);
  const socialOf = new Map<string, (typeof SA.$inferSelect)[]>();
  for (const a of clipperIds.length ? await db.select().from(SA).where(inArray(SA.userId, clipperIds)) : []) socialOf.set(a.userId, [...(socialOf.get(a.userId) ?? []), a]);
  const referred = clipperIds.length
    ? await db.select({ id: U.referredBy, n: sql<string>`count(*)` }).from(U).where(inArray(U.referredBy, clipperIds)).groupBy(U.referredBy)
    : [];
  const referralsOf = new Map(referred.map((r) => [r.id, Number(r.n)]));
  const answeredOf = await lastAnswers(db, clipperIds);
  const pending = rows.filter(deletionPending), settings = pending.length ? await getSettings() : null;
  const blockersOf = new Map(settings ? await Promise.all(pending.map(async (u) => [u.id, await deletionBlockers(db, u, settings)] as const)) : []);
  return rows.map((u) => ({
    ...fullUser(u), ...(balanceOf.get(u.id) ?? {}),
    ...(u.role === "clipper" ? {
      socialAccounts: (socialOf.get(u.id) ?? []).sort((a, b) => PLATFORMS.indexOf(a.platform) - PLATFORMS.indexOf(b.platform)).map(socialView),
      referrals: referralsOf.get(u.id) ?? 0,
      verificationAnsweredAt: answeredOf.get(u.id) ?? null,
    } : {}),
    ...(blockersOf.has(u.id) ? { deletionBlockers: blockersOf.get(u.id) } : {}),
  }));
}

type TeamUserView = Awaited<ReturnType<typeof adminUserViews>>[number];
/** Ce qu'un membre limité de l'équipe garde d'un compte hors de ses domaines (teamUserView) : son profil, ses comptes sociaux. */
const LIMITED_FIELDS = ["id", "role", "name", "country", "status", "level", "joined", "handle", "avatar", "verified", "anonymizedAt", "socialAccounts"] as const;

/**
 * Compte vu par un membre de l'équipe (droits : lib/server/team.ts). Profil complet (email, contact, moyen de retrait,
 * soldes, crédit, parrainage, suppression demandée) pour l'accès complet et les domaines Utilisateurs ou Paiements et
 * finances, et pour une agence avec le domaine Campagnes (sa fiche d'examen montre son contact et son crédit) ; sinon
 * profil et comptes sociaux seulement (LIMITED_FIELDS, liste fermée : un nouveau champ n'est pas envoyé sans y être ajouté).
 */
export function teamUserView(view: TeamUserView, rights: readonly string[] | null | undefined): Partial<TeamUserView> & Pick<TeamUserView, "id" | "role" | "name"> {
  if (teamCan(rights, "comptes", "argent") || (view.role === "agence" && teamCan(rights, "campagnes"))) return view;
  return Object.fromEntries(LIMITED_FIELDS.flatMap((k) => (k in view ? [[k, view[k as keyof TeamUserView]]] : []))) as Partial<TeamUserView> & Pick<TeamUserView, "id" | "role" | "name">;
}

/**
 * Nombre de comptes par rôle, de clippers suspendus et de suppressions demandées à traiter (vue d'ensemble, onglets de la
 * liste des utilisateurs), et de clippers par statut d'examen (clipperReviews, page « Vérification des clippers »).
 */
export async function userCounts(db: Db) {
  const U = schema.users;
  const [r] = await db.select({
    total: sql<string>`count(*)`,
    clippers: sql<string>`count(*) filter (where ${U.role} = 'clipper')`,
    agencies: sql<string>`count(*) filter (where ${U.role} = 'agence')`,
    admins: sql<string>`count(*) filter (where ${U.role} = 'admin')`,
    suspendedClippers: sql<string>`count(*) filter (where ${U.role} = 'clipper' and ${U.status} = 'Suspendu')`,
    deletionRequests: sql<string>`count(*) filter (where ${U.deletionRequestedAt} is not null and ${U.anonymizedAt} is null)`,
  }).from(U);
  return {
    total: Number(r?.total ?? 0), clippers: Number(r?.clippers ?? 0), agencies: Number(r?.agencies ?? 0), admins: Number(r?.admins ?? 0),
    suspendedClippers: Number(r?.suspendedClippers ?? 0), deletionRequests: Number(r?.deletionRequests ?? 0),
    clipperReviews: await clipperReviewCounts(db),
  };
}

/** Parrains de ces comptes absents de la liste (« Parrainé par », alerte de parrainage d'un retrait). */
async function referrersOf(db: Db, rows: UserRow[]) {
  const U = schema.users, listed = new Set(rows.map((u) => u.id));
  const missing = [...new Set(rows.flatMap((u) => (u.referredBy && !listed.has(u.referredBy) ? [u.referredBy] : [])))];
  return missing.length ? await db.select().from(U).where(inArray(U.id, missing)).orderBy(desc(U.createdAt), desc(U.id)) : [];
}

/**
 * Comptes envoyés à l'équipe avec l'état : toutes les agences (campagnes, badges, Finances) et tous les admins, les
 * comptes dont la suppression est demandée (Utilisateurs ; deletions : faux pour un membre sans ce domaine), les comptes
 * que ses autres données nomment (ids : opérations, recours, clips, conversations, classement), et leurs parrains. Leur
 * nombre suit celui des agences et des opérations en cours, pas celui des inscrits.
 */
export async function adminUserWorkingSet(db: Db, ids: string[], { deletions = true } = {}) {
  const U = schema.users, wanted = [...new Set(ids.filter(Boolean))];
  const rows = await db.select().from(U)
    .where(or(inArray(U.role, ["agence", "admin"]), deletions ? and(isNotNull(U.deletionRequestedAt), isNull(U.anonymizedAt)) : undefined, wanted.length ? inArray(U.id, wanted) : undefined))
    .orderBy(desc(U.createdAt), desc(U.id));
  return [...rows, ...(await referrersOf(db, rows))];
}

export type UserListQuery = { role?: "clipper" | "agence" | "admin"; status?: "Actif" | "Suspendu"; verification?: ClipperReviewStatus; q?: string; countries?: string[]; ids?: string[]; page?: number };
// Recherche : le texte tel quel (% et _ ne sont pas des jokers).
const likeOf = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * Une page de comptes pour l'équipe → { items, related, total, page, pageSize }, du plus récent au plus ancien.
 * Filtres : rôle, statut, recherche q dans le nom, l'email et le pays (countries : pays dont le nom traduit dans la langue
 * de l'interface contient la recherche, « Algeria » → Algérie). Une page au-delà de la dernière donne la dernière.
 * verification : les clippers de ce statut d'examen, comptes supprimés exclus (« pending » compte aussi « none »).
 * ids : ces comptes seulement. related : les parrains des comptes de la page.
 */
export async function adminUserPage(q: UserListQuery) {
  const db = await getDb(), U = schema.users;
  let rows: UserRow[], total: number, page = 0;
  if (q.ids) {
    rows = await db.select().from(U).where(inArray(U.id, q.ids)).orderBy(desc(U.createdAt), desc(U.id));
    total = rows.length;
  } else {
    const like = q.q ? likeOf(q.q) : null, countries = q.countries ?? [];
    const review = q.verification
      ? and(eq(U.role, "clipper"), isNull(U.anonymizedAt), q.verification === "pending" ? inArray(U.verification, ["pending", "none"]) : eq(U.verification, q.verification))
      : undefined;
    const where = and(
      q.role ? eq(U.role, q.role) : undefined,
      q.status ? eq(U.status, q.status) : undefined,
      review,
      like || countries.length
        ? or(...(like ? [ilike(U.name, like), ilike(U.email, like), ilike(U.country, like)] : []), countries.length ? inArray(U.country, countries) : undefined)
        : undefined,
    );
    const [r] = await db.select({ n: sql<string>`count(*)` }).from(U).where(where);
    total = Number(r?.n ?? 0);
    page = Math.min(Math.max(0, q.page ?? 0), Math.max(1, Math.ceil(total / USER_PAGE_SIZE)) - 1);
    rows = await db.select().from(U).where(where).orderBy(desc(U.createdAt), desc(U.id)).limit(USER_PAGE_SIZE).offset(page * USER_PAGE_SIZE);
  }
  return { items: await adminUserViews(db, rows), related: await adminUserViews(db, await referrersOf(db, rows)), total, page, pageSize: USER_PAGE_SIZE };
}
