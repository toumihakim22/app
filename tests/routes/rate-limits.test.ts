// Limites de requêtes (lib/server/rate-limit.ts, table rate_limits) : partagées par les instances du serveur et gardées
// en base, comptées de façon atomique, refusées avec 429 et Retry-After ; chaque route concernée compte la bonne limite
// pour le bon sujet (adresse IP, compte, boîte mail) ; sujets gardés en empreinte seulement ; fenêtres écoulées oubliées.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { and, eq, gt, inArray, like, lte, sql } from "drizzle-orm";
import { getDb, schema } from "../../lib/server/db";
import { CODE_JUST_SENT, LIMITS, TOO_MANY, purgeExpiredRateLimits, rateLimit, rateLimitKey, type LimitName } from "../../lib/server/rate-limit";
import { mailboxKey } from "../../lib/server/rules";
import { PASSWORD, admin, fails, ok, signup, type Actor } from "./actors";
import { ROOT, client, warmPool, withTestDb, type ApiResult } from "./harness";

withTestDb("cb-routes-rate-limits-");

const R = schema.rateLimits;
let ipCount = 0;
/** Adresse IP neuve (aucune limite entamée). */
const freshIp = () => `192.0.2.${++ipCount}`;

/**
 * Limite `name` du sujet déjà atteinte, fenêtre en cours encore `secondsLeft` secondes (par défaut 10 minutes, ou toute
 * la fenêtre si elle est plus courte ; négatif : fenêtre écoulée) : la requête suivante est refusée.
 */
async function exhaust(name: LimitName, subject: string, secondsLeft = Math.min(600, LIMITS[name][1] / 1000)) {
  const db = await getDb(), values = { key: rateLimitKey(name, subject), count: LIMITS[name][0], resetAt: sql`now() + ${secondsLeft}::integer * interval '1 second'` };
  await db.insert(R).values(values).onConflictDoUpdate({ target: R.key, set: { count: values.count, resetAt: values.resetAt } });
}

/** Limite `name` remise à zéro pour tous ses sujets (la minute d'attente entre deux codes email, par exemple). */
const clear = async (name: LimitName) => (await getDb()).delete(R).where(like(R.key, `${name}:%`));

const rowOf = async (name: LimitName, subject: string) => (await (await getDb()).select().from(R).where(eq(R.key, rateLimitKey(name, subject))))[0];

/** Refus d'une limite : 429, message traduit par l'interface, Retry-After en secondes (au plus la fenêtre). */
function limited(r: ApiResult, name: LimitName) {
  fails(r, 429, name === "codeResend" ? CODE_JUST_SENT : TOO_MANY);
  const retry = Number(r.headers.get("retry-after"));
  assert.ok(Number.isInteger(retry) && retry >= 1 && retry <= LIMITS[name][1] / 1000, `Retry-After : ${r.headers.get("retry-after")}`);
}

test("connexion : 10 essais par adresse IP et email (majuscules comprises), puis 429 avec Retry-After ; une autre adresse IP peut encore essayer", async () => {
  const user = await signup("clipper"), ip = freshIp(), c = client({ ip });
  for (let i = 0; i < 10; i++) {
    const email = i % 2 ? user.email.toUpperCase() : user.email;
    fails(await c("POST", "/api/auth/login", { email, password: "Mauvais2026" }), 400, "Email ou mot de passe incorrect");
  }
  const r = await c("POST", "/api/auth/login", { email: user.email, password: PASSWORD });
  limited(r, "login");
  const retry = Number(r.headers.get("retry-after"));
  assert.ok(retry > 14 * 60, `fenêtre de 15 minutes : ${retry} s`);
  // Le bon mot de passe depuis une autre adresse IP : accepté (la limite par email, 30 par heure, n'est pas atteinte).
  ok(await client({ ip: freshIp() })("POST", "/api/auth/login", { email: user.email, password: PASSWORD }), "connexion depuis une autre adresse");
  // Aucun sujet en clair dans la table : ni l'adresse IP ni l'email.
  const keys = (await (await getDb()).select({ key: R.key }).from(R)).map((x) => x.key);
  assert.ok(keys.length > 0);
  for (const key of keys) {
    assert.match(key, /^[A-Za-z]+:[A-Za-z0-9_-]{43}$/);
    assert.ok(!key.includes(ip) && !key.toLowerCase().includes(user.email.split("@")[0]), key);
  }
});

