import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

// Connexion PostgreSQL. Sans DATABASE_URL (développement), une base PostgreSQL embarquée
// (PGlite) est créée dans .data/ pour que le projet démarre sans rien installer.
export type Db = ReturnType<typeof drizzlePg<typeof schema>>;

const globalForDb = globalThis as unknown as { clipboostDb?: Promise<Db> };

async function connect(): Promise<Db> {
  if (process.env.DATABASE_URL) {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
    // Connexion inactive fermée par le serveur (base mise en veille par l'hébergeur, redémarrage, base supprimée) : le pool
    // l'a déjà retirée et en ouvre une neuve à la requête suivante. Sans ce gestionnaire, l'erreur arrêterait le processus.
    pool.on("error", (err) => console.warn(`[db] Connexion PostgreSQL inactive fermée par le serveur, remplacée à la requête suivante : ${err.message}`));
    return drizzlePg(pool, { schema });
  }
  if (process.env.NODE_ENV === "production") throw new Error("DATABASE_URL est obligatoire en production");
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const client = new PGlite(process.env.PGLITE_DIR ?? ".data/pglite");
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  // Registre des mouvements d'argent : ouvert une fois après sa migration (mouvements antérieurs repris), comme db:migrate.
  const { openLedgerOnce } = await import("../services/ledger");
  await openLedgerOnce(db as unknown as Db);
  return db as unknown as Db;
}

export function getDb(): Promise<Db> {
  globalForDb.clipboostDb ??= connect();
  return globalForDb.clipboostDb;
}

/** Erreur PostgreSQL de clé unique (23505), éventuellement enveloppée par le pilote (PGlite, node-postgres). */
export const isUniqueViolation = (err: unknown): boolean => {
  const e = err as { code?: string; cause?: unknown } | null;
  return !!e && (e.code === "23505" || (e.cause !== undefined && e.cause !== err && isUniqueViolation(e.cause)));
};

export { schema };
