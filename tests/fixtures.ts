// Outils communs aux tests du serveur sur une base PGlite neuve (dossier temporaire) : variables d'environnement
// modifiées puis rétablies, et lignes minimales (utilisateurs, campagnes, clips, comptes sociaux) insérées directement.
// Pas un fichier de test (*.test.ts) : importé par les tests qui en ont besoin.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { User } from "../lib/server/auth";
import type { Db } from "../lib/server/db";
import { schema } from "../lib/server/db";
import { newId } from "../lib/server/ids";

/** Fixe (ou efface, avec undefined) des variables d'environnement ; NODE_ENV compris (en lecture seule pour TypeScript). */
export function setEnv(vars: Record<string, string | undefined>) {
  const env = process.env as Record<string, string | undefined>;
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
}

/** Base PGlite dans un dossier temporaire (PGLITE_DIR, lu par getDb au premier appel) ; renvoie de quoi l'effacer. */
export function tempPglite(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  process.env.PGLITE_DIR = join(dir, "db");
  return () => rmSync(dir, { recursive: true, force: true });
}

let n = 0;

export async function addUser(db: Db, role: User["role"], extra: Partial<typeof schema.users.$inferInsert> = {}): Promise<User> {
  const i = ++n;
  const [u] = await db.insert(schema.users).values({ id: newId(), role, email: `${role}${i}@test.dz`, name: `${role} ${i}`, passwordHash: "", ...extra }).returning();
  return u;
}

export async function addCampaign(db: Db, extra: Partial<typeof schema.campaigns.$inferInsert> = {}) {
  const [c] = await db.insert(schema.campaigns).values({
    id: newId(), title: `Campagne ${++n}`, brand: "Marque", category: "Humour", rate: 100, budget: 100_000, minPayout: 0, maxPayout: 50_000,
    status: "Active", gradient: "from-violet-500 to-blue-500", platforms: ["TikTok", "Instagram", "YouTube", "Facebook"], rules: [], ...extra,
  }).returning();
  return c;
}

export async function addPublication(db: Db, userId: string, campaignId: string, extra: Partial<typeof schema.publications.$inferInsert> = {}) {
  const [p] = await db.insert(schema.publications).values({
    id: newId(), userId, campaignId, title: `Clip ${++n}`, platform: "TikTok", url: `https://www.tiktok.com/@compte/video/7351234567${String(n).padStart(9, "0")}`, ...extra,
  }).returning();
  return p;
}

export async function addSocialAccount(db: Db, userId: string, platform: string, handle: string, extra: Partial<typeof schema.socialAccounts.$inferInsert> = {}) {
  const [a] = await db.insert(schema.socialAccounts).values({ id: newId(), userId, platform, handle, code: `CB-T${String(++n).padStart(3, "0")}`, ...extra }).returning();
  return a;
}
