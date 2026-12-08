import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "../db";
import type { Handles, Locale } from "../db/schema";
import type { User } from "../auth";
import { audit, logActivity, notify } from "../events";
import { badRequest, notFound } from "../http";
import { link } from "../links";
import { storeImage } from "../media";
import { payoutChangedText } from "../rules";
import { AUDIT_REASON_MIN } from "../audit";
import { DELETED_ACCOUNT_LOCKED } from "../deletion";

export type ProfileInput = {
  name?: string; contact?: string; country?: string; bio?: string; handles?: Handles; payoutMethod?: string; payoutAccount?: string;
  avatar?: string | null; cover?: string | null; locale?: Locale;
};

/**
 * Profil du compte connecté. Tous les comptes (admin compris) : nom, pays, photo de profil, langue de l'interface.
 * Agence : contact, présentation, photo de couverture. Clipper : présentation, moyen de retrait ; ses retraits en cours
 * gardent le compte enregistré avec leur demande, et un changement pendant qu'un retrait attend l'équipe est noté au journal.
 */
export async function updateProfile(user: User, input: ProfileInput) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    // Ligne relue sous verrou : l'image remplacée est bien la dernière enregistrée (et supprimée).
    const [me] = await tx.select().from(schema.users).where(eq(schema.users.id, user.id)).for("update");
    const patch: Partial<typeof schema.users.$inferInsert> = {};
    if (input.name !== undefined) patch.name = input.name.trim();
    if (input.country !== undefined) patch.country = input.country;
    if (input.locale !== undefined) patch.locale = input.locale;
    if (input.avatar !== undefined) patch.avatar = await storeImage(tx, me.id, input.avatar, me.avatar);
    if (me.role === "agence") {
      if (input.contact !== undefined) patch.contact = input.contact.trim();
      if (input.cover !== undefined) patch.cover = await storeImage(tx, me.id, input.cover, me.cover);
    }
    // Bio : présentation du clipper (vue par les marques) ou de l'agence (vue par les clippers sur sa page).
    if (input.bio !== undefined && (me.role === "clipper" || me.role === "agence")) patch.bio = input.bio.trim();
    // Comptes sociaux (users.handles) : plus modifiables ici, ils suivent les comptes vérifiés (services/social.ts).
    if (me.role === "clipper") {
      if (input.payoutMethod !== undefined) patch.payoutMethod = input.payoutMethod;
      if (input.payoutAccount !== undefined) patch.payoutAccount = input.payoutAccount.trim();
    }
    if (patch.name === "") throw badRequest("Le nom est obligatoire");
    if (!Object.keys(patch).length) return;
    await tx.update(schema.users).set(patch).where(eq(schema.users.id, me.id));
    const T = schema.transactions;
    const payoutChanged = (patch.payoutMethod !== undefined && patch.payoutMethod !== me.payoutMethod) || (patch.payoutAccount !== undefined && patch.payoutAccount !== me.payoutAccount);
    if (payoutChanged) {
      const [pending] = await tx.select({ id: T.id }).from(T).where(and(eq(T.userId, me.id), eq(T.type, "retrait"), eq(T.status, "En cours"))).limit(1);
      if (pending) await logActivity(tx, "💳", payoutChangedText(patch.name ?? me.name));
    }
    // Les campagnes d'une agence portent son nom (marque affichée aux clippers).
    if (me.role === "agence" && patch.name && patch.name !== me.name) {
      await tx.update(schema.campaigns).set({ brand: patch.name }).where(eq(schema.campaigns.ownerId, me.id));
    }
  });
}

/**
 * L'équipe suspend un compte (motif obligatoire ; ses sessions sont fermées) ou le réactive (motif facultatif). Le titulaire
 * est prévenu, sans le motif ; la décision est inscrite au journal d'audit avec son motif, dans la même transaction. Un
 * compte de l'équipe ne peut pas être suspendu.
 */
export async function setUserStatus(admin: User, id: string, status: "Actif" | "Suspendu", reason?: string) {
  const note = reason?.trim() ?? "";
  if (status === "Suspendu" && note.length < AUDIT_REASON_MIN) throw badRequest(`Indiquez le motif de la suspension (${AUDIT_REASON_MIN} caractères minimum)`);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [u] = await tx.select().from(schema.users).where(eq(schema.users.id, id)).for("update");
    if (!u) throw notFound("Utilisateur introuvable");
    if (u.role === "admin") throw badRequest("Un administrateur ne peut pas être suspendu");
    // Compte supprimé (services/deletion.ts) : il reste suspendu, sans moyen de connexion.
    if (u.anonymizedAt) throw badRequest(DELETED_ACCOUNT_LOCKED);
    await tx.update(schema.users).set({ status }).where(eq(schema.users.id, id));
    if (status === "Suspendu") await tx.delete(schema.sessions).where(eq(schema.sessions.userId, id));
    await notify(tx, id, status === "Actif" ? "✅" : "⛔", status === "Actif" ? "Votre compte a été réactivé." : "Votre compte a été suspendu.", link.home(u.role));
    await logActivity(tx, status === "Actif" ? "✅" : "⛔", `${u.name} a été ${status === "Actif" ? "réactivé" : "suspendu"} par ${admin.name}.`);
    await audit(tx, admin, status === "Actif" ? "compte.reactive" : "compte.suspendu", { type: "compte", id }, { reason: note || null, details: { role: u.role, before: u.status } });
  });
}

export async function markNotificationsRead(userId: string, ids?: string[]) {
  const db = await getDb();
  const mine = eq(schema.notifications.userId, userId);
  await db.update(schema.notifications).set({ read: true }).where(ids?.length ? and(mine, inArray(schema.notifications.id, ids)) : mine);
}
