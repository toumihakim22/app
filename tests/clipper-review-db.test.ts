// Migration 0030 (vérification des clippers) sur une base PGlite neuve dans un dossier temporaire : les clippers déjà
// inscrits passent « en attente d'examen », comme un nouvel inscrit ; les agences gardent leur badge tel quel ; un compte
// supprimé (anonymisé) n'est pas concerné ; rien n'est effacé, et l'historique de l'examen commence vide.
import assert from "node:assert/strict";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "../lib/server/db";
import { tempPglite } from "./fixtures";

after(tempPglite("loop-clipper-review-"));

test("migration 0030 : clippers existants « en attente d'examen », badges des agences et comptes supprimés inchangés", async () => {
  // Base au schéma d'avant (migrations 0000 à 0029), avec des comptes déjà enregistrés.
  const old = join(dirname(process.env.PGLITE_DIR!), "drizzle-0029");
  cpSync("drizzle", old, { recursive: true });
  const journal = JSON.parse(readFileSync(join(old, "meta/_journal.json"), "utf8"));
  journal.entries = journal.entries.filter((e: { idx: number }) => e.idx <= 29);
  writeFileSync(join(old, "meta/_journal.json"), JSON.stringify(journal));
  const client = new PGlite(process.env.PGLITE_DIR);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: old });
  await client.query(`insert into users (id, role, email, password_hash, name, verification, verification_note, anonymized_at, status) values
    ('cl', 'clipper', 'cl@test.dz', '', 'Clipper', 'none', null, null, 'Actif'),
    ('suspendu', 'clipper', 'su@test.dz', '', 'Clipper suspendu', 'none', null, null, 'Suspendu'),
    ('supprime', 'clipper', 'del@test.dz', '', 'Compte supprimé', 'none', null, now(), 'Suspendu'),
    ('ag', 'agence', 'ag@test.dz', '', 'Agence', 'none', null, null, 'Actif'),
    ('demande', 'agence', 'dem@test.dz', '', 'Agence qui demande', 'pending', 'Marque déposée.', null, 'Actif'),
    ('verifiee', 'agence', 'ver@test.dz', '', 'Agence vérifiée', 'verified', null, null, 'Actif'),
    ('refusee', 'agence', 'ref@test.dz', '', 'Agence refusée', 'rejected', 'Registre illisible', null, 'Actif'),
    ('equipe', 'admin', 'eq@test.dz', '', 'Équipe', 'none', null, null, 'Actif')`);

  await migrate(db, { migrationsFolder: "drizzle" });
  const rows = await db.select({ id: schema.users.id, verification: schema.users.verification, note: schema.users.verificationNote, status: schema.users.status }).from(schema.users).orderBy(schema.users.id);
  assert.deepEqual(rows.map((u) => [u.id, u.verification, u.note, u.status]), [
    ["ag", "none", null, "Actif"],
    ["cl", "pending", null, "Actif"],
    ["demande", "pending", "Marque déposée.", "Actif"],
    ["equipe", "none", null, "Actif"],
    ["refusee", "rejected", "Registre illisible", "Actif"],
    ["supprime", "none", null, "Suspendu"],
    ["suspendu", "pending", null, "Suspendu"],
    ["verifiee", "verified", null, "Actif"],
  ]);
  assert.equal((await db.select().from(schema.clipperReviews)).length, 0, "historique vide");
  await client.close();
});
