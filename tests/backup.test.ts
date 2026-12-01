// Sauvegardes chiffrées de la base (scripts/backup.ts). Sans base : chiffrement et déchiffrement à l'identique, phrase
// secrète incorrecte, fichier altéré, tronqué ou étranger refusés sans rien laisser, comparaison des manifestes. Avec
// TEST_DATABASE_URL (PostgreSQL, la CI) et pg_dump : vraie sauvegarde d'une base migrée et remplie, sauvegardes anciennes
// supprimées au-delà du nombre gardé, restauration dans une base neuve par un rôle sans droits de superutilisateur,
// base restaurée identique (lignes, contenu, séquences), base non vide refusée sans être touchée, différence détectée.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client, Pool } from "pg";
import * as schema from "../lib/server/db/schema";
import { newId } from "../lib/server/ids";
import { backupName, checkBackup, compareManifests, createBackup, decryptBackup, encryptBackup, manifestOf, restoreBackup, type Manifest } from "../scripts/backup";

const dir = mkdtempSync(join(tmpdir(), "cb-sauvegardes-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const PASS = "phrase-secrete-des-tests-0123";
const MANIFEST: Manifest = {
  format: 1, createdAt: "2026-11-30T12:00:00.000Z", serverVersion: "16.4", schemas: ["public", "drizzle"],
  tables: [{ table: "public.users", rows: 2, checksum: "123" }, { table: "public.campaigns", rows: 0, checksum: "0" }],
  sequences: [{ sequence: "drizzle.__drizzle_migrations_id_seq", value: "20", called: true }],
};
const UNREADABLE = { message: "Sauvegarde illisible : phrase secrète incorrecte, ou fichier incomplet ou altéré." };

async function encrypted(name: string, content: Buffer) {
  const file = join(dir, name);
  // Archive envoyée par morceaux, comme la sortie de pg_dump.
  await encryptBackup(file, PASS, MANIFEST, (async function* () {
    for (let i = 0; i < content.length; i += 65_536) yield content.subarray(i, i + 65_536);
  })());
  return file;
}

test("chiffrement : archive et manifeste rendus à l'identique ; mauvaise phrase, fichier altéré, tronqué ou étranger refusés", async () => {
  const content = randomBytes(1_000_000), file = await encrypted("essai.backup", content), out = join(dir, "essai.dump");
  const raw = readFileSync(file);
  assert.equal(raw.subarray(0, 8).toString(), "CBBACKUP");
  assert.ok(!raw.includes(content.subarray(0, 64)), "archive en clair dans le fichier");
  assert.deepEqual(await decryptBackup(file, PASS, out), MANIFEST);
  assert.ok(readFileSync(out).equals(content));
  rmSync(out);
  await assert.rejects(decryptBackup(file, "une-autre-phrase-secrete", out), UNREADABLE);
  assert.equal(existsSync(out), false, "archive partielle laissée après un échec");
  // Un octet changé au milieu, dans l'en-tête authentifié (sel) ou dans l'étiquette finale ; fichier tronqué.
  for (const [label, at] of [["contenu", raw.length >> 1], ["sel", 10], ["étiquette", raw.length - 1]] as const) {
    const altered = Buffer.from(raw);
    altered[at] ^= 0x01;
    writeFileSync(join(dir, "altere.backup"), altered);
    await assert.rejects(decryptBackup(join(dir, "altere.backup"), PASS, out), UNREADABLE, `octet changé : ${label}`);
    assert.equal(existsSync(out), false, label);
  }
  writeFileSync(join(dir, "tronque.backup"), raw.subarray(0, raw.length - 100));
  await assert.rejects(decryptBackup(join(dir, "tronque.backup"), PASS, out), UNREADABLE);
  writeFileSync(join(dir, "court.backup"), raw.subarray(0, 40));
  await assert.rejects(decryptBackup(join(dir, "court.backup"), PASS, out), UNREADABLE);
  writeFileSync(join(dir, "autre.backup"), Buffer.concat([Buffer.from("PGDMP"), randomBytes(200)]));
  await assert.rejects(decryptBackup(join(dir, "autre.backup"), PASS, out), { message: "Ce fichier n'est pas une sauvegarde de la base." });
  const { manifest, dumpBytes } = await checkBackup(file, PASS);
  assert.deepEqual([manifest, dumpBytes], [MANIFEST, content.length]);
});

test("comparaison : table absente ou en trop, lignes, contenu et séquences différents", () => {
  assert.deepEqual(compareManifests(MANIFEST, structuredClone(MANIFEST)), []);
  const changed = structuredClone(MANIFEST);
  changed.tables[0].checksum = "124";
  changed.tables[1].rows = 1;
  changed.tables.push({ table: "public.extra", rows: 0, checksum: "0" });
  changed.sequences[0].value = "19";
  assert.deepEqual(compareManifests(MANIFEST, changed), [
    "public.users : contenu différent (même nombre de lignes)",
    "public.campaigns : 1 lignes au lieu de 0",
    "public.extra : table en trop",
    "drizzle.__drizzle_migrations_id_seq : séquence à 19 au lieu de 20",
  ]);
  assert.deepEqual(compareManifests(MANIFEST, { ...MANIFEST, tables: [], sequences: [] }), [
    "public.users : table absente", "public.campaigns : table absente", "drizzle.__drizzle_migrations_id_seq : séquence absente",
  ]);
  assert.match(backupName(new Date("2026-11-30T18:45:07.123Z")), /^[a-z0-9-]+-20261130-184507Z\.backup$/);
});

const server = process.env.TEST_DATABASE_URL;
const pgDump = (() => {
  try {
    return execFileSync(process.env.PG_BIN ? join(process.env.PG_BIN, "pg_dump") : "pg_dump", ["--version"]).toString().trim();
  } catch {
    return null;
  }
})();
const skip = !server ? "TEST_DATABASE_URL non définie (PostgreSQL)" : !pgDump ? "pg_dump introuvable" : false;

test("vraie sauvegarde et vraie restauration sur PostgreSQL, par un rôle sans droits de superutilisateur", { skip }, async () => {
  const admin = new Client({ connectionString: server });
  await admin.connect();
  const suffix = `${process.pid}_${randomBytes(3).toString("hex")}`, role = `restaurateur_${suffix}`;
  const source = `cb_sauvegarde_${suffix}`, target = `cb_restauration_${suffix}`;
  const urlOf = (db: string, user?: string) => {
    const u = new URL(server!);
    u.pathname = `/${db}`;
    if (user) [u.username, u.password] = [user, "mot-de-passe-du-role"];
    return u.toString();
  };
  try {
    await admin.query(`create database "${source}"`);
    await admin.query(`create role "${role}" login password 'mot-de-passe-du-role'`);
    await admin.query(`create database "${target}" owner "${role}"`);
    // Base source migrée, avec des valeurs piégeuses : guillemets, retours à la ligne, arabe, JSON, dates, valeurs nulles.
    const pool = new Pool({ connectionString: urlOf(source) }), db = drizzle(pool, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    const users = Array.from({ length: 40 }, (_, i) => ({
      id: newId(), role: "clipper" as const, email: `sauvegarde${i}@test.dz`, name: i % 2 ? `Zoé « L'Algéroise » ${i}\nligne 2` : `ياسين ${i}`,
      passwordHash: "x", handles: { tiktok: `@essai_${i}`, instagram: "", youtube: "", facebook: "" }, createdAt: new Date(Date.UTC(2026, 10, 1 + (i % 28), 13, 7, 9, 123)),
    }));
    await db.insert(schema.users).values(users);
    await pool.end();
    const backups = join(dir, "base");
    const first = await createBackup({ url: urlOf(source), dir: backups, passphrase: PASS, keep: 2 });
    assert.ok(first.manifest.tables.some((t) => t.table === "public.users" && t.rows === 40));
    assert.ok(first.manifest.tables.some((t) => t.table === "drizzle.__drizzle_migrations" && t.rows > 0));
    assert.equal(first.manifest.sequences.length, 1);
    // Deux sauvegardes de plus (noms à la seconde près) : seules les deux plus récentes restent.
    for (let i = 0; i < 2; i++) {
      await new Promise((r) => setTimeout(r, 1_100));
      await createBackup({ url: urlOf(source), dir: backups, passphrase: PASS, keep: 2 });
    }
    const kept = readdirSync(backups).sort();
    assert.equal(kept.length, 2);
    assert.ok(!kept.includes(first.file.split("/").pop()!), "la plus ancienne aurait dû être supprimée");
    const file = join(backups, kept[1]);
    // Restauration par le propriétaire de la base neuve, sans droits de superutilisateur (comme chez un hébergeur).
    const restored = await restoreBackup({ file, passphrase: PASS, target: urlOf(target, role) });
    assert.deepEqual(restored.diffs, []);
    assert.deepEqual(compareManifests(await manifestOf(urlOf(source)), restored.restored), []);
    // Base non vide : refusée avant toute écriture.
    await assert.rejects(restoreBackup({ file, passphrase: PASS, target: urlOf(target, role) }), { message: /^La base cible n'est pas vide : la restauration se fait dans une base neuve/ });
    await assert.rejects(restoreBackup({ file, passphrase: "mauvaise-phrase-secrete", target: urlOf(target, role) }), UNREADABLE);
    // Une ligne changée après coup est détectée.
    const check = new Client({ connectionString: urlOf(target, role) });
    await check.connect();
    await check.query("update users set name = name || ' (modifié)' where email = 'sauvegarde3@test.dz'");
    await check.end();
    assert.deepEqual(compareManifests(restored.manifest, await manifestOf(urlOf(target, role))), ["public.users : contenu différent (même nombre de lignes)"]);
  } finally {
    for (const db of [source, target]) await admin.query(`drop database if exists "${db}" with (force)`);
    await admin.query(`drop role if exists "${role}"`);
    await admin.end();
  }
});
