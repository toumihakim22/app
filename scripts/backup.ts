// Sauvegardes chiffrées de la base PostgreSQL (npm run db:backup, npm run db:restore ; README « Sauvegardes et
// restauration »).
// - Sauvegarde : copie logique par pg_dump des schémas public (toutes les données de l'application) et drizzle (journal des
//   migrations), prise dans un instantané figé de la base (les écritures pendant la copie n'y entrent pas), avec un
//   manifeste calculé dans le même instantané : nombre de lignes et empreinte du contenu de chaque table, valeur de chaque
//   séquence. Le tout est chiffré (AES-256-GCM, clé dérivée de BACKUP_PASSPHRASE par scrypt, en-tête authentifié) dans un
//   seul fichier, écrit sous un nom provisoire puis renommé : un fichier « .backup » est toujours complet.
// - Restauration : le fichier est déchiffré et authentifié en entier avant toute écriture (phrase secrète incorrecte ou
//   fichier altéré : refusé), restauré dans une base vide seulement, en une seule transaction (une erreur n'y laisse rien),
//   puis la base restaurée est comparée au manifeste, table par table.
// Les outils pg_dump et pg_restore de PostgreSQL doivent être installés, d'une version au moins égale à celle du serveur
// (PG_BIN : leur dossier, sinon ceux du PATH).
import { spawn } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { appendFileSync, closeSync, createReadStream, createWriteStream, mkdirSync, mkdtempSync, openSync, readdirSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Client, type ClientBase } from "pg";
import { BRAND_SLUG } from "../lib/brand";

/** Schémas sauvegardés : données de l'application (public) et journal des migrations (drizzle). */
export const SCHEMAS = ["public", "drizzle"];

/** Fichier : MAGIC, version, sel (16 octets), nonce (12), contenu chiffré, étiquette d'authentification (16). */
const MAGIC = Buffer.from("CBBACKUP"), VERSION = 1, SALT = 16, IV = 12, TAG = 16;
const HEADER = MAGIC.length + 1 + SALT + IV;
/** Manifeste au plus de 10 Mo : au-delà, la longueur lue vient d'une mauvaise clé ou d'un fichier altéré. */
const MAX_MANIFEST = 10_000_000;
export const MIN_PASSPHRASE = 16;
const UNREADABLE = "Sauvegarde illisible : phrase secrète incorrecte, ou fichier incomplet ou altéré.";

/** Contenu d'une table : nombre de lignes et somme des empreintes MD5 de ses lignes (indépendante de leur ordre). */
export type TableSum = { table: string; rows: number; checksum: string };
export type SequenceValue = { sequence: string; value: string; called: boolean };
export type Manifest = { format: 1; createdAt: string; serverVersion: string; schemas: string[]; tables: TableSum[]; sequences: SequenceValue[] };

const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;

