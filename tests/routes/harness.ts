// Tests des vraies routes de l'API (app/api/**/route.ts), appelées dans le processus du test avec une vraie requête
// HTTP (NextRequest) : enveloppe route() (CSRF, erreurs JSON), schémas zod, session par cookie, rôles, services et base.
// Seul le transport des cookies est remplacé (next-headers.ts) ; la base est dédiée au fichier de test :
// - TEST_DATABASE_URL (PostgreSQL, la CI) : une base neuve est créée sur ce serveur, migrée, puis supprimée à la fin ;
// - sinon, une base PGlite dans un dossier temporaire (migrée par getDb), effacée à la fin.
// Lancement : npm run test:routes (tsx avec tests/routes/tsconfig.json, qui redirige `next/headers` vers next-headers.ts).
import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server";
import { requestJar, type CookieJar } from "./next-headers";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const ORIGIN = "http://localhost:3000";

// ── Table des routes, comme le routeur de Next.js : app/api/clips/[id]/review/route.ts → /api/clips/:id/review ──
type Entry = { pattern: RegExp; names: string[]; file: string };

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name);
    if (d.isDirectory()) return routeFiles(p);
    return d.name === "route.ts" ? [p] : [];
  });
}

const entries: Entry[] = routeFiles(join(ROOT, "app", "api")).map((file) => {
  const names: string[] = [];
  const source = relative(join(ROOT, "app"), dirname(file)).split(sep).map((segment) => {
    const param = /^\[(\w+)\]$/.exec(segment);
    if (!param) return segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    names.push(param[1]);
    return "([^/]+)";
  }).join("/");
  return { pattern: new RegExp(`^/${source}$`), names, file };
  // Un segment fixe passe avant un paramètre (/api/credit/checkout avant /api/credit/checkout/[id]).
}).sort((a, b) => a.names.length - b.names.length);

type Handler = (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

export type ApiResult<T = any> = { status: number; data: T; headers: Headers }; // eslint-disable-line @typescript-eslint/no-explicit-any
export type CallOptions = { headers?: Record<string, string>; raw?: string };

/**
 * Client de test : ses cookies (session) sont gardés d'une requête à l'autre, comme un navigateur. L'adresse IP
 * (x-forwarded-for) distingue les clients pour les limites de requêtes. `origin` : en-tête Origin envoyé (null : aucun).
 */
export function client({ ip = "203.0.113.10", origin = ORIGIN as string | null } = {}) {
  const jar: CookieJar = new Map();
  async function call<T = any>(method: string, path: string, body?: unknown, options: CallOptions = {}): Promise<ApiResult<T>> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const url = new URL(path, ORIGIN);
    const entry = entries.find((e) => e.pattern.test(url.pathname));
    if (!entry) throw new Error(`Aucune route pour ${url.pathname}`);
    const mod = (await import(entry.file)) as Record<string, unknown>;
    const handler = mod[method] as Handler | undefined;
    if (typeof handler !== "function") return { status: 405, data: { error: "Méthode non autorisée" } as T, headers: new Headers() };
    const match = entry.pattern.exec(url.pathname)!;
    const params = Object.fromEntries(entry.names.map((n, i) => [n, decodeURIComponent(match[i + 1])]));
    const payload = options.raw ?? (body === undefined ? undefined : JSON.stringify(body));
    const headers: Record<string, string> = { host: url.host, "x-forwarded-for": ip, ...(origin ? { origin } : {}), ...(payload !== undefined ? { "content-type": "application/json" } : {}), ...options.headers };
    const req = new NextRequest(url, { method, headers, body: payload });
    const res = await requestJar.run(jar, () => handler(req, { params: Promise.resolve(params) }));
    const type = res.headers.get("content-type") ?? "";
    const data = type.includes("application/json") ? await res.json() : type.startsWith("text/") ? await res.text() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data: data as T, headers: res.headers };
  }
  return Object.assign(call, { jar });
}
export type Client = ReturnType<typeof client>;

/**
 * Requêtes simultanées (verrous, doublons) : sur PostgreSQL, ouvre d'abord `n` connexions du pool pour qu'elles partent
 * vraiment en même temps (une connexion à ouvrir retarderait les suivantes). PGlite n'a qu'une connexion : rien à faire.
 */
export async function warmPool(n = 5) {
  if (!process.env.DATABASE_URL) return;
  const { getDb } = await import("../../lib/server/db");
  const { sql } = await import("drizzle-orm");
  const db = await getDb();
  await Promise.all(Array.from({ length: n }, () => db.execute(sql`select pg_sleep(0.05)`)));
}

/** Code d'une réponse en erreur, avec son message : « 403 Accès refusé ». */
export const statusOf = (r: ApiResult) => `${r.status}${r.data && typeof r.data === "object" && "error" in r.data ? ` ${r.data.error}` : ""}`;

// ── Base dédiée au fichier de test ──
export function setEnv(vars: Record<string, string | undefined>) {
  const env = process.env as Record<string, string | undefined>;
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
}

/** Base dédiée au fichier de test (testDb), préparée avant ses tests et supprimée après. */
export function withTestDb(prefix: string) {
  let cleanup: (() => Promise<void>) | undefined;
  before(async () => {
    cleanup = await testDb(prefix);
  });
  after(async () => {
    await cleanup?.();
  });
}

/**
 * Prépare la base du fichier de test avant le premier getDb() et renvoie de quoi la supprimer.
 * Les variables d'environnement qui changeraient le comportement du serveur sont effacées (clés d'API, Resend, Chargily,
 * CRON_SECRET, Vercel, adresses des alertes, boîte unique et double authentification facultative du staging) ; NODE_ENV
 * vaut « test » : modes simulés permis, comme dans les autres tests.
 */
export async function testDb(prefix: string): Promise<() => Promise<void>> {
  for (const k of Object.keys(process.env)) {
    if (/^(YOUTUBE|INSTAGRAM|FACEBOOK|TIKTOK|RESEND|CHARGILY|GOOGLE|APPLE|DISCORD)_|^(CRON_SECRET|CODE_SECRET|TRUSTED_PROXY_HOPS|VERCEL_ENV|VERCEL|APP_URL|EMAIL_FROM|EMAIL_REDIRECT_TO|ADMIN_2FA_OPTIONAL|ALERT_EMAIL|DATABASE_URL|PGLITE_DIR)$/.test(k)) setEnv({ [k]: undefined });
  }
  setEnv({ NODE_ENV: "test" });
  const server = process.env.TEST_DATABASE_URL;
  if (!server) {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    process.env.PGLITE_DIR = join(dir, "db");
    return async () => rmSync(dir, { recursive: true, force: true });
  }
  const pg = (await import("pg")).default;
  const name = `${prefix.replace(/[^a-z0-9]/gi, "_").toLowerCase()}${process.pid}_${randomBytes(4).toString("hex")}`;
  const admin = new pg.Client({ connectionString: server });
  await admin.connect();
  await admin.query(`create database "${name}"`);
  await admin.end();
  const url = new URL(server);
  url.pathname = `/${name}`;
  process.env.DATABASE_URL = url.toString();
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const { migrate } = await import("drizzle-orm/node-postgres/migrator");
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  await migrate(drizzle(pool), { migrationsFolder: join(ROOT, "drizzle") });
  await pool.end();
  return async () => {
    const { getDb } = await import("../../lib/server/db");
    await ((await getDb()).$client as { end?: () => Promise<void> }).end?.();
    const drop = new pg.Client({ connectionString: server });
    await drop.connect();
    await drop.query(`drop database if exists "${name}" with (force)`);
    await drop.end();
  };
}
