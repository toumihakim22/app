// Vérification des clippers par l'équipe (règles : lib/server/clipper-review.ts). Décision de l'équipe (domaine
// Utilisateurs : POST /api/admin/clippers/<id>/verification), réponse du clipper à une demande d'informations
// (POST /api/me/verification), historique (table clipper_reviews) et compteurs. L'examen ne touche jamais à l'activité
// du clipper ni à son argent : ni campagne, ni clip, ni solde, ni retrait ne dépend de son statut.
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { getDb, schema, type Db } from "../db";
import type { User } from "../auth";
import {
  CLIPPER_ANSWER_CLOSED, CLIPPER_DECISION_AUDIT, CLIPPER_ONLY, clipperAnsweredText, clipperDecisionActivity, clipperDecisionError,
  clipperDecisionNotice, clipperReviewStatus, type ClipperDecision, type ClipperReviewStatus,
} from "../clipper-review";
import { audit, logActivity, notify, notifyTeam, type Tx } from "../events";
import { badRequest, notFound } from "../http";
import { newId } from "../ids";
import { link } from "../links";
import { deleteMedia, storeImage } from "../media";

const U = schema.users, R = schema.clipperReviews;

/** Une étape de l'historique ; authorName : pour l'équipe seulement (le clipper voit « l'équipe »). */
export type ClipperReviewEvent = { id: string; kind: "decision" | "reponse"; status: ClipperReviewStatus; message: string | null; files: string[]; at: string; authorName?: string | null };

/** Historique de l'examen d'un clipper, du plus ancien au plus récent. withAuthors : nom de l'auteur (équipe). */
export async function clipperReviewHistory(db: Tx, userId: string, { withAuthors = false } = {}): Promise<ClipperReviewEvent[]> {
  const rows = await db.select({ r: R, authorName: U.name }).from(R).leftJoin(U, eq(U.id, R.authorId)).where(eq(R.userId, userId)).orderBy(asc(R.createdAt), asc(R.id));
  return rows.map(({ r, authorName }) => ({
    id: r.id, kind: r.kind, status: clipperReviewStatus(r.status), message: r.message, files: r.files, at: r.createdAt.toISOString(),
    ...(withAuthors ? { authorName } : {}),
  }));
}

/** Fiche d'examen d'un clipper pour l'équipe (GET /api/admin/clippers/<id>/verification) : statut, note en cours, historique. */
export async function clipperReviewFor(id: string) {
  const db = await getDb();
  const [u] = await db.select().from(U).where(eq(U.id, id));
  if (!u || u.anonymizedAt) throw notFound("Utilisateur introuvable");
  if (u.role !== "clipper") throw badRequest(CLIPPER_ONLY);
  return { status: clipperReviewStatus(u.verification), note: u.verificationNote, history: await clipperReviewHistory(db, u.id, { withAuthors: true }) };
}

/**
 * Décision de l'équipe sur le profil d'un clipper : « en cours d'examen », « vérifié », « refusé » (motif obligatoire) ou
 * « informations complémentaires demandées » (ce qui est demandé, obligatoire ; une nouvelle demande reste possible).
 * Dans une même transaction : statut, étape de l'historique, notification du clipper (sauf « en cours d'examen »),
 * journal d'activité et journal d'audit (avant, après, motif).
 */
export async function decideClipperReview(admin: User, id: string, next: ClipperDecision, message?: string) {
  const note = message?.trim() ?? "";
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [u] = await tx.select().from(U).where(eq(U.id, id)).for("update");
    if (!u || u.anonymizedAt) throw notFound("Utilisateur introuvable");
    if (u.role !== "clipper") throw badRequest(CLIPPER_ONLY);
    const before = clipperReviewStatus(u.verification);
    const error = clipperDecisionError(before, next, note);
    if (error) throw badRequest(error);
    await tx.update(U).set({ verification: next, verificationNote: next === "rejected" || next === "info" ? note : null }).where(eq(U.id, u.id));
    await tx.insert(R).values({ id: newId(), userId: u.id, authorId: admin.id, kind: "decision", status: next, message: note || null });
    const notice = clipperDecisionNotice(next, note);
    if (notice) await notify(tx, u.id, notice.icon, notice.text, link.clipperVerification());
    await logActivity(tx, "🪪", clipperDecisionActivity(next, u.name, admin.name));
    await audit(tx, admin, CLIPPER_DECISION_AUDIT[next], { type: "compte", id: u.id }, { reason: note || null, details: { before, after: next } });
  });
}