/** Clé AES-256 dérivée de la phrase secrète et du sel du fichier (scrypt, environ 32 Mo de mémoire). */
const deriveKey = (passphrase: string, salt: Buffer) => scryptSync(passphrase, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

/**
 * Manifeste de la base, dans la transaction en cours de `client` (même instantané que pg_dump pour une sauvegarde).
 * Le texte des lignes est rendu indépendant des réglages de la session (fuseau horaire, format des dates).
 */
export async function databaseManifest(client: ClientBase): Promise<Manifest> {
  for (const setting of ["timezone = 'UTC'", "datestyle = 'ISO, YMD'", "intervalstyle = 'postgres'", "extra_float_digits = 1", "bytea_output = 'hex'"]) {
    await client.query(`set local ${setting}`);
  }
  const [{ version }] = (await client.query<{ version: string }>("select current_setting('server_version') as version")).rows;
  const relations = async (kinds: string[]) => (await client.query<{ schema: string; name: string }>(
    `select n.nspname as schema, c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind = any($1) and n.nspname = any($2) order by 1, 2`, [kinds, SCHEMAS])).rows;
  const tables: TableSum[] = [];
  for (const { schema, name } of await relations(["r", "p"])) {
    const [row] = (await client.query<{ rows: string; checksum: string }>(
      `select count(*)::text as rows, coalesce(sum(('x' || substr(md5(t::text), 1, 15))::bit(60)::bigint), 0)::text as checksum
       from ${ident(schema)}.${ident(name)} t`)).rows;
    tables.push({ table: `${schema}.${name}`, rows: Number(row.rows), checksum: row.checksum });
  }
  const sequences: SequenceValue[] = [];
  for (const { schema, name } of await relations(["S"])) {
    const [row] = (await client.query<{ value: string; called: boolean }>(`select last_value::text as value, is_called as called from ${ident(schema)}.${ident(name)}`)).rows;
    sequences.push({ sequence: `${schema}.${name}`, value: row.value, called: row.called });
  }
  return { format: 1, createdAt: new Date().toISOString(), serverVersion: version, schemas: SCHEMAS, tables, sequences };
}

/** Différences entre la base attendue (manifeste de la sauvegarde) et la base restaurée ; vide si elles sont identiques. */
export function compareManifests(expected: Manifest, actual: Manifest): string[] {
  const diffs: string[] = [];
  const byName = <T extends Record<K, string>, K extends keyof T>(list: T[], key: K) => new Map(list.map((x) => [x[key], x]));
  const want = byName(expected.tables, "table"), got = byName(actual.tables, "table");
  for (const [name, t] of want) {
    const r = got.get(name);
    if (!r) diffs.push(`${name} : table absente`);
    else if (r.rows !== t.rows) diffs.push(`${name} : ${r.rows} lignes au lieu de ${t.rows}`);
    else if (r.checksum !== t.checksum) diffs.push(`${name} : contenu différent (même nombre de lignes)`);
  }
  for (const name of got.keys()) if (!want.has(name)) diffs.push(`${name} : table en trop`);
  const seqWant = byName(expected.sequences, "sequence"), seqGot = byName(actual.sequences, "sequence");
  for (const [name, s] of seqWant) {
    const r = seqGot.get(name);
    if (!r) diffs.push(`${name} : séquence absente`);
    else if (r.value !== s.value || r.called !== s.called) diffs.push(`${name} : séquence à ${r.value} au lieu de ${s.value}`);
  }
  for (const name of seqGot.keys()) if (!seqWant.has(name)) diffs.push(`${name} : séquence en trop`);
  return diffs;
}

/** Chiffre `manifest` puis le flux `dump` dans `file` (droits 600). */
export async function encryptBackup(file: string, passphrase: string, manifest: Manifest, dump: AsyncIterable<Buffer> | Readable) {
  const salt = randomBytes(SALT), iv = randomBytes(IV);
  const header = Buffer.concat([MAGIC, Buffer.from([VERSION]), salt, iv]);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(passphrase, salt), iv);
  cipher.setAAD(header);
  const json = Buffer.from(JSON.stringify(manifest), "utf8"), length = Buffer.alloc(4);
  length.writeUInt32BE(json.length);
  writeFileSync(file, header, { mode: 0o600 });
  await pipeline(async function* () {
    yield length;
    yield json;
    for await (const chunk of dump) yield chunk as Buffer;
  }, cipher, createWriteStream(file, { flags: "a" }));
  appendFileSync(file, cipher.getAuthTag());
}

/**
 * Déchiffre `file` : écrit l'archive de pg_dump dans `dumpFile` et renvoie le manifeste. L'étiquette d'authentification
 * est contrôlée à la fin : en cas d'échec, `dumpFile` est supprimé et rien n'est renvoyé.
 */
