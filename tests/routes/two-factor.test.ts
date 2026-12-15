// Double authentification de l'équipe (lib/server/services/two-factor.ts, POST /api/auth/2fa) : activée à la première
// connexion avec la clé proposée, puis demandée à chaque connexion et après une réinitialisation du mot de passe ; sans
// le code, une session de l'équipe ne donne accès à rien ; un code ne sert qu'une fois, même envoyé deux fois en même
// temps ; 10 minutes pour le saisir ; essais limités (échecs seulement) ; remise à zéro par le script de l'équipe ;
// facultative sur le staging (ADMIN_2FA_OPTIONAL) pour un compte qui ne l'a pas activée, jamais en production.
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { BRAND_NAME } from "../../lib/brand";
import { getDb, schema } from "../../lib/server/db";
import { newId } from "../../lib/server/ids";
import { hashPassword } from "../../lib/server/password";
import { LIMITS, TOO_MANY, rateLimitKey, type LimitName } from "../../lib/server/rate-limit";
import { SECOND_FACTOR_EXPIRED, WRONG_CODE, resetTwoFactor } from "../../lib/server/services/two-factor";
import { newTotpSecret, totpCode, totpStep } from "../../lib/server/totp";
import { PASSWORD, admin, fails, ok, signup } from "./actors";
import { client, setEnv, warmPool, withTestDb, type ApiResult, type Client } from "./harness";

withTestDb("cb-routes-two-factor-");

const T = schema.twoFactor, S = schema.sessions, R = schema.rateLimits;
let ipCount = 0;
/** Adresse IP neuve (aucune limite entamée). */
const freshIp = () => `192.0.2.${++ipCount}`;

/** Compte de l'équipe inséré en base, sans double authentification (comme le crée scripts/seed.mts). */
async function teamAccount() {
  const db = await getDb(), id = newId(), email = `equipe-${id.slice(0, 8)}@test.dz`;
  await db.insert(schema.users).values({ id, role: "admin", email, name: "Nadia", passwordHash: await hashPassword(PASSWORD) });
  return { id, email };
}

const login = (c: Client, email: string, password = PASSWORD) => c("POST", "/api/auth/login", { email, password });
const sendCode = (c: Client, code: string, secret?: string) => c("POST", "/api/auth/2fa", { code, secret });
const stepNow = () => totpStep(Date.now());
/** Rôle du compte connecté vu par /api/state, null pour un visiteur. */
const roleOf = async (c: Client) => ((await c("GET", "/api/state")).data.me?.role ?? null) as string | null;
/** Pas du dernier code accepté pour ce compte. */
const lastStepOf = async (userId: string) => (await (await getDb()).select().from(T).where(eq(T.userId, userId)))[0]?.lastStep;
/** Code faux à coup sûr : aucun des codes acceptés autour de l'instant présent. */
function wrongCode(secret: string) {
  const near = [-2, -1, 0, 1, 2].map((d) => totpCode(secret, stepNow() + d));
  for (let i = 0; ; i++) if (!near.includes(String(i).padStart(6, "0"))) return String(i).padStart(6, "0");
}

