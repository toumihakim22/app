import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lt, ne } from "drizzle-orm";
import { cookies } from "next/headers";
import { adminTwoFactorOptional } from "./config";
import { getDb, schema } from "./db";
import type { Role } from "./db/schema";
import { ApiError, forbidden } from "./http";
import { CONSENT_HEADER, CONSENT_REQUIRED, CONSENT_VERSION } from "./legal";
import { consentMissing } from "./services/consent";
import { TEAM_FORBIDDEN, teamCan, type TeamAccess } from "./team";

const COOKIE = "cb_session";
const SESSION_MS = 30 * 86_400_000;
/** Temps laissé à un compte de l'équipe pour saisir le code de la double authentification après son mot de passe. */
const PENDING_MS = 10 * 60_000;
// Appareil connu (voir knownDevice) : cookie envoyé seulement aux routes de connexion, gardé un an après la dernière connexion.
const DEVICE_COOKIE = "cb_device";
const DEVICE_DAYS = 365;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export type User = typeof schema.users.$inferSelect;

/**
 * Ouvre une session (cookie cb_session) et rend l'appareil connu du compte. `secondFactor` : code de la double
 * authentification vérifié (obligatoire pour l'équipe, voir currentUser) ; `ttlMs` : durée de la session, 30 jours par défaut.
 */
export async function createSession(userId: string, { secondFactor = false, ttlMs = SESSION_MS } = {}) {
  const db = await getDb();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + ttlMs);
  await db.insert(schema.sessions).values({ id: hashToken(token), userId, expiresAt, secondFactor });
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
  await rememberDevice(userId);
}

/**
 * Compte qui doit saisir le code de la double authentification après son mot de passe : chaque compte de l'équipe ; sur
 * le staging où elle est facultative (ADMIN_2FA_OPTIONAL, lib/server/config.ts), seulement celui qui l'a activée. En
 * production, aucune lecture de la base : la réponse est toujours oui pour l'équipe.
 */
export async function secondFactorRequired(user: Pick<User, "id" | "role">): Promise<boolean> {
  if (user.role !== "admin") return false;
  if (!adminTwoFactorOptional()) return true;
  const db = await getDb(), T = schema.twoFactor;
  const [key] = await db.select({ userId: T.userId }).from(T).where(eq(T.userId, user.id)).limit(1);
  return Boolean(key);
}

/**
 * Session ouverte par le mot de passe (connexion, réinitialisation) : complète pour un clipper ou une agence (et, sur le
 * staging où la double authentification est facultative, pour un compte de l'équipe qui ne l'a pas activée) ; sinon,
 * pour l'équipe, session de 10 minutes qui attend le code de la double authentification (pendingSecondFactor) et ne
 * donne accès à rien d'autre (currentUser).
 */
export const openSession = async (user: Pick<User, "id" | "role">) =>
  createSession(user.id, (await secondFactorRequired(user)) ? { ttlMs: PENDING_MS } : {});

/**
 * Appareil déjà connu du compte de cet email : le navigateur de la requête a un cookie cb_device posé par une connexion
 * réussie à ce compte depuis moins d'un an. Renvoie l'empreinte de son jeton (sujet de la limite loginDevice), sinon null.
 */
export async function knownDevice(email: string): Promise<string | null> {
  const token = (await cookies()).get(DEVICE_COOKIE)?.value;
  if (!token) return null;
  const db = await getDb(), D = schema.knownDevices;
  const [row] = await db.select({ id: D.id }).from(D).innerJoin(schema.users, eq(D.userId, schema.users.id))
    .where(and(eq(D.id, hashToken(token)), eq(schema.users.email, email), gt(D.lastUsedAt, new Date(Date.now() - DEVICE_DAYS * 86_400_000))));
  return row?.id ?? null;
}

/**
 * Connexion réussie (session ouverte) : ce navigateur devient un appareil connu du compte, ou le reste un an de plus. Un
 * jeton d'un autre compte (navigateur partagé) est remplacé ; les appareils du compte inutilisés depuis un an sont oubliés.
 */
async function rememberDevice(userId: string) {
  const jar = await cookies(), db = await getDb(), D = schema.knownDevices;
  let token = jar.get(DEVICE_COOKIE)?.value;
  const kept = token ? await db.update(D).set({ lastUsedAt: new Date() }).where(and(eq(D.id, hashToken(token)), eq(D.userId, userId))).returning({ id: D.id }) : [];
  if (!kept.length) {
    if (token) await db.delete(D).where(eq(D.id, hashToken(token)));
    token = randomBytes(32).toString("base64url");
    await db.insert(D).values({ id: hashToken(token), userId });
  }
  await db.delete(D).where(and(eq(D.userId, userId), lt(D.lastUsedAt, new Date(Date.now() - DEVICE_DAYS * 86_400_000))));
  jar.set(DEVICE_COOKIE, token!, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/auth", maxAge: DEVICE_DAYS * 86_400 });
}

/** Mot de passe changé ou réinitialisé : les autres appareils du compte redeviennent inconnus (celui de la requête reste). */
export async function forgetOtherDevices(userId: string) {
  const token = (await cookies()).get(DEVICE_COOKIE)?.value;
  const db = await getDb(), D = schema.knownDevices, mine = eq(D.userId, userId);
  await db.delete(D).where(token ? and(mine, ne(D.id, hashToken(token))) : mine);
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) {
    const db = await getDb();
    await db.delete(schema.sessions).where(eq(schema.sessions.id, hashToken(token)));
  }
  jar.delete(COOKIE);
}

