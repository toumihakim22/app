// Suppression d'un compte (mission globale, phase 3 F ; règles et textes : lib/server/deletion.ts). Le titulaire la
// demande dans Paramètres (requestDeletion) et peut l'annuler (cancelDeletion) jusqu'à son retrait de clôture
// (closingRequested) ; l'équipe supprime le compte
// (anonymizeAccount) quand plus rien ne lui est dû ni n'est en cours (deletionBlockers), même sans demande dans l'app
// (demande reçue par email, par exemple), avec un motif. La version autonome n'en tient pas.
import { and, eq, gt, gte, inArray, isNull, like, max, sql } from "drizzle-orm";
import { getDb, schema } from "../db";
import type { User } from "../auth";
import { AUDIT_REASON_MIN } from "../audit";
import {
  accountDeletedText, CLOSING_PREFIX, DELETED_ACCOUNT_NAME, deletedEmail, deletionCancelledText, deletionReasonRequiredText, deletionRequestedText, deletionRequestNotice,
  DELETION_ADMIN, DELETION_ALREADY_REQUESTED, DELETION_BLOCKED, DELETION_DONE, DELETION_FINAL, DELETION_NOT_REQUESTED, DELETION_PASSWORD_WRONG, DELETION_REQUESTED_NOTICE,
  replaceName, type DeletionBlocker,
} from "../deletion";
import { audit, logActivity, notify, notifyTeam, type Tx } from "../events";
import { badRequest, conflict, notFound } from "../http";
import { link } from "../links";
import { deleteMedia } from "../media";
import { eraseClipperReviews } from "./clipper-review";
import { verifyPassword } from "../password";
import { getSettings, type Settings } from "../settings";
import { balances } from "./money";

const U = schema.users, T = schema.transactions, P = schema.publications, C = schema.campaigns, A = schema.appeals;
const DAY = 86_400_000;
const n = (v: unknown) => Number(v ?? 0);

/**
 * Ce qui empêche encore la suppression d'un compte (DeletionBlocker), lu dans la transaction de l'appelant : aucun
 * argent ne doit rester dû au compte ni par lui, et rien ne doit être en cours qui puisse en créer. Un admin n'en a pas
 * (il ne peut de toute façon pas être supprimé). `user.credit` : à lire sous le verrou du compte pour une suppression.
 */
export async function deletionBlockers(db: Tx, user: Pick<User, "id" | "role" | "credit">, settings: Pick<Settings, "earningDays">): Promise<DeletionBlocker[]> {
  const out: DeletionBlocker[] = [], now = new Date();
  if (user.role === "clipper") {
    const { available, pending } = await balances(db, user.id);
    if (available > 0) out.push({ code: "solde", amount: available });
    if (pending > 0) {
      const [r] = await db.select({ until: max(T.availableAt) }).from(T).where(and(eq(T.userId, user.id), eq(T.type, "gain"), eq(T.status, "Validé"), gt(T.availableAt, now)));
      out.push({ code: "retention", amount: pending, until: (r?.until ?? now).toISOString() });
    }
    const [w] = await db.select({ amount: sql<string>`coalesce(sum(-${T.amount}), 0)` }).from(T).where(and(eq(T.userId, user.id), eq(T.type, "retrait"), eq(T.status, "En cours")));
    if (n(w?.amount) > 0) out.push({ code: "retrait", amount: n(w?.amount) });
    const [clips] = await db.select({ count: sql<string>`count(*)` }).from(P).where(and(eq(P.userId, user.id), eq(P.status, "En attente")));
    if (n(clips?.count) > 0) out.push({ code: "clips", count: n(clips?.count) });
    const [appeals] = await db.select({ count: sql<string>`count(*)` }).from(A).where(and(eq(A.userId, user.id), eq(A.status, "En attente")));
    if (n(appeals?.count) > 0) out.push({ code: "recours", count: n(appeals?.count) });
    // Clips validés encore dans leur fenêtre de gains, sur une campagne qui paie encore (comme payNewViews, services/clips.ts) :
    // leurs vues supplémentaires peuvent encore créditer le compte.
    const since = new Date(now.getTime() - settings.earningDays * DAY);
    const [earning] = await db.select({ count: sql<string>`count(*)`, last: max(P.approvedAt) }).from(P).innerJoin(C, eq(C.id, P.campaignId))
      .where(and(eq(P.userId, user.id), eq(P.status, "Validée"), gt(P.approvedAt, since), isNull(P.duplicateOf), inArray(C.status, ["Active", "En pause"])));
    if (n(earning?.count) > 0 && earning?.last) out.push({ code: "gains", count: n(earning.count), until: new Date(earning.last.getTime() + settings.earningDays * DAY).toISOString() });
  } else if (user.role === "agence") {
    if (user.credit > 0) out.push({ code: "credit", amount: user.credit });
    const [r] = await db.select({ amount: sql<string>`coalesce(sum(${T.amount}), 0)` }).from(T).where(and(eq(T.userId, user.id), eq(T.type, "recharge"), eq(T.status, "En cours")));
    if (n(r?.amount) > 0) out.push({ code: "recharge", amount: n(r?.amount) });
    const [open] = await db.select({ count: sql<string>`count(*)` }).from(C).where(and(eq(C.ownerId, user.id), inArray(C.status, ["En attente", "Active", "En pause"])));
    if (n(open?.count) > 0) out.push({ code: "campagnes", count: n(open?.count) });
  }
  return out;
}