test("première connexion de l'équipe : clé proposée, aucun accès sans le code, activation par le premier code juste", async () => {
  const { id, email } = await teamAccount(), db = await getDb(), c = client({ ip: freshIp() });
  const r = ok(await login(c, email), "mot de passe");
  assert.equal(r.data.role, "admin");
  assert.equal(r.data.twoFactor, "setup");
  const secret = r.data.secret as string;
  assert.match(secret, /^[A-Z2-7]{32}$/);
  assert.equal(r.data.uri, `otpauth://totp/${encodeURIComponent(`${BRAND_NAME}:${email}`)}?secret=${secret}&issuer=${encodeURIComponent(BRAND_NAME)}&algorithm=SHA1&digits=6&period=30`);
  // Session en attente du code : 10 minutes, aucune donnée ni route de l'équipe.
  const [pending] = await db.select().from(S).where(eq(S.userId, id));
  assert.equal(pending.secondFactor, false);
  assert.ok(pending.expiresAt.getTime() <= Date.now() + 10 * 60_000, "session de 10 minutes");
  assert.equal(await roleOf(c), null);
  fails(await c("GET", "/api/admin/finance"), 401, "Veuillez vous connecter");
  fails(await c("POST", "/api/admin/track-views"), 401, "Veuillez vous connecter");
  // Code faux, clé absente ou mal formée : refusé, rien n'est enregistré.
  fails(await sendCode(c, wrongCode(secret), secret), 400, WRONG_CODE);
  fails(await sendCode(c, totpCode(secret, stepNow())), 400, WRONG_CODE);
  fails(await sendCode(c, totpCode(secret, stepNow()), "abc"), 400, "Clé de la double authentification invalide");
  fails(await sendCode(c, "12345", secret), 400, "Le code contient 6 chiffres");
  assert.equal(await lastStepOf(id), undefined);
  // Code juste : clé enregistrée, nouvelle session complète (autre jeton), activation notée au journal de l'équipe.
  const before = c.jar.get("cb_session");
  assert.deepEqual(ok(await sendCode(c, totpCode(secret, stepNow()), secret), "activation").data, { ok: true, role: "admin" });
  assert.notEqual(c.jar.get("cb_session"), before);
  assert.equal(await roleOf(c), "admin");
  ok(await c("GET", "/api/admin/finance"), "page Finances");
  const saved = (await db.select().from(T).where(eq(T.userId, id)))[0];
  assert.equal(saved.secret, secret);
  assert.deepEqual((await db.select().from(S).where(eq(S.userId, id))).map((x) => x.secondFactor), [true], "session en attente remplacée");
  const activity = (await c("GET", "/api/state")).data.activity as { text: string }[];
  assert.ok(activity.some((a) => a.text === "Nadia a activé la double authentification."), "journal de l'équipe");
  // Session complète : plus de code à saisir (la route ne sert qu'à une session qui l'attend).
  fails(await sendCode(c, totpCode(secret, stepNow() + 1)), 401, SECOND_FACTOR_EXPIRED);
  assert.equal(await roleOf(c), "admin");
});

test("connexions suivantes : code demandé sans la clé, un code ne sert qu'une fois, une autre clé est ignorée", async () => {
  const team = await admin(), c = client({ ip: freshIp() });
  const r = ok(await login(c, team.email), "mot de passe");
  assert.deepEqual(r.data, { ok: true, role: "admin", twoFactor: "code" }, "la clé n'est jamais renvoyée");
  const last = (await lastStepOf(team.id))!;
  // Le code de l'activation : déjà utilisé.
  fails(await sendCode(c, totpCode(team.totpSecret, last)), 400, WRONG_CODE);
  // Une nouvelle clé envoyée avec son code ne remplace pas celle du compte.
  const other = newTotpSecret();
  fails(await sendCode(c, totpCode(other, stepNow()), other), 400, WRONG_CODE);
  assert.equal((await (await getDb()).select().from(T).where(eq(T.userId, team.id)))[0].secret, team.totpSecret);
  // Code suivant de l'application : accepté.
  ok(await sendCode(c, totpCode(team.totpSecret, last + 1)), "code suivant");
  assert.equal(await roleOf(c), "admin");
  assert.equal(await lastStepOf(team.id), last + 1);
  // La session de l'activation reste ouverte : chaque appareil a la sienne.
  assert.equal(await roleOf(team), "admin");
});

test("un même code envoyé en même temps depuis deux appareils : une seule session complète", async () => {
  const team = await admin(), a = client({ ip: freshIp() }), b = client({ ip: freshIp() });
  ok(await login(a, team.email), "mot de passe sur A");
  ok(await login(b, team.email), "mot de passe sur B");
  const code = totpCode(team.totpSecret, (await lastStepOf(team.id))! + 1);
  await warmPool(4);
  const results = await Promise.all([a, b].map((c) => sendCode(c, code)));
  assert.deepEqual(results.map((x) => x.status).sort(), [200, 400]);
  assert.deepEqual((await Promise.all([a, b].map(roleOf))).sort(), ["admin", null].sort());
});

