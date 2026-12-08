// Suivi des erreurs du serveur (lib/server/monitoring.ts) et état du service (GET /api/health). Une erreur inattendue
// d'une route répond 500 sans détail, est comptée par sorte d'erreur (paramètres de la route et valeurs des requêtes SQL
// jamais gardés) et envoyée par email à l'équipe une fois par heure, 20 alertes par heure au plus. Suivis aussi : échecs
// d'envoi des emails (comptés, jamais envoyés par email), paiement en ligne d'un montant inattendu, API d'une plateforme
// en erreur pendant le relevé des vues, connexion par un fournisseur en échec, erreur hors des routes (onRequestError).
// Les erreurs sont visibles par l'équipe seulement. /api/health : base, relevé des vues en retard, emails en échec.
// L'API de Resend et celle de YouTube sont remplacées par de faux serveurs (fetch de ce processus).
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { eq, inArray, like, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { BRAND_NAME } from "../../lib/brand";
import { signPayload } from "../../lib/server/chargily";
import { getDb, schema } from "../../lib/server/db";
import { EMAIL_FAILED } from "../../lib/server/email";
import { ALERTS_PER_HOUR, captureError, EMAIL_FAILURES } from "../../lib/server/monitoring";
import { OAuthError, oauthErrorRedirect } from "../../lib/server/oauth";
import { eventsInWindow, rateLimitKey } from "../../lib/server/rate-limit";
import { trackViews, VIEWS_JOB } from "../../lib/server/services/tracking";
import { onRequestError } from "../../instrumentation";
import { PASSWORD, admin, fails, liveCampaign, ok, signup, state, submitClip, verifiedClipper } from "./actors";
import { client, setEnv, withTestDb } from "./harness";

withTestDb("cb-routes-monitoring-");

const KEY = "re_test_alertes_123456", TEAM = ["alerte1@clipboost.test", "alerte2@clipboost.test"];
const HOUR = 3_600_000, E = schema.serverErrors;
type Mail = { headers: Record<string, string>; body: { to: string | string[]; subject: string; text: string } };
const mails: Mail[] = [];
/** Réponse du faux Resend : envoi accepté, ou domaine refusé (403, sans second essai). */
let resendRefuses = false;
/** Réponse de la fausse API de YouTube (null : aucun appel attendu). */
let youtube: (() => Response) | null = null;

const realFetch = globalThis.fetch;
before(() => {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith("https://api.resend.com/")) {
      mails.push({ headers: Object.fromEntries(new Headers(init?.headers).entries()), body: JSON.parse(String(init?.body)) });
      const [status, body] = resendRefuses ? [403, { name: "validation_error", message: "The clipboost.test domain is not verified." }] : [200, { id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" }];
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    }
    if (url.startsWith("https://www.googleapis.com/")) {
      assert.ok(youtube, `appel à YouTube non prévu par le test : ${url}`);
      return youtube();
    }
    return realFetch(input, init);
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
});

// Adresses des alertes et adresse du site posées avant chaque test ; Resend seulement quand le test l'active (sans lui,
// les comptes s'inscrivent avec le code renvoyé à l'interface). Compteurs des alertes et des échecs d'email remis à zéro.
beforeEach(async () => {
  setEnv({ ALERT_EMAIL: TEAM.join(", "), APP_URL: "https://clipboost.test", EMAIL_FROM: "Équipe <no-reply@clipboost.test>", RESEND_API_KEY: undefined, NODE_ENV: "test" });
  mails.length = 0;
  resendRefuses = false;
  youtube = null;
  const R = schema.rateLimits;
  await (await getDb()).delete(R).where(inArray(R.key, [rateLimitKey("alertEmails", "all"), rateLimitKey(EMAIL_FAILURES.name, EMAIL_FAILURES.subject)]));
});
const withResend = () => setEnv({ RESEND_API_KEY: KEY });

const errorsOf = async (source: string) => (await getDb()).select().from(E).where(eq(E.source, source));
const alerts = () => mails.filter((m) => m.body.subject.startsWith(`[${BRAND_NAME}] Erreur du serveur : `));

/** La table `table` est renommée le temps de `fn` : ses requêtes échouent comme celles d'une base en panne. */
async function withoutTable<T>(table: string, fn: () => Promise<T>): Promise<T> {
  const db = await getDb();
  await db.execute(sql.raw(`alter table "${table}" rename to "${table}_hors_service"`));
  try {
    return await fn();
  } finally {
    await db.execute(sql.raw(`alter table "${table}_hors_service" rename to "${table}"`));
  }
}

/** Le dernier relevé des vues a commencé il y a `hours` heures. */
async function lastRunHoursAgo(hours: number) {
  const lastRunAt = new Date(Date.now() - hours * HOUR);
  await (await getDb()).insert(schema.jobRuns).values({ name: VIEWS_JOB, lastRunAt }).onConflictDoUpdate({ target: schema.jobRuns.name, set: { lastRunAt } });
}

test("erreur inattendue d'une route : 500 sans détail, comptée par sorte d'erreur, une alerte par heure", async () => {
  const clipper = await signup("clipper");
  withResend();
  const broken = () => withoutTable("campaigns", () => clipper("GET", "/api/state"));
  const first = await broken();
  fails(first, 500, "Erreur interne du serveur");
  assert.deepEqual(first.data, { error: "Erreur interne du serveur" });
  const [row] = await errorsOf("GET /api/state");
  assert.equal(row.count, 1);
  // Cause PostgreSQL en tête ; requête SQL gardée sans ses valeurs (identifiants, emails, messages).
  assert.match(row.message, /^relation "campaigns" does not exist · Failed query: /);
  assert.ok(!row.message.includes(clipper.id) && row.message.endsWith("params: …"), row.message);
  assert.ok(row.stack && !row.stack.includes(clipper.id));
  // Alerte : aux deux adresses, avec le lien de l'espace Admin, une clé d'idempotence propre à l'heure.
  assert.equal(mails.length, 1);
  const [mail] = mails;
  assert.deepEqual(mail.body.to, TEAM);
  assert.equal(mail.body.subject, `[${BRAND_NAME}] Erreur du serveur : GET /api/state`);
  assert.match(mail.body.text, /\nOccurrences : 1 \(première le .+, dernière le .+\)\.\n/);
  assert.match(mail.body.text, /Espace Admin : https:\/\/clipboost\.test\/espace#\/admin$/);
  assert.equal(mail.headers["idempotency-key"], `alerte-${row.fingerprint}-${Math.floor(Date.now() / HOUR)}`);
  // Même erreur dans l'heure : comptée, sans nouvelle alerte.
  fails(await broken(), 500, "Erreur interne du serveur");
  assert.equal((await errorsOf("GET /api/state"))[0].count, 2);
  assert.equal(mails.length, 1);
  // Une heure après la dernière alerte : nouvelle alerte, avec le total des occurrences.
  await (await getDb()).update(E).set({ alertedAt: sql`now() - interval '61 minutes'` }).where(eq(E.fingerprint, row.fingerprint));
  fails(await broken(), 500, "Erreur interne du serveur");
  assert.equal(mails.length, 2);
  assert.match(mails[1].body.text, /\nOccurrences : 3 /);
  // La base revenue, la route répond de nouveau.
  ok(await clipper("GET", "/api/state"), "état");
});

test("route avec paramètres : une seule sorte d'erreur, nommée par le modèle de la route", async () => {
  const clipper = await signup("clipper"), other = await signup("clipper");
  const codes = [(await state(clipper)).referral.code, (await state(other)).referral.code];
  for (const code of codes) fails(await withoutTable("users", () => client()("GET", `/api/referral/${code}`)), 500, "Erreur interne du serveur");
  const [row] = await errorsOf("GET /api/referral/[code]");
  assert.equal(row.count, 2);
  assert.equal((await (await getDb()).select().from(E).where(like(E.source, "%/api/referral/%"))).length, 1);
});

test(`alertes : une par sorte d'erreur, ${ALERTS_PER_HOUR} par heure au plus en tout`, async () => {
  withResend();
  const kinds = Array.from({ length: ALERTS_PER_HOUR + 5 }, (_, i) => `essai ${String.fromCharCode(97 + i)}`);
  for (const source of kinds) await captureError(source, new Error("panne simulée"));
  assert.equal(alerts().length, ALERTS_PER_HOUR);
  assert.equal((await (await getDb()).select().from(E).where(like(E.source, "essai %"))).length, kinds.length);
  // Sans adresse d'alerte : l'erreur est comptée, aucun email.
  setEnv({ ALERT_EMAIL: undefined });
  await captureError("sans adresse", new Error("panne simulée"));
  assert.equal((await errorsOf("sans adresse"))[0].count, 1);
  assert.equal(alerts().length, ALERTS_PER_HOUR);
});

test("échecs d'envoi des emails : comptés, jamais envoyés par email (canal en panne), /api/health en échec", async () => {
  withResend();
  resendRefuses = true;
  for (let i = 1; i <= 3; i++) {
    const email = `refus-${i}-${Date.now()}@test.dz`;
    fails(await client({ ip: `198.51.100.${i}` })("POST", "/api/auth/signup", { role: "clipper", name: "Refus", email, country: "Algérie", password: PASSWORD, terms: true, adult: true }), 503, EMAIL_FAILED);
  }
  // Les trois codes ont été tentés, aucune alerte : le détail de Resend est gardé, jamais l'adresse ni le code.
  assert.equal(mails.length, 3);
  assert.equal(alerts().length, 0);
  const [row] = await errorsOf("email");
  assert.equal(row.count, 3);
  assert.equal(row.message, "403 validation_error The clipboost.test domain is not verified.");
  assert.equal(row.alertedAt, null);
  const health = await client()("GET", "/api/health");
  assert.equal(health.status, 503);
  assert.equal(health.data.email, "failing");
  assert.equal(health.data.ok, false);
  // Alerte d'une autre erreur qui n'a pas pu partir : comptée comme échec d'email elle aussi, sans boucle d'alertes.
  await captureError("chargily", new Error("délai dépassé"));
  assert.equal(alerts().length, 1);
  const failures = await errorsOf("email");
  assert.deepEqual(failures.map((r) => [r.message, r.count, r.alertedAt]).sort(), [
    ["403 validation_error The clipboost.test domain is not verified.", 3, null],
    ["alerte : 403 validation_error The clipboost.test domain is not verified.", 1, null],
  ]);
  assert.equal(await eventsInWindow(EMAIL_FAILURES.name, EMAIL_FAILURES.subject), 4);
});

test("/api/health : public, jamais mis en cache ; base, relevé des vues jamais lancé, à l'heure ou en retard", async () => {
  const db = await getDb(), anon = client();
  await db.delete(schema.jobRuns).where(eq(schema.jobRuns.name, VIEWS_JOB));
  let r = await anon("GET", "/api/health");
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { ok: true, database: "ok", views: "never", email: "ok", lastViewsRunAt: null });
  assert.equal(r.headers.get("cache-control"), "no-store");
  await lastRunHoursAgo(7.5);
  r = await anon("GET", "/api/health");
  assert.deepEqual([r.status, r.data.views, r.data.ok], [200, "ok", true]);
  assert.equal(Math.round((Date.now() - Date.parse(r.data.lastViewsRunAt)) / 60_000), 450);
  // Plus de 8 heures (6 heures plus 2 de marge) : en retard.
  await lastRunHoursAgo(8.5);
  r = await anon("GET", "/api/health");
  assert.deepEqual([r.status, r.data.views, r.data.ok, r.data.database, r.data.email], [503, "late", false, "ok", "ok"]);
  assert.equal((await anon("HEAD", "/api/health")).status, 503);
  await lastRunHoursAgo(0);
  assert.equal((await anon("HEAD", "/api/health")).status, 200);
});

test("/api/health : base injoignable ou qui ne répond plus, 503 en 3 secondes au plus", async () => {
  // La connexion partagée du serveur (lib/server/db) est remplacée le temps du test : refusée, puis sans réponse.
  const shared = globalThis as unknown as { clipboostDb?: Promise<unknown> }, real = shared.clipboostDb;
  const refused = Promise.reject(new Error("connect ECONNREFUSED 127.0.0.1:5432"));
  refused.catch(() => {});
  try {
    for (const broken of [refused, new Promise(() => {})]) {
      shared.clipboostDb = broken;
      const started = Date.now();
      const r = await client()("GET", "/api/health");
      assert.equal(r.status, 503);
      assert.deepEqual(r.data, { ok: false, database: "down", views: "unknown", email: "unknown", lastViewsRunAt: null });
      assert.ok(Date.now() - started < 4_500, `${Date.now() - started} ms`);
    }
  } finally {
    shared.clipboostDb = real;
  }
  assert.equal((await client()("GET", "/api/health")).status, 200);
});

test("erreurs du serveur : visibles par l'équipe seulement, dans la vue d'ensemble", async () => {
  const team = await admin(), clipper = await signup("clipper"), agency = await signup("agence");
  const s = await state(team);
  assert.ok(s.serverErrors.kinds >= 5, JSON.stringify(s.serverErrors));
  assert.equal(s.serverErrors.recent.length, 5);
  assert.equal(s.serverErrors.alerts, true);
  for (const e of s.serverErrors.recent) {
    assert.deepEqual(Object.keys(e).sort(), ["count", "lastSeen", "message", "source"]);
    assert.ok(Date.parse(e.lastSeen) > Date.now() - 24 * HOUR);
  }
  for (const c of [clipper, agency]) assert.equal((await state(c)).serverErrors, undefined);
  setEnv({ ALERT_EMAIL: undefined });
  assert.equal((await state(team)).serverErrors.alerts, false);
  // Plus vues depuis 24 heures : retirées de la vue d'ensemble.
  await (await getDb()).update(E).set({ lastSeen: sql`now() - interval '25 hours'` });
  assert.deepEqual((await state(team)).serverErrors, { kinds: 0, recent: [], alerts: false });
});

test("paiement en ligne d'un montant inattendu : refusé, suivi et signalé à l'équipe", async () => {
  const agency = await signup("agence");
  const { id } = ok(await agency("POST", "/api/credit/checkout", { amount: 30_000, method: "carte Edahabia" }), "paiement commencé").data;
  const key = "test_sk_cle_des_tests";
  const raw = JSON.stringify({ type: "checkout.paid", data: { id: `checkout_${id}`, amount: 1_000, metadata: { transaction_id: id } } });
  withResend();
  setEnv({ CHARGILY_SECRET_KEY: key });
  try {
    fails(await client({ origin: null })("POST", "/api/payments/chargily/webhook", undefined, { raw, headers: { signature: signPayload(raw, key) } }), 400, "Montant du paiement inattendu");
  } finally {
    setEnv({ CHARGILY_SECRET_KEY: undefined });
  }
  const [row] = (await errorsOf("chargily")).filter((r) => r.message.startsWith("Montant inattendu"));
  assert.match(row.message, /^Montant inattendu \(webhook\) : 1000 DA payés pour une recharge de 30000 DA \(réf\. T-[0-9A-Z]{8}, checkout checkout_[0-9a-z]{16}\)$/);
  assert.equal(alerts().length, 1);
  assert.match(alerts()[0].body.text, /Montant inattendu \(webhook\)/);
  // Rien n'est crédité : la recharge reste en cours.
  const tx = (await state(agency)).transactions.find((t: { id: string }) => t.id === id);
  assert.equal(tx.status, "En cours");
});

test("relevé des vues : l'API d'une plateforme en erreur est suivie, une seule sorte d'erreur pour tous ses clips", async () => {
  const team = await admin(), agency = await signup("agence");
  const live = await liveCampaign(agency, team, { platforms: ["YouTube"] });
  const clipper = await verifiedClipper(["YouTube"]);
  const ids = [...await submitClip(clipper, live, ["YouTube"]), ...await submitClip(clipper, live, ["YouTube"])];
  withResend();
  setEnv({ YOUTUBE_API_KEY: "cle-youtube-de-test" });
  youtube = () => new Response(JSON.stringify({ error: { code: 403, message: "The request cannot be completed because you have exceeded your quota." } }), { status: 403, headers: { "content-type": "application/json" } });
  let run;
  try {
    run = await trackViews("script");
  } finally {
    setEnv({ YOUTUBE_API_KEY: undefined });
  }
  assert.deepEqual([run.total, run.updated, run.failed], [ids.length, 0, ids.length]);
  const [row] = await errorsOf("relevé des vues (YouTube)");
  assert.equal(row.count, ids.length);
  assert.match(row.message, /^Clip [0-9a-z]{16} : YouTube : 403 The request cannot be completed because you have exceeded your quota\.$/);
  assert.equal(alerts().length, 1);
  assert.equal(alerts()[0].body.subject, `[${BRAND_NAME}] Erreur du serveur : relevé des vues (YouTube)`);
});

test("connexion par un fournisseur en échec et erreur hors des routes : suivies, sans détail pour la personne", async () => {
  const req = new NextRequest("http://localhost:3000/api/auth/oauth/google/callback?code=abc&state=def");
  const res = await oauthErrorRedirect(req, new Error("Google injoignable"));
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "https://clipboost.test/espace?oauth_error=failed#/connexion");
  assert.equal((await errorsOf("connexion google (retour du fournisseur)"))[0].message, "Google injoignable");
  // Refus prévu (trop de tentatives) : pas une erreur du serveur.
  const count = async () => (await (await getDb()).select().from(E)).length;
  const before = await count();
  const refused = await oauthErrorRedirect(new NextRequest("http://localhost:3000/api/auth/oauth/google"), new OAuthError("rate"));
  assert.equal(refused.headers.get("location"), "https://clipboost.test/espace?oauth_error=rate#/connexion");
  assert.equal(await count(), before);
  // Erreur qu'aucune route n'a rattrapée (rendu d'une page) : nommée par le modèle de la route, jamais par l'adresse.
  setEnv({ NEXT_RUNTIME: "nodejs" });
  try {
    await onRequestError(new Error("rendu impossible"), { path: "/?jeton=secret", method: "GET", headers: {} }, { routerKind: "App Router", routePath: "/", routeType: "render", revalidateReason: undefined });
  } finally {
    setEnv({ NEXT_RUNTIME: undefined });
  }
  const [page] = await errorsOf("GET /");
  assert.equal(page.message, "rendu impossible");
  assert.equal((await (await getDb()).select().from(E).where(like(E.source, "%secret%"))).length, 0);
});
