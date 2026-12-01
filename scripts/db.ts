// Connexion pour les scripts (migrations, données initiales) : PostgreSQL si DATABASE_URL, sinon PGlite. Les migrations
// sont suivies de l'ouverture du registre des mouvements d'argent, une seule fois par base (openLedgerOnce).
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import * as schema from "../lib/server/db/schema";
import { openLedgerOnce } from "../lib/server/services/ledger";

export async function openDb() {
  if (process.env.DATABASE_URL) {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    const db = drizzlePg(pool, { schema });
    const migrate = async () => {
      await migratePg(db, { migrationsFolder: "drizzle" });
      await openLedgerOnce(db);
    };
    return { db, migrate, close: () => pool.end() };
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const client = new PGlite(process.env.PGLITE_DIR ?? ".data/pglite");
  const db = drizzle(client, { schema });
  const pgDb = db as unknown as ReturnType<typeof drizzlePg<typeof schema>>;
  const migrateAll = async () => {
    await migrate(db, { migrationsFolder: "drizzle" });
    await openLedgerOnce(pgDb);
  };
  return { db: pgDb, migrate: migrateAll, close: () => client.close() };
}