test("chaque route compte sa limite pour son sujet : adresse IP, compte ou boîte mail", async () => {
  const team = await admin(), agency = await signup("agence"), clipper = await signup("clipper");
  const unknown = `inconnu-${Date.now()}@test.dz`, newcomer = `nouveau-${Date.now()}@test.dz`;
  const signupBody = (email: string) => ({ role: "clipper", name: "Nouveau", email, country: "Algérie", password: PASSWORD, terms: true });
  type Case = { limit: LimitName; subject: string; call: () => Promise<ApiResult> };
  const byIp = (limit: LimitName, method: string, path: string, body?: unknown): Case => {
    const ip = freshIp(), c = client({ ip });
    return { limit, subject: ip, call: () => c(method, path, body) };
  };
  const byUser = (limit: LimitName, actor: Actor, method: string, path: string, body?: unknown): Case => ({ limit, subject: actor.id, call: () => actor(method, path, body) });
  const login = (ip: string) => (email: string) => client({ ip })("POST", "/api/auth/login", { email, password: "Mauvais2026" });
  const ipA = freshIp(), ipB = freshIp(), ipC = freshIp(), ipD = freshIp(), ipE = freshIp();
  const cases: Case[] = [
    // Connexion : appareil qui essaie beaucoup de comptes, compte essayé depuis un appareil, compte essayé de partout.
    { limit: "loginIp", subject: ipA, call: () => login(ipA)(`autre-${Date.now()}@test.dz`) },
    { limit: "login", subject: `${ipB} ${clipper.email}`, call: () => login(ipB)(clipper.email.toUpperCase()) },
    { limit: "loginEmail", subject: clipper.email, call: () => login(ipC)(clipper.email) },
    // Inscription, code email, mot de passe oublié.
    byIp("signup", "POST", "/api/auth/signup", signupBody(`a-${Date.now()}@test.dz`)),
    { limit: "emailCode", subject: mailboxKey(newcomer), call: () => client({ ip: ipD })("POST", "/api/auth/signup", signupBody(newcomer.replace("@", "+bis@"))) },
    { limit: "codeResend", subject: mailboxKey(newcomer), call: () => client({ ip: freshIp() })("POST", "/api/auth/signup", signupBody(newcomer)) },
    byIp("verify", "POST", "/api/auth/verify", { email: newcomer, code: "000000" }),
    byIp("forgot", "POST", "/api/auth/forgot", { email: clipper.email }),
    // Compte inexistant : même refus qu'un compte inscrit (le mot de passe oublié ne révèle pas les comptes).
    { limit: "emailCode", subject: mailboxKey(unknown), call: () => client({ ip: ipE })("POST", "/api/auth/forgot", { email: unknown.toUpperCase() }) },
    byIp("reset", "POST", "/api/auth/reset", { email: clipper.email, code: "000000", password: PASSWORD }),
    byUser("password", clipper, "POST", "/api/auth/password", { current: "Mauvais2026", next: PASSWORD }),
    // Comptes sociaux, clips, recours, messages.
    byUser("social", clipper, "POST", "/api/social", { platform: "TikTok", handle: "limite" }),
    byUser("socialVerify", clipper, "POST", "/api/social/inconnu/verify"),
    byUser("clip", clipper, "POST", "/api/clips", {}),
    byUser("appeal", clipper, "POST", "/api/clips/inconnu/appeal", {}),
    byUser("message", clipper, "POST", "/api/campaigns/inconnue/messages", {}),
    // Actions financières.
    byUser("withdrawal", clipper, "POST", "/api/withdrawals", { amount: 1_000 }),
    byUser("profile", clipper, "PATCH", "/api/me", { payoutMethod: "CCP", payoutAccount: "0021234567 clé 89" }),
    byUser("credit", agency, "POST", "/api/credit", { amount: 10_000, method: "virement bancaire" }),
    byUser("checkout", agency, "POST", "/api/credit/checkout", { amount: 10_000, method: "edahabia" }),
    byUser("checkout", agency, "POST", "/api/credit/checkout/inconnu"),
    byUser("budget", agency, "POST", "/api/campaigns/inconnue/budget", { amount: 10_000 }),
    byUser("review", team, "POST", "/api/transactions/inconnue/review", { approve: false, reason: "Essai" }),
    byUser("trackViews", team, "POST", "/api/admin/track-views"),
    byIp("referral", "GET", "/api/referral/ABCDEFGH"),
  ];
  for (const { limit, subject, call } of cases) {
    // Limite non atteinte : la route répond normalement (succès ou erreur métier, jamais 429)…
    await clear("codeResend");
    const before = await call();
    assert.notEqual(before.status, 429, `${limit} : refusé avant la limite`);
    // … puis la même requête est refusée dès que la limite de ce sujet est atteinte (la minute d'attente entre deux
    // codes email est passée, sauf pour la tester elle-même).
    if (limit !== "codeResend") await clear("codeResend");
    await exhaust(limit, subject);
    limited(await call(), limit);
    // Limite remise à zéro : le cas suivant (même limite pour le même compte, comme les deux routes de paiement) repart de rien.
    await (await getDb()).delete(R).where(eq(R.key, rateLimitKey(limit, subject)));
  }
  // Les limites des actions financières sont propres à chaque compte : un autre clipper n'est pas touché.
  const other = await signup("clipper");
  assert.notEqual((await other("POST", "/api/withdrawals", { amount: 1_000 })).status, 429);
});