export async function decryptBackup(file: string, passphrase: string, dumpFile: string): Promise<Manifest> {
  const size = statSync(file).size;
  if (size < HEADER + 4 + TAG) throw new Error(UNREADABLE);
  const header = Buffer.alloc(HEADER), tag = Buffer.alloc(TAG), fd = openSync(file, "r");
  try {
    readSync(fd, header, 0, HEADER, 0);
    readSync(fd, tag, 0, TAG, size - TAG);
  } finally {
    closeSync(fd);
  }
  if (!header.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("Ce fichier n'est pas une sauvegarde de la base.");
  if (header[MAGIC.length] !== VERSION) throw new Error(`Format de sauvegarde inconnu (version ${header[MAGIC.length]}).`);
  const salt = header.subarray(MAGIC.length + 1, MAGIC.length + 1 + SALT), iv = header.subarray(MAGIC.length + 1 + SALT);
  const decipher = createDecipheriv("aes-256-gcm", deriveKey(passphrase, salt), iv);
  decipher.setAAD(header);
  decipher.setAuthTag(tag);
  let head: Buffer = Buffer.alloc(0), manifest: Manifest | undefined;
  try {
    await pipeline(createReadStream(file, { start: HEADER, end: size - TAG - 1 }), decipher, async function* (source: AsyncIterable<Buffer>) {
      for await (const chunk of source) {
        if (manifest) {
          yield chunk;
          continue;
        }
        head = Buffer.concat([head, chunk]);
        if (head.length < 4) continue;
        const length = head.readUInt32BE(0);
        if (length > MAX_MANIFEST) throw new Error(UNREADABLE);
        if (head.length < 4 + length) continue;
        manifest = JSON.parse(head.subarray(4, 4 + length).toString("utf8")) as Manifest;
        if (head.length > 4 + length) yield head.subarray(4 + length);
      }
    }, createWriteStream(dumpFile, { mode: 0o600 }));
  } catch {
    rmSync(dumpFile, { force: true });
    throw new Error(UNREADABLE);
  }
  if (!manifest || manifest.format !== 1) throw new Error(UNREADABLE);
  return manifest;
}

/** Adresse de connexion pour pg_dump et pg_restore : le mot de passe passe par PGPASSWORD, jamais dans la ligne de commande. */
function connection(url: string) {
  const u = new URL(url), password = decodeURIComponent(u.password);
  u.password = "";
  return { dbname: u.toString(), env: { ...process.env, ...(password ? { PGPASSWORD: password } : {}) } };
}

const tool = (name: "pg_dump" | "pg_restore") => (process.env.PG_BIN ? join(process.env.PG_BIN, name) : name);

/** Lance un outil de PostgreSQL ; `onStdout` reçoit sa sortie. Erreur avec sa sortie d'erreur s'il échoue. */
function run(name: "pg_dump" | "pg_restore", args: string[], env: NodeJS.ProcessEnv, onStdout?: (stdout: Readable) => Promise<void>) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(tool(name), args, { env, stdio: ["ignore", onStdout ? "pipe" : "ignore", "pipe"] });
    let stderr = "", consumed: Promise<void> = Promise.resolve();
    child.stderr?.on("data", (d) => (stderr += d));
    if (onStdout) consumed = onStdout(child.stdout!);
    child.on("error", (err) => reject(new Error(`${name} introuvable ou impossible à lancer (${err.message}) : installez les outils de PostgreSQL ou indiquez leur dossier dans PG_BIN.`)));
    child.on("close", (code) => {
      consumed.then(() => (code === 0 ? resolve() : reject(new Error(`${name} a échoué (code ${code}) : ${stderr.trim()}`))), reject);
    });
  });
}

/** Nom d'une sauvegarde : « loop-20261130-184500Z.backup » (heure UTC). */
export const backupName = (at: Date) => `${BRAND_SLUG}-${at.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15)}Z.backup`;
/**
 * Sauvegardes reconnues dans le dossier : celles du nom actuel et celles d'avant LOOP (« clipboost-… »), triées par
 * leur date (partie AAAAMMJJ-HHMMSS du nom) et non par leur préfixe.
 */
const BACKUP_FILE = new RegExp(`^(?:${BRAND_SLUG}|clipboost)-(\\d{8}-\\d{6})Z\\.backup$`);
const backupDate = (f: string) => BACKUP_FILE.exec(f)?.[1] ?? "";

/**
 * Sauvegarde la base `url` dans le dossier `dir` (créé au besoin), puis n'y garde que les `keep` sauvegardes les plus
 * récentes (seuls les fichiers « <nom>-AAAAMMJJ-HHMMSSZ.backup » sont concernés).
 */
