// Empreinte des codes envoyés par email (inscription, mot de passe oublié). Un code n'a que 6 chiffres : une simple
// empreinte SHA-256 se retrouve en un million d'essais si la table email_codes fuit. L'empreinte est donc un HMAC-SHA256
// avec une clé que la base ne contient pas :
// - CODE_SECRET, si elle est définie (32 caractères au moins, lib/server/config.ts) ;
// - sinon une clé dérivée (HKDF-SHA256) de CRON_SECRET, obligatoire en production : aucune variable de plus à créer ;
// - en développement et dans les tests sans l'une ni l'autre, une clé fixe de développement.
// Changer la clé n'invalide que les codes en cours (10 minutes) : il suffit d'en redemander un.
import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

type Env = Record<string, string | undefined>;

const DEV_KEY = Buffer.from("loop-cle-de-developpement-des-codes");

/** Clé du HMAC des codes (voir l'en-tête du fichier). En production, sans CODE_SECRET ni CRON_SECRET : erreur. */
export function codeKey(env: Env = process.env): Buffer {
  const own = env.CODE_SECRET?.trim();
  if (own) return Buffer.from(own, "utf8");
  const cron = env.CRON_SECRET?.trim();
  if (cron) return Buffer.from(hkdfSync("sha256", cron, "loop", "codes-email-hmac-v1", 32));
  if (env.NODE_ENV === "production") throw new Error("CODE_SECRET ou CRON_SECRET manquante : clé des codes envoyés par email.");
  return DEV_KEY;
}

/** Empreinte enregistrée d'un code : HMAC-SHA256 (hexadécimal) de « email:but:code ». */
export function hashCode(email: string, purpose: string, code: string, key: Buffer = codeKey()): string {
  return createHmac("sha256", key).update(`${email}:${purpose}:${code}`, "utf8").digest("hex");
}

/** Égalité de deux empreintes hexadécimales, à temps constant. */
export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8"), y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}