test("codes email : 5 par boîte mail et par heure, « +étiquette » comprise ; les inscriptions refusées avant l'envoi ne comptent pas", async () => {
  const email = `boite-${Date.now()}@test.dz`;
  const send = (address: string, password = PASSWORD) => client({ ip: freshIp() })("POST", "/api/auth/signup", { role: "clipper", name: "Boîte", email: address, country: "Algérie", password, terms: true });
  // Mot de passe trop faible : refusé avant l'envoi du code, non compté.
  for (let i = 0; i < 3; i++) assert.equal((await send(email, "faible")).status, 400);
  // Chaque envoi attend la minute imposée entre deux codes (simulée : limite « codeResend » remise à zéro).
  for (let i = 0; i < 5; i++) {
    await clear("codeResend");
    assert.match(ok(await send(i < 3 ? email : email.replace("@", `+${i}@`)), "code envoyé").data.devCode, /^\d{6}$/);
  }
  await clear("codeResend");
  limited(await send(email.toUpperCase()), "emailCode");
  // Mot de passe oublié : même limite, que le compte existe ou non. Le code de l'inscription compte déjà pour la boîte du
  // compte inscrit : 4 demandes de plus seulement.
  const user = await signup("clipper"), forgot = (address: string) => client({ ip: freshIp() })("POST", "/api/auth/forgot", { email: address });
  for (const [address, left] of [[user.email, 4], [`absent-${Date.now()}@test.dz`, 5]] as const) {
    for (let i = 0; i < left; i++) {
      await clear("codeResend");
      ok(await forgot(address), "demande de code");
    }
    await clear("codeResend");
    limited(await forgot(address), "emailCode");
  }
});