test("plus de code possible : 10 minutes écoulées, session ouverte avant la double authentification, déconnexion, autre rôle", async () => {
  const team = await admin(), db = await getDb();
  const next = async () => totpCode(team.totpSecret, (await lastStepOf(team.id))! + 1);
  // Mot de passe saisi il y a plus de 10 minutes.
  const late = client({ ip: freshIp() });
  ok(await login(late, team.email), "mot de passe");
  await db.update(S).set({ createdAt: sql`now() - interval '11 minutes'` }).where(and(eq(S.userId, team.id), eq(S.secondFactor, false)));
  fails(await sendCode(late, await next()), 401, SECOND_FACTOR_EXPIRED);
  assert.equal(await roleOf(late), null);
  // Session de l'équipe ouverte avant la mise à jour (sans code, 30 jours) : plus aucun accès, et pas de code possible.
  const token = randomBytes(32).toString("base64url"), old = client({ ip: freshIp() });
  await db.insert(S).values({ id: createHash("sha256").update(token).digest("hex"), userId: team.id, expiresAt: sql`now() + interval '29 days'`, createdAt: sql`now() - interval '1 day'` });
  old.jar.set("cb_session", token);
  assert.equal(await roleOf(old), null);
  fails(await old("GET", "/api/admin/finance"), 401, "Veuillez vous connecter");
  fails(await sendCode(old, await next()), 401, SECOND_FACTOR_EXPIRED);
  // Déconnexion pendant l'attente du code.
  const gone = client({ ip: freshIp() });
  ok(await login(gone, team.email), "mot de passe");
  ok(await gone("POST", "/api/auth/logout"), "déconnexion");
  fails(await sendCode(gone, await next()), 401, SECOND_FACTOR_EXPIRED);
  // Clipper : pas de double authentification, sa session reste ouverte.
  const clipper = await signup("clipper"), r = ok(await login(clipper, clipper.email), "connexion du clipper");
  assert.equal(r.data.twoFactor, undefined);
  fails(await sendCode(clipper, "123456"), 401, SECOND_FACTOR_EXPIRED);
  assert.equal(await roleOf(clipper), "clipper");
});

test("mot de passe oublié de l'équipe : le nouveau mot de passe ne suffit pas, le code reste demandé", async () => {
  const team = await admin(), c = client({ ip: freshIp() });
  const { devCode } = ok(await c("POST", "/api/auth/forgot", { email: team.email }), "code demandé").data;
  const r = ok(await c("POST", "/api/auth/reset", { email: team.email, code: devCode, password: "Nouveau2026pass" }), "mot de passe réinitialisé");
  assert.deepEqual(r.data, { ok: true, twoFactor: "code" });
  assert.equal(await roleOf(c), null);
  fails(await team("GET", "/api/admin/finance"), 401, "Veuillez vous connecter");
  ok(await sendCode(c, totpCode(team.totpSecret, (await lastStepOf(team.id))! + 1)), "code");
  assert.equal(await roleOf(c), "admin");
});

/** Limite `name` du sujet atteinte pour 10 minutes : la requête suivante est refusée. */
async function exhaust(name: LimitName, subject: string) {
  const db = await getDb(), values = { key: rateLimitKey(name, subject), count: LIMITS[name][0], resetAt: sql`now() + interval '10 minutes'` };
  await db.insert(R).values(values).onConflictDoUpdate({ target: R.key, set: { count: values.count, resetAt: values.resetAt } });
}
const countOf = async (name: LimitName, subject: string) => (await (await getDb()).select().from(R).where(eq(R.key, rateLimitKey(name, subject))))[0]?.count ?? 0;
function limited(r: ApiResult, name: LimitName) {
  fails(r, 429, TOO_MANY);
  const retry = Number(r.headers.get("retry-after"));
  assert.ok(Number.isInteger(retry) && retry >= 1 && retry <= LIMITS[name][1] / 1000, `Retry-After : ${r.headers.get("retry-after")}`);
}

test("essais limités : 5 codes faux par compte et par heure, de toutes les adresses IP, et 20 par adresse IP ; un code juste n'est pas compté", async () => {
  const team = await admin(), ip = freshIp(), c = client({ ip });
  ok(await login(c, team.email), "mot de passe");
  // Deux codes faux puis le bon : seuls les deux échecs restent comptés.
  for (let i = 0; i < 2; i++) fails(await sendCode(c, wrongCode(team.totpSecret)), 400, WRONG_CODE);
  ok(await sendCode(c, totpCode(team.totpSecret, (await lastStepOf(team.id))! + 1)), "code juste");
  assert.equal(await countOf("twoFactor", team.id), 2);
  assert.equal(await countOf("twoFactorIp", ip), 2);
  // Trois échecs de plus depuis une autre adresse IP (5 en tout pour ce compte) : le bon code est refusé, d'où qu'il vienne.
  const d = client({ ip: freshIp() });
  ok(await login(d, team.email), "mot de passe");
  for (let i = 0; i < 3; i++) fails(await sendCode(d, wrongCode(team.totpSecret)), 400, WRONG_CODE);
  const e = client({ ip: freshIp() });
  ok(await login(e, team.email), "mot de passe");
  limited(await sendCode(e, totpCode(team.totpSecret, (await lastStepOf(team.id))! + 1)), "twoFactor");
  assert.ok(LIMITS.twoFactor[1] >= 60 * 60_000, "fenêtre d'une heure");
  // Adresse IP qui a déjà essayé 20 codes (plusieurs comptes) : refusée avant toute lecture de la session.
  const other = await admin(), blocked = freshIp(), f = client({ ip: blocked });
  ok(await login(f, other.email), "mot de passe");
  await exhaust("twoFactorIp", blocked);
  limited(await sendCode(f, totpCode(other.totpSecret, (await lastStepOf(other.id))! + 1)), "twoFactorIp");
  assert.equal(await roleOf(f), null);
});