export async function createBackup({ url, dir, passphrase, keep }: { url: string; dir: string; passphrase: string; keep: number }) {
  if (passphrase.length < MIN_PASSPHRASE) throw new Error(`BACKUP_PASSPHRASE doit contenir au moins ${MIN_PASSPHRASE} caractères.`);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, backupName(new Date())), part = `${file}.part`;
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    // Instantané figé de la base, partagé avec pg_dump : manifeste et copie voient exactement les mêmes données.
    await client.query("begin isolation level repeatable read read only");
    const [{ snapshot }] = (await client.query<{ snapshot: string }>("select pg_export_snapshot() as snapshot")).rows;
    const manifest = await databaseManifest(client);
    const { dbname, env } = connection(url);
    await run("pg_dump", ["--format=custom", `--snapshot=${snapshot}`, ...SCHEMAS.map((s) => `--schema=${s}`), `--dbname=${dbname}`], env,
      (stdout) => encryptBackup(part, passphrase, manifest, stdout));
    await client.query("commit");
    renameSync(part, file);
    const removed = readdirSync(dir).filter((f) => BACKUP_FILE.test(f)).sort((a, b) => backupDate(b).localeCompare(backupDate(a))).slice(Math.max(1, keep));
    for (const old of removed) rmSync(join(dir, old));
    return { file, bytes: statSync(file).size, manifest, removed };
  } catch (err) {
    rmSync(part, { force: true });
    throw err;
  } finally {
    await client.end();
  }
}

/** Manifeste de la base `url` (dans une transaction en lecture seule). */
export async function manifestOf(url: string) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("begin isolation level repeatable read read only");
    const manifest = await databaseManifest(client);
    await client.query("commit");
    return manifest;
  } finally {
    await client.end();
  }
}

/** Contrôle d'un fichier de sauvegarde sans rien restaurer : phrase secrète, intégrité, manifeste. */
export async function checkBackup(file: string, passphrase: string) {
  const dir = mkdtempSync(join(tmpdir(), "sauvegarde-"));
  try {
    const manifest = await decryptBackup(file, passphrase, join(dir, "base.dump"));
    return { manifest, dumpBytes: statSync(join(dir, "base.dump")).size };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Restaure `file` dans la base vide `target`, puis la compare au manifeste. Refus si la base cible contient déjà des
 * tables, vues ou séquences dans les schémas sauvegardés, ou un schéma drizzle : une restauration n'écrase jamais rien.
 */
export async function restoreBackup({ file, passphrase, target }: { file: string; passphrase: string; target: string }) {
  const dir = mkdtempSync(join(tmpdir(), "restauration-")), dump = join(dir, "base.dump");
  try {
    const manifest = await decryptBackup(file, passphrase, dump);
    const client = new Client({ connectionString: target });
    await client.connect();
    try {
      const [{ objects }] = (await client.query<{ objects: number }>(
        `select count(*)::integer as objects from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = any($1) and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')`, [SCHEMAS])).rows;
      const [{ drizzle }] = (await client.query<{ drizzle: boolean }>("select exists (select 1 from pg_namespace where nspname = 'drizzle') as drizzle")).rows;
      if (objects > 0 || drizzle) throw new Error("La base cible n'est pas vide : la restauration se fait dans une base neuve (créez-la, puis relancez). Rien n'a été modifié.");
    } finally {
      await client.end();
    }
    // Le schéma public existe déjà dans une base neuve (« schema "public" already exists ») : son entrée et son commentaire
    // sont retirés de la liste à restaurer.
    const { dbname, env } = connection(target);
    let list = "";
    await run("pg_restore", ["--list", dump], env, async (stdout) => {
      for await (const chunk of stdout) list += chunk;
    });
    const listFile = join(dir, "liste.txt");
    writeFileSync(listFile, list.split("\n").filter((line) => !/^\d+; \d+ \d+ (SCHEMA - public|COMMENT - SCHEMA public) /.test(line)).join("\n"));
    await run("pg_restore", ["--no-owner", "--no-privileges", "--exit-on-error", "--single-transaction", `--use-list=${listFile}`, `--dbname=${dbname}`, dump], env);
    const restored = await manifestOf(target);
    return { manifest, restored, diffs: compareManifests(manifest, restored) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