/** Ferme les autres sessions de l'utilisateur (après un changement de mot de passe) ; la session en cours reste ouverte. */
export async function endOtherSessions(userId: string) {
  const db = await getDb();
  const token = (await cookies()).get(COOKIE)?.value;
  const mine = eq(schema.sessions.userId, userId);
  await db.delete(schema.sessions).where(token ? and(mine, ne(schema.sessions.id, hashToken(token))) : mine);
}

export async function currentUser(): Promise<User | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const db = await getDb();
  const [row] = await db
    .select({ user: schema.users, secondFactor: schema.sessions.secondFactor })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
    .where(and(eq(schema.sessions.id, hashToken(token)), gt(schema.sessions.expiresAt, new Date())))
    .limit(1);
  // Compte de l'équipe : rien sans le code de la double authentification (session qui attend le code, ou ouverte avant),
  // sauf sur le staging où elle est facultative, pour un compte qui ne l'a pas activée (secondFactorRequired). Relu à
  // chaque requête : la variable retirée, ces sessions ne donnent plus accès. Membre suspendu (écran « Équipe ») : plus
  // rien non plus, même avec une session ouverte avant (un clipper ou une agence suspendu garde son état, sans action).
  if (!row) return null;
  if (row.user.role === "admin" && (row.user.status !== "Actif" || (!row.secondFactor && (await secondFactorRequired(row.user))))) return null;
  return row.user;
}

/**
 * Compte de l'équipe dont la session attend le code de la double authentification : mot de passe vérifié il y a moins
 * de 10 minutes, code pas encore saisi. null sinon (aucune session, session complète, autre rôle, délai écoulé, session
 * ouverte avant la double authentification).
 */
export async function pendingSecondFactor(): Promise<User | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const db = await getDb(), S = schema.sessions;
  const [row] = await db
    .select({ user: schema.users })
    .from(S)
    .innerJoin(schema.users, eq(S.userId, schema.users.id))
    .where(and(
      eq(S.id, hashToken(token)), eq(S.secondFactor, false), eq(schema.users.role, "admin"), eq(schema.users.status, "Actif"),
      gt(S.createdAt, new Date(Date.now() - PENDING_MS)), gt(S.expiresAt, new Date()),
    ))
    .limit(1);
  return row?.user ?? null;
}

/** Code de la double authentification vérifié : la session qui l'attendait est remplacée par une session complète (nouveau jeton). */
export async function completeSecondFactor(userId: string) {
  await destroySession();
  await createSession(userId, { secondFactor: true });
}

/**
 * Utilisateur connecté et actif, avec l'un des rôles demandés, sans contrôle des conditions : seulement pour les accepter
 * (POST /api/me/consent).
 */
export async function requireUserBeforeConsent(...roles: Role[]): Promise<User> {
  const user = await currentUser();
  if (!user) throw new ApiError(401, "Veuillez vous connecter");
  if (user.status !== "Actif" && user.role !== "admin") throw forbidden("Votre compte est suspendu");
  if (roles.length && !roles.includes(user.role)) throw forbidden();
  return user;
}

/**
 * Utilisateur connecté et actif, avec l'un des rôles demandés. Un clipper ou une agence doit aussi avoir accepté la
 * version en vigueur des conditions avec l'âge minimum actuel (lib/server/legal.ts) : sinon, rien ne lui est permis.
 */
export async function requireUser(...roles: Role[]): Promise<User> {
  const user = await requireUserBeforeConsent(...roles);
  if (await consentMissing(user)) throw new ApiError(403, CONSENT_REQUIRED, { [CONSENT_HEADER]: CONSENT_VERSION });
  return user;
}

/**
 * Compte de l'équipe avec l'accès complet ou l'un de ces domaines (lib/server/team.ts) ; « complet » : l'accès complet
 * seulement. Sinon 403 (TEAM_FORBIDDEN). Pour une route partagée avec d'autres rôles, après requireUser.
 */
export function assertTeam(user: Pick<User, "role" | "teamRights">, ...areas: TeamAccess[]) {
  if (user.role !== "admin" || !teamCan(user.teamRights, ...areas)) throw forbidden(TEAM_FORBIDDEN);
}

/** Compte de l'équipe connecté (requireUser("admin"), double authentification comprise) qui a l'un de ces domaines. */
export async function requireTeam(...areas: TeamAccess[]): Promise<User> {
  const user = await requireUser("admin");
  assertTeam(user, ...areas);
  return user;
}
