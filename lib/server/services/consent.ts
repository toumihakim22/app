// Acceptations des conditions d'utilisation et de la politique de confidentialité, avec l'âge attesté (table consents ;
// règles dans lib/server/legal.ts). Inscription par email : acceptation donnée dans le formulaire, enregistrée à la
// création du compte (verifySignup). Compte créé avec Google, Apple ou Discord, compte plus ancien, textes changés ou âge
// minimum relevé : écran des conditions dans l'application (POST /api/me/consent), et rien d'autre ne lui est permis
// avant (requireUser). Les comptes de l'équipe n'acceptent rien ici.
import { desc, eq } from "drizzle-orm";
import type { User } from "../auth";
import { getDb, schema, type Db } from "../db";
import type { ConsentMethod, Locale } from "../db/schema";
import { newId } from "../ids";
import { CONSENT_VERSION, consentValid } from "../legal";
import { DEFAULT_SETTINGS, getSettings } from "../settings";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Dernière acceptation d'un compte (null : aucune). */
export async function lastConsent(db: Db | Tx, userId: string) {
  const C = schema.consents;
  const [row] = await db.select({ version: C.version, minAge: C.minAge, acceptedAt: C.acceptedAt }).from(C)
    .where(eq(C.userId, userId)).orderBy(desc(C.acceptedAt), desc(C.id)).limit(1);
  return row ?? null;
}

/**
 * Acceptation des textes, avec l'âge attesté (inscription : dans la transaction du compte). version : celle des textes
 * affichés lors de l'acceptation (inscription : au moment de la demande), par défaut la version en vigueur.
 */
export async function recordConsent(db: Db | Tx, userId: string, c: { method: ConsentMethod; minAge: number; locale: Locale; at?: Date; version?: string }) {
  await db.insert(schema.consents).values({ id: newId(), userId, version: c.version ?? CONSENT_VERSION, minAge: c.minAge, method: c.method, locale: c.locale, acceptedAt: c.at ?? new Date() });
}

/**
 * Consentement d'un clipper ou d'une agence, envoyé avec l'état de l'application : required, les conditions sont à
 * accepter (écran des conditions) ; acceptedAt, date de la dernière acceptation (même ancienne). null pour l'équipe.
 */
export async function consentState(db: Db, user: User, minAge: number) {
  if (user.role === "admin") return null;
  const last = await lastConsent(db, user.id);
  return { required: !consentValid(last, minAge), version: CONSENT_VERSION, minAge, acceptedAt: last?.acceptedAt.toISOString() ?? null };
}

/** Âge minimum actuel (réglage minAge), seul réglage lu à chaque requête (consentMissing). */
async function minAgeSetting(db: Db) {
  const [row] = await db.select({ value: schema.settings.value }).from(schema.settings).where(eq(schema.settings.key, "minAge")).limit(1);
  return typeof row?.value === "number" ? row.value : DEFAULT_SETTINGS.minAge;
}

/**
 * true si ce clipper ou cette agence doit d'abord accepter les conditions (requireUser, à chaque requête : deux lectures
 * par clé, dernière acceptation du compte et âge minimum).
 */
export async function consentMissing(user: User): Promise<boolean> {
  if (user.role === "admin") return false;
  const db = await getDb();
  const [last, minAge] = await Promise.all([lastConsent(db, user.id), minAgeSetting(db)]);
  return !consentValid(last, minAge);
}

/** Écran des conditions : acceptation de la version en vigueur, avec l'âge minimum actuel. */
export async function acceptConsent(user: User, locale: Locale) {
  const db = await getDb(), settings = await getSettings();
  await recordConsent(db, user.id, { method: "ecran", minAge: settings.minAge, locale });
  return consentState(db, user, settings.minAge);
}
