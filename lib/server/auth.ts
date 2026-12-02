import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lt, ne } from "drizzle-orm";
import { cookies } from "next/headers";
import { getDb, schema } from "./db";
import type { Role } from "./db/schema";
import { ApiError, forbidden } from "./http";

const COOKIE = "cb_session";
const SESSION_DAYS = 30;
// Appareil connu (voir knownDevice) : cookie envoyé seulement aux routes de connexion, gardé un an après la dernière connexion.
const DEVICE_COOKIE = "cb_device";
const DEVICE_DAYS = 365;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export type User = typeof schema.users.$inferSelect;

export async function createSession(userId: string) {
  const db = await getDb();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await db.insert(schema.sessions).values({ id: hashToken(token), userId, expiresAt });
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
    .select({ user: schema.users })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
    .where(and(eq(schema.sessions.id, hashToken(token)), gt(schema.sessions.expiresAt, new Date())))
    .limit(1);
  return row?.user ?? null;
}

/** Utilisateur connecté et actif, avec l'un des rôles demandés. */
export async function requireUser(...roles: Role[]): Promise<User> {
  const user = await currentUser();
  if (!user) throw new ApiError(401, "Veuillez vous connecter");
  if (user.status !== "Actif" && user.role !== "admin") throw forbidden("Votre compte est suspendu");
  if (roles.length && !roles.includes(user.role)) throw forbidden();
  return user;
}