test("téléphone perdu : le script de l'équipe retire la clé et ferme les sessions, la connexion suivante en active une nouvelle", async () => {
  const team = await admin(), clipper = await signup("clipper");
  assert.equal(await resetTwoFactor("inconnu@test.dz"), false);
  assert.equal(await resetTwoFactor(clipper.email), false, "seulement un compte de l'équipe");
  assert.equal(await resetTwoFactor(` ${team.email.toUpperCase()} `), true);
  assert.equal(await lastStepOf(team.id), undefined);
  assert.equal(await roleOf(team), null, "sessions fermées");
  const c = client({ ip: freshIp() }), r = ok(await login(c, team.email), "mot de passe");
  assert.equal(r.data.twoFactor, "setup");
  assert.notEqual(r.data.secret, team.totpSecret);
  ok(await sendCode(c, totpCode(r.data.secret, stepNow()), r.data.secret), "nouvelle clé activée");
  const activity = (await c("GET", "/api/state")).data.activity as { text: string }[];
  assert.ok(activity.some((a) => a.text === "Double authentification de Équipe remise à zéro."), "journal de l'équipe");
});

test("staging, double authentification facultative (ADMIN_2FA_OPTIONAL=1) : mot de passe seul sans clé activée, code toujours demandé avec une clé, jamais en production", async () => {
  // Compte qui a activé sa clé (à sa première connexion, avant la variable).
  const db = await getDb(), team = await admin();
  setEnv({ ADMIN_2FA_OPTIONAL: "1" });
  try {
    // Compte sans clé : aucune clé proposée, session complète de 30 jours dès le mot de passe.
    const { id, email } = await teamAccount(), c = client({ ip: freshIp() });
    assert.deepEqual(ok(await login(c, email), "mot de passe").data, { ok: true, role: "admin" });
    const [opened] = await db.select().from(S).where(eq(S.userId, id));
    assert.ok(opened.expiresAt.getTime() > Date.now() + 29 * 86_400_000, "session de 30 jours");
    assert.equal(await roleOf(c), "admin");
    ok(await c("GET", "/api/admin/finance"), "page Finances");
    assert.equal(await lastStepOf(id), undefined, "aucune clé enregistrée");
    // Mot de passe oublié : le nouveau mot de passe suffit aussi.
    const r = client({ ip: freshIp() });
    const { devCode } = ok(await r("POST", "/api/auth/forgot", { email }), "code demandé").data;
    assert.deepEqual(ok(await r("POST", "/api/auth/reset", { email, code: devCode, password: "Nouveau2026pass" }), "mot de passe réinitialisé").data, { ok: true });
    assert.equal(await roleOf(r), "admin");
    // Compte qui l'a activée : le code reste demandé, rien sans lui.
    const d = client({ ip: freshIp() });
    assert.deepEqual(ok(await login(d, team.email), "mot de passe").data, { ok: true, role: "admin", twoFactor: "code" });
    assert.equal(await roleOf(d), null);
    fails(await d("GET", "/api/admin/finance"), 401, "Veuillez vous connecter");
    ok(await sendCode(d, totpCode(team.totpSecret, (await lastStepOf(team.id))! + 1)), "code");
    assert.equal(await roleOf(d), "admin");
    // Variable retirée : la session ouverte sans code ne donne plus accès, la clé est de nouveau proposée.
    setEnv({ ADMIN_2FA_OPTIONAL: undefined });
    assert.equal(await roleOf(r), null);
    assert.equal(ok(await login(client({ ip: freshIp() }), email, "Nouveau2026pass"), "mot de passe").data.twoFactor, "setup");
    // Production (VERCEL_ENV « production ») : variable ignorée, même chose.
    setEnv({ ADMIN_2FA_OPTIONAL: "1", VERCEL_ENV: "production" });
    assert.equal(await roleOf(r), null);
    const p = client({ ip: freshIp() });
    assert.equal(ok(await login(p, email, "Nouveau2026pass"), "mot de passe en production").data.twoFactor, "setup");
    assert.equal(await roleOf(p), null);
    fails(await p("GET", "/api/admin/finance"), 401, "Veuillez vous connecter");
  } finally {
    setEnv({ ADMIN_2FA_OPTIONAL: undefined, VERCEL_ENV: undefined });
  }
});