/**
 * Retrait de clôture demandé (en cours ou versé) depuis la demande de suppression en cours (`since`, sa date) : la demande
 * est alors définitive (cancelDeletion la refuse) et le compte n'accepte plus de nouveaux clips (submitClip). Un retrait
 * de clôture refusé par l'équipe ne compte pas : le titulaire peut de nouveau annuler. À lire sous le verrou du compte,
 * comme requestWithdrawal qui crée ce retrait.
 */
export async function closingRequested(db: Tx, userId: string, since: Date | null) {
  if (!since) return false;
  const [r] = await db.select({ count: sql<string>`count(*)` }).from(T).where(and(
    eq(T.userId, userId), eq(T.type, "retrait"), inArray(T.status, ["En cours", "Validé"]), gte(T.createdAt, since), like(T.label, `${CLOSING_PREFIX}%`),
  ));
  return n(r?.count) > 0;
}

/**
 * Ce qui empêche encore la suppression de ce compte, pour la fiche du compte (équipe) : la liste s'affiche avant que l'équipe
 * ne tente la suppression, que le titulaire l'ait demandée ou non. Rien pour un admin ou un compte déjà supprimé.
 */
export async function deletionCheck(id: string) {
  const db = await getDb();
  const [u] = await db.select().from(U).where(eq(U.id, id));
  if (!u) throw notFound("Utilisateur introuvable");
  if (u.role === "admin" || u.anonymizedAt) return [];
  return deletionBlockers(db, u, await getSettings());
}

/**
 * Le titulaire (clipper ou agence) demande la suppression de son compte : son mot de passe actuel est exigé si le compte
 * en a un (une session restée ouverte ne suffit pas). Le compte reste utilisable : retirer son solde, attendre la fin de
 * ses gains ou terminer ses campagnes. Il est prévenu, et l'équipe aussi (la demande s'affiche dans Utilisateurs).
 */
export async function requestDeletion(user: User, password?: string) {
  if (user.role === "admin") throw badRequest(DELETION_ADMIN);
  if (user.passwordHash && !(await verifyPassword(password ?? "", user.passwordHash))) throw badRequest(DELETION_PASSWORD_WRONG);
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [me] = await tx.select({ requestedAt: U.deletionRequestedAt }).from(U).where(eq(U.id, user.id)).for("update");
    if (me?.requestedAt) throw conflict(DELETION_ALREADY_REQUESTED);
    const at = new Date();
    await tx.update(U).set({ deletionRequestedAt: at }).where(eq(U.id, user.id));
    await notify(tx, user.id, "🗑️", DELETION_REQUESTED_NOTICE, link.settings(user.role));
    await notifyTeam(tx, "comptes", "🗑️", deletionRequestNotice(user.name), link.adminUser(user.id));
    await logActivity(tx, "🗑️", deletionRequestedText(user.name));
    return at.toISOString();
  });
}

/**
 * Le titulaire annule sa demande de suppression : son compte n'est plus proposé à la suppression. Plus possible une fois
 * son retrait de clôture demandé (closingRequested), sauf si l'équipe le refuse.
 */
export async function cancelDeletion(user: User) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [me] = await tx.select({ requestedAt: U.deletionRequestedAt }).from(U).where(eq(U.id, user.id)).for("update");
    if (!me?.requestedAt) throw badRequest(DELETION_NOT_REQUESTED);
    if (await closingRequested(tx, user.id, me.requestedAt)) throw badRequest(DELETION_FINAL);
    await tx.update(U).set({ deletionRequestedAt: null }).where(eq(U.id, user.id));
    await logActivity(tx, "↩️", deletionCancelledText(user.name));
  });
}

