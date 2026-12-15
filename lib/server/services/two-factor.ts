// Double authentification de l'équipe (audit final, I1). Après son mot de passe, un compte de l'équipe saisit le code à
// 6 chiffres de son application d'authentification (codes TOTP, lib/server/totp.ts) : sa session reste en attente du
// code jusque-là (lib/server/auth.ts). À la première connexion, il l'active : le serveur propose une clé, enregistrée
// avec le premier code juste. Téléphone perdu : la clé se retire avec scripts/admin-2fa-reset.mts, et la connexion
// suivante en propose une nouvelle. Sur le staging seulement, ADMIN_2FA_OPTIONAL=1 la rend facultative
// (lib/server/config.ts) : aucune clé n'est proposée, et un compte qui ne l'a pas activée entre avec son mot de passe.
import { and, eq, lt } from "drizzle-orm";
import { BRAND_NAME } from "../../brand";
import { completeSecondFactor, type User } from "../auth";
import { adminTwoFactorOptional } from "../config";
import { getDb, schema } from "../db";
import { audit, logActivity } from "../events";
import { badRequest } from "../http";
import { matchTotp, newTotpSecret, otpauthUri } from "../totp";

export const WRONG_CODE = "Code incorrect ou expiré";
/** Plus aucune session n'attend le code (10 minutes écoulées, déconnexion, code déjà saisi) : retour au mot de passe. */
export const SECOND_FACTOR_EXPIRED = "Connexion expirée : saisissez à nouveau votre mot de passe";

/**
 * Suite d'une connexion par mot de passe (POST /api/auth/login, POST /api/auth/reset) : rien pour un clipper ou une
 * agence ; pour l'équipe, saisir le code de son application, ou l'activer avec une nouvelle clé (secret, en base32, et
 * lien otpauth:// qui l'ouvre dans l'application). Rien non plus sur le staging où elle est facultative, pour un compte
 * qui ne l'a pas activée.
 */
export type TwoFactorStep = Record<string, never> | { twoFactor: "code" } | { twoFactor: "setup"; secret: string; uri: string };

export async function twoFactorStep(user: User): Promise<TwoFactorStep> {
  if (user.role !== "admin") return {};
  const db = await getDb(), T = schema.twoFactor;
  const [active] = await db.select({ userId: T.userId }).from(T).where(eq(T.userId, user.id));
  if (active) return { twoFactor: "code" };
  // Staging où elle est facultative : sans clé activée, le mot de passe suffit, la session ouverte est déjà complète
  // (openSession, lib/server/auth.ts).
  if (adminTwoFactorOptional()) return {};
  const secret = newTotpSecret();
  return { twoFactor: "setup", secret, uri: otpauthUri(secret, user.email, BRAND_NAME) };
}

/**
 * Code saisi par un compte de l'équipe dont la session l'attend. Juste : la session complète est ouverte. Faux, trop
 * ancien ou déjà utilisé : refusé (400). Activation (aucune clé enregistrée) : `secret` est la clé proposée par
 * twoFactorStep, enregistrée si le code de l'application est juste et si aucune autre clé ne l'a été entre-temps.
 */
export async function verifySecondFactor(user: User, code: string, secret?: string) {
  const db = await getDb(), T = schema.twoFactor;
  const [active] = await db.select().from(T).where(eq(T.userId, user.id));
  if (active) {
    const step = matchTotp(active.secret, code, active.lastStep);
    // Un code ne sert qu'une fois, même envoyé deux fois en même temps : seul un pas plus récent que le dernier passe.
    const used = step !== null && (await db.update(T).set({ lastStep: step }).where(and(eq(T.userId, user.id), lt(T.lastStep, step))).returning({ userId: T.userId })).length > 0;
    if (!used) throw badRequest(WRONG_CODE);
  } else {
    const step = secret ? matchTotp(secret, code, 0) : null;
    const saved = step !== null && (await db.insert(T).values({ userId: user.id, secret: secret!, lastStep: step }).onConflictDoNothing().returning({ userId: T.userId })).length > 0;
    if (!saved) throw badRequest(WRONG_CODE);
    await logActivity(db, "🛡", `${user.name} a activé la double authentification.`);
  }
  await completeSecondFactor(user.id);
}

/**
 * Téléphone perdu ou changé (scripts/admin-2fa-reset.mts, lancé par une personne qui a accès à la base) : la clé du
 * compte de l'équipe est retirée et ses sessions sont fermées ; à sa prochaine connexion, son mot de passe suffit pour
 * activer une nouvelle clé, à faire aussitôt. false si aucun compte de l'équipe n'a cet email (rien n'est modifié).
 */
export async function resetTwoFactor(email: string): Promise<boolean> {
  const db = await getDb(), U = schema.users;
  const [user] = await db.select().from(U).where(and(eq(U.email, email.trim().toLowerCase()), eq(U.role, "admin")));
  if (!user) return false;
  await db.transaction(async (tx) => {
    await tx.delete(schema.twoFactor).where(eq(schema.twoFactor.userId, user.id));
    await tx.delete(schema.sessions).where(eq(schema.sessions.userId, user.id));
    await logActivity(tx, "🛡", `Double authentification de ${user.name} remise à zéro.`);
    // Faite par une personne qui a accès au serveur (script), sans compte connecté : auteur inconnu (null).
    await audit(tx, null, "2fa.reinitialisee", { type: "compte", id: user.id }, { details: { by: "script" } });
  });
  return true;
}