test("connexion avec Google, Apple ou Discord : trop de départs depuis une adresse IP, message dédié", async () => {
  const ip = freshIp(), c = client({ ip });
  // Fournisseur non configuré dans les tests : « config ». Limite atteinte : « rate », traduit par l'interface.
  const location = (r: ApiResult) => r.headers.get("location") ?? "";
  assert.match(location(await c("GET", "/api/auth/oauth/google?mode=login")), /oauth_error=config/);
  await exhaust("oauth", ip);
  const r = await c("GET", "/api/auth/oauth/google?mode=login");
  assert.equal(r.status, 303);
  assert.match(location(r), /\/espace\?oauth_error=rate#\/connexion$/);
});

test("comptage atomique : sur 25 requêtes simultanées, exactement le maximum passe", async () => {
  await warmPool(10);
  const results = await Promise.allSettled(Array.from({ length: 25 }, () => rateLimit("withdrawal", "simultané")));
  assert.equal(results.filter((x) => x.status === "fulfilled").length, LIMITS.withdrawal[0]);
  for (const x of results) if (x.status === "rejected") assert.equal(x.reason.status, 429);
  assert.equal((await rowOf("withdrawal", "simultané")).count, 25);
});

test("plusieurs instances du serveur partagent les mêmes limites (PostgreSQL)", { skip: !process.env.TEST_DATABASE_URL && "PGlite n'a qu'un processus : vérifié avec TEST_DATABASE_URL (CI)" }, async () => {
  // Un second processus (autre instance, autre connexion) compte en même temps que celui-ci : 10 requêtes passent en tout.
  const other = promisify(execFile)(process.execPath, ["--import", "tsx", join(ROOT, "tests", "routes", "rate-limit-instance.ts"), "password", "instances", "15"], { cwd: ROOT, env: process.env });
  await warmPool(10);
  const here = await Promise.allSettled(Array.from({ length: 15 }, () => rateLimit("password", "instances")));
  const there = JSON.parse((await other).stdout) as { passed: number; refused: number };
  assert.equal(here.filter((x) => x.status === "fulfilled").length + there.passed, LIMITS.password[0]);
  assert.equal(there.passed + there.refused, 15);
  assert.equal((await rowOf("password", "instances")).count, 30);
});

test("fenêtre écoulée : compteur remis à 1 ; une requête refusée ne prolonge pas la fenêtre ; purge des fenêtres écoulées", async () => {
  const db = await getDb();
  // Fenêtre écoulée : la requête passe et ouvre une nouvelle fenêtre.
  await exhaust("clip", "fin", -60);
  await rateLimit("clip", "fin");
  const fresh = await rowOf("clip", "fin");
  assert.equal(fresh.count, 1);
  assert.ok(fresh.resetAt.getTime() > Date.now() + LIMITS.clip[1] - 60_000, "nouvelle fenêtre d'une heure");
  // Fenêtre en cours, limite atteinte : refusée, et la fin de la fenêtre ne bouge pas.
  await exhaust("clip", "bloqué", 300);
  const { resetAt } = await rowOf("clip", "bloqué");
  await assert.rejects(rateLimit("clip", "bloqué"), (err: { status: number; headers: Record<string, string> }) => err.status === 429 && Number(err.headers["Retry-After"]) <= 300);
  assert.equal((await rowOf("clip", "bloqué")).resetAt.getTime(), resetAt.getTime());
  // Purge : seules les fenêtres écoulées disparaissent.
  await exhaust("referral", "ancienne-1", -300);
  await exhaust("referral", "ancienne-2", -3600);
  const expired = (await db.select({ key: R.key }).from(R).where(lte(R.resetAt, sql`now()`))).length;
  assert.ok(expired >= 2);
  assert.equal(await purgeExpiredRateLimits(), expired);
  assert.equal((await db.select({ key: R.key }).from(R).where(lte(R.resetAt, sql`now()`))).length, 0);
  const kept = await db.select({ key: R.key }).from(R).where(and(inArray(R.key, [rateLimitKey("clip", "fin"), rateLimitKey("clip", "bloqué")]), gt(R.resetAt, sql`now()`)));
  assert.equal(kept.length, 2);
});