/**
 * Réponse du clipper à une demande d'informations : texte et justificatifs (images privées, rangées dans la table media
 * et servies au seul clipper et à l'équipe). Le profil repasse « en attente d'examen » et l'équipe (domaine
 * Utilisateurs) est prévenue. Refusée sans demande en cours.
 */
export async function answerClipperReview(user: User, message: string, files: string[]) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [me] = await tx.select().from(U).where(eq(U.id, user.id)).for("update");
    if (me.role !== "clipper") throw badRequest(CLIPPER_ONLY);
    if (me.verification !== "info") throw badRequest(CLIPPER_ANSWER_CLOSED);
    const urls: string[] = [];
    for (const file of files) urls.push((await storeImage(tx, me.id, file, null))!);
    await tx.update(U).set({ verification: "pending", verificationNote: null }).where(eq(U.id, me.id));
    await tx.insert(R).values({ id: newId(), userId: me.id, authorId: me.id, kind: "reponse", status: "pending", message: message.trim(), files: urls });
    await notifyTeam(tx, "comptes", "🪪", clipperAnsweredText(me.name), link.adminClipperReview(me.id));
  });
}

/** Clippers par statut d'examen (comptes supprimés exclus) : filtres et badge de la page « Vérification des clippers ». */
export async function clipperReviewCounts(db: Db): Promise<Record<ClipperReviewStatus, number>> {
  const v = U.verification;
  const [r] = await db.select({
    pending: sql<string>`count(*) filter (where ${v} in ('pending', 'none'))`,
    reviewing: sql<string>`count(*) filter (where ${v} = 'reviewing')`,
    info: sql<string>`count(*) filter (where ${v} = 'info')`,
    verified: sql<string>`count(*) filter (where ${v} = 'verified')`,
    rejected: sql<string>`count(*) filter (where ${v} = 'rejected')`,
  }).from(U).where(and(eq(U.role, "clipper"), isNull(U.anonymizedAt)));
  return { pending: Number(r?.pending ?? 0), reviewing: Number(r?.reviewing ?? 0), info: Number(r?.info ?? 0), verified: Number(r?.verified ?? 0), rejected: Number(r?.rejected ?? 0) };
}

/**
 * Dernière réponse des clippers à une demande d'informations, si c'est la dernière étape de leur examen (liste de
 * l'équipe : « Réponse reçue ») : date ISO par clipper.
 */
export async function lastAnswers(db: Db, userIds: string[]): Promise<Map<string, string>> {
  if (!userIds.length) return new Map();
  const rows = await db.selectDistinctOn([R.userId], { userId: R.userId, kind: R.kind, at: R.createdAt }).from(R)
    .where(inArray(R.userId, userIds)).orderBy(R.userId, desc(R.createdAt), desc(R.id));
  return new Map(rows.filter((r) => r.kind === "reponse").map((r) => [r.userId, r.at.toISOString()]));
}

/** Compte supprimé (services/deletion.ts) : son historique d'examen et ses justificatifs sont effacés. */
export async function eraseClipperReviews(tx: Tx, userId: string) {
  const rows = await tx.select({ files: R.files }).from(R).where(eq(R.userId, userId));
  for (const url of rows.flatMap((r) => r.files)) await deleteMedia(tx, userId, url);
  await tx.delete(R).where(eq(R.userId, userId));
}