/**
 * L'équipe supprime un compte (clipper ou agence), verrouillé le temps de l'opération : refusé tant que deletionBlockers
 * en trouve, et motif obligatoire si le titulaire ne l'a pas demandé dans l'app. Supprimer, c'est anonymiser
 * (lib/server/deletion.ts) :
 * - effacé ou remplacé sur le compte : nom (« Compte supprimé »), adresse email (inutilisable), mot de passe, contact,
 *   moyen et compte de retrait, présentation, comptes sur les plateformes, photos, badge, code de parrainage ; le compte
 *   est suspendu, la connexion impossible ;
 * - supprimé : sessions, comptes Google, Apple ou Discord reliés, comptes sociaux vérifiés, appareils connus, codes
 *   envoyés par email, ses notifications, l'historique de l'examen de son profil (clipper) et ses justificatifs ;
 * - son nom est remplacé dans le journal d'activité, les notifications des autres comptes et, pour une agence, la marque
 *   de ses campagnes ;
 * - gardé pour la comptabilité et les décisions passées : opérations, factures et reçus (avec le client figé à leur
 *   émission), registre, journal d'audit, clips et recours, conversations, acceptations des conditions.
 * Inscrit au journal d'audit (compte.anonymise) avec le motif et la date de la demande.
 */
export async function anonymizeAccount(admin: User, id: string, reason?: string) {
  const note = reason?.trim() ?? "";
  const db = await getDb();
  const settings = await getSettings();
  await db.transaction(async (tx) => {
    const [u] = await tx.select().from(U).where(eq(U.id, id)).for("update");
    if (!u) throw notFound("Utilisateur introuvable");
    if (u.role === "admin") throw badRequest(DELETION_ADMIN);
    if (u.anonymizedAt) throw conflict(DELETION_DONE);
    if (!u.deletionRequestedAt && note.length < AUDIT_REASON_MIN) throw badRequest(deletionReasonRequiredText(AUDIT_REASON_MIN));
    if ((await deletionBlockers(tx, u, settings)).length) throw conflict(DELETION_BLOCKED);
    await deleteMedia(tx, u.id, u.avatar);
    await deleteMedia(tx, u.id, u.cover);
    await tx.update(U).set({
      name: DELETED_ACCOUNT_NAME, email: deletedEmail(u.id), passwordHash: "", contact: null, payoutMethod: null, payoutAccount: null, handles: {}, bio: "",
      avatar: null, cover: null, verification: "none", verificationNote: null, referralCode: null, status: "Suspendu", anonymizedAt: new Date(),
    }).where(eq(U.id, u.id));
    await tx.delete(schema.sessions).where(eq(schema.sessions.userId, u.id));
    await tx.delete(schema.oauthAccounts).where(eq(schema.oauthAccounts.userId, u.id));
    await tx.delete(schema.socialAccounts).where(eq(schema.socialAccounts.userId, u.id));
    await tx.delete(schema.knownDevices).where(eq(schema.knownDevices.userId, u.id));
    await tx.delete(schema.emailCodes).where(eq(schema.emailCodes.email, u.email));
    await tx.delete(schema.notifications).where(eq(schema.notifications.userId, u.id));
    // Examen du profil d'un clipper : historique et justificatifs (le journal d'audit garde les décisions).
    await eraseClipperReviews(tx, u.id);
    // Son nom dans les textes libres : journal d'activité et notifications des autres comptes (mot entier, replaceName).
    for (const table of [schema.activity, schema.notifications]) {
      for (const r of await tx.select({ id: table.id, text: table.text }).from(table).where(sql`strpos(${table.text}, ${u.name}) > 0`)) {
        const text = replaceName(r.text, u.name);
        if (text !== r.text) await tx.update(table).set({ text }).where(eq(table.id, r.id));
      }
    }
    // Marque des campagnes d'une agence : son nom (comme updateProfile).
    if (u.role === "agence") await tx.update(C).set({ brand: DELETED_ACCOUNT_NAME }).where(eq(C.ownerId, u.id));
    await logActivity(tx, "🗑️", accountDeletedText(u.role, admin.name));
    await audit(tx, admin, "compte.anonymise", { type: "compte", id: u.id }, { reason: note || null, details: { role: u.role, requestedAt: u.deletionRequestedAt?.toISOString() ?? null } });
  });
}
