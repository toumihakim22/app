// Emails des codes (inscription, mot de passe oublié) avec Resend : l'API de Resend est remplacée par un faux serveur
// (fetch de ce processus) qui enregistre chaque appel et répond ce que le test prévoit. Envoi réussi, erreur passagère
// réessayée une fois sans doublon (même clé d'idempotence), refus de Resend et quota atteints sans second essai, aucun
// faux succès à l'inscription (503, code jamais reçu effacé), mot de passe oublié : même réponse qu'une adresse inconnue
// même si l'email ne part pas (échec suivi, code effacé), production sans clé refusée, un seul code par minute et par
// boîte mail, email du code dans la langue de l'interface (ou du compte pour le mot de passe oublié), inscription d'une
// adresse déjà inscrite : même réponse qu'une nouvelle adresse, et un email sans code à son titulaire. Staging : boîte
// unique (EMAIL_REDIRECT_TO), jamais en production.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "../../lib/server/db";
import { EMAIL_FAILED } from "../../lib/server/email";
import { CODE_JUST_SENT, rateLimitKey } from "../../lib/server/rate-limit";
import { mailboxKey } from "../../lib/server/rules";
import { PASSWORD, fails, ok } from "./actors";
import { client, setEnv, withTestDb } from "./harness";
import { newId } from "../../lib/server/ids";
import { hashPassword } from "../../lib/server/password";

withTestDb("cb-routes-emails-");

const KEY = "re_test_123456789", FROM = "LOOP <no-reply@exemple.dz>";
type Sent = { headers: Record<string, string>; body: { from: string; to: string; subject: string; text: string } };
const sent: Sent[] = [];
let replies: (() => Response)[] = [];
const resend = (status: number, body: object = {}, headers: Record<string, string> = {}) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const delivered = resend(200, { id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" });
const networkDown = () => {
  throw new TypeError("fetch failed");
};

const realFetch = globalThis.fetch;
before(() => {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith("https://api.resend.com/")) return realFetch(input, init);
    assert.equal(url, "https://api.resend.com/emails");
    sent.push({ headers: Object.fromEntries(new Headers(init?.headers).entries()), body: JSON.parse(String(init?.body)) });
    const reply = replies.shift();
    assert.ok(reply, "appel à Resend non prévu par le test");
    return reply();
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
});
// La base du fichier efface RESEND_API_KEY avant le premier test (harness.ts) : clé de test posée avant chaque test.
beforeEach(() => {
  setEnv({ RESEND_API_KEY: KEY, EMAIL_FROM: FROM, NODE_ENV: "test" });
  sent.length = 0;
  replies = [];
});

let n = 0;
const ip = () => `198.18.0.${++n}`;
const newEmail = () => `envoi-${++n}-${Date.now()}@test.dz`;
const signupBody = (email: string) => ({ role: "clipper", name: "Envoi", email, country: "Algérie", password: PASSWORD, terms: true, adult: true });
const codeIn = (s: Sent) => /Votre code : (\d{6})/.exec(s.body.text)?.[1] ?? "";
const codeRow = async (email: string, purpose: "signup" | "reset") => (await (await getDb()).select().from(schema.emailCodes).where(and(eq(schema.emailCodes.email, email), eq(schema.emailCodes.purpose, purpose))))[0];
/** Compte inscrit directement en base (aucun code envoyé à sa création). */
async function account() {
  const email = newEmail();
  await (await getDb()).insert(schema.users).values({ id: newId(), role: "clipper", email, name: "Inscrit", passwordHash: await hashPassword(PASSWORD) });
  return email;
}
/** Échecs d'envoi des emails suivis (server_errors, source « email ») : nombre d'occurrences, toutes sortes confondues. */
const emailFailures = async () => (await (await getDb()).select({ count: schema.serverErrors.count }).from(schema.serverErrors).where(eq(schema.serverErrors.source, "email"))).reduce((n, r) => n + r.count, 0);
/** La minute d'attente entre deux codes de la boîte mail est passée. */
const minuteLater = async (email: string) => (await getDb()).update(schema.rateLimits).set({ resetAt: sql`now() - interval '1 second'` }).where(eq(schema.rateLimits.key, rateLimitKey("codeResend", mailboxKey(email))));

test("envoi réussi : clé, expéditeur, User-Agent et clé d'idempotence ; le code n'est jamais renvoyé à l'interface", async () => {
  const email = newEmail(), c = client({ ip: ip() });
  replies = [delivered];
  const r = ok(await c("POST", "/api/auth/signup", signupBody(email)), "inscription");
  assert.equal(r.data.devCode, undefined);
  assert.equal(sent.length, 1);
  const [{ headers, body }] = sent;
  assert.equal(headers.authorization, `Bearer ${KEY}`);
  assert.match(headers["user-agent"], /^[a-z0-9-]+-server\/1\.0$/);
  assert.match(headers["idempotency-key"], /^code-[0-9a-f-]{36}$/);
  assert.deepEqual([body.from, body.to], [FROM, email]);
  assert.match(body.subject, /^Votre code de vérification /);
  ok(await c("POST", "/api/auth/verify", { email, code: codeIn(sent[0]) }), "code reçu par email");
});

test("erreur passagère (réseau, serveur de Resend) : un second essai avec la même clé d'idempotence, puis succès", async () => {
  for (const first of [networkDown, resend(503, { name: "service_unavailable", message: "API is temporarily unavailable" })]) {
    const email = newEmail(), c = client({ ip: ip() });
    sent.length = 0;
    replies = [first, delivered];
    ok(await c("POST", "/api/auth/signup", signupBody(email)), "inscription");
    assert.equal(sent.length, 2);
    assert.equal(sent[0].headers["idempotency-key"], sent[1].headers["idempotency-key"]);
    // Même email aux deux essais : Resend n'envoie qu'une fois pour une même clé ; le code envoyé est le bon.
    assert.deepEqual(sent[0].body, sent[1].body);
    ok(await c("POST", "/api/auth/verify", { email, code: codeIn(sent[1]) }), "code reçu");
  }
});

test("échec de l'envoi : 503 à l'inscription, jamais de faux succès ; mot de passe oublié : réponse d'une adresse inconnue ; code effacé", async () => {
  const cases: [string, (() => Response)[], number][] = [
    ["domaine non vérifié", [resend(403, { name: "validation_error", message: "The exemple.dz domain is not verified." })], 1],
    ["quota du jour atteint", [resend(429, { name: "daily_quota_exceeded", message: "You have exceeded your daily email sending quota." })], 1],
    ["clé refusée", [resend(401, { name: "validation_error", message: "API key is invalid" })], 1],
    ["erreur passagère deux fois", [resend(500, { name: "application_error" }), resend(500, { name: "application_error" })], 2],
    ["réseau coupé deux fois", [networkDown, networkDown], 2],
  ];
  for (const [label, answers, attempts] of cases) {
    const email = newEmail(), c = client({ ip: ip() });
    sent.length = 0;
    replies = [...answers];
    fails(await c("POST", "/api/auth/signup", signupBody(email)), 503, EMAIL_FAILED);
    assert.equal(sent.length, attempts, label);
    assert.equal(await codeRow(email, "signup"), undefined, label);
    fails(await c("POST", "/api/auth/verify", { email, code: codeIn(sent[0]) }), 400, "Code expiré, demandez-en un nouveau");
  }
  // Mot de passe oublié d'un compte inscrit (constat M6 de l'audit) : même réponse que pour une adresse inconnue, pour ne
  // pas révéler que le compte existe ; l'échec est suivi (équipe, GET /api/health) et le code jamais reçu effacé.
  const email = await account(), failures = await emailFailures();
  sent.length = 0;
  replies = [resend(403, { name: "validation_error", message: "The exemple.dz domain is not verified." })];
  const registered = ok(await client({ ip: ip() })("POST", "/api/auth/forgot", { email }), "compte inscrit, email non parti");
  const unknown = ok(await client({ ip: ip() })("POST", "/api/auth/forgot", { email: newEmail() }), "adresse inconnue");
  assert.deepEqual([registered.status, registered.data], [unknown.status, unknown.data]);
  assert.deepEqual(registered.data, { ok: true });
  assert.equal(sent.length, 1);
  assert.equal(await codeRow(email, "reset"), undefined);
  assert.equal(await emailFailures(), failures + 1);
});

test("production sans clé Resend : aucun code envoyé ni affiché, 503 à l'inscription au lieu d'un faux succès", async () => {
  const email = await account();
  // CRON_SECRET : toujours présente en production (le serveur refuse de démarrer sans elle) ; la clé des codes en dérive.
  setEnv({ RESEND_API_KEY: undefined, NODE_ENV: "production", CRON_SECRET: "secret-de-production-0123456789" });
  try {
    // Mot de passe oublié : réponse d'une adresse inconnue (rien ne révèle le compte), aucun code utilisable.
    assert.deepEqual(ok(await client({ ip: ip() })("POST", "/api/auth/forgot", { email }), "mot de passe oublié").data, { ok: true });
    fails(await client({ ip: ip() })("POST", "/api/auth/signup", signupBody(newEmail())), 503, EMAIL_FAILED);
  } finally {
    setEnv({ NODE_ENV: "test", CRON_SECRET: undefined });
  }
  assert.equal(sent.length, 0);
  assert.equal(await codeRow(email, "reset"), undefined);
});

test("un code par minute et par boîte mail : double clic, « Renvoyer le code », même réponse que le compte existe ou non", async () => {
  // Double clic sur « Créer mon compte » : une seule inscription envoie un code.
  const email = newEmail(), c = client({ ip: ip() });
  replies = [delivered];
  const both = await Promise.all([c("POST", "/api/auth/signup", signupBody(email)), c("POST", "/api/auth/signup", signupBody(email))]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 429]);
  fails(both.find((r) => r.status === 429)!, 429, CODE_JUST_SENT);
  assert.equal(sent.length, 1);
  // « Renvoyer le code » dans la minute, même écrit autrement : refusé ; après la minute : un nouveau code, l'ancien ne vaut plus.
  fails(await c("POST", "/api/auth/signup", signupBody(email.replace("@", "+bis@"))), 429, CODE_JUST_SENT);
  await minuteLater(email);
  replies = [delivered];
  ok(await c("POST", "/api/auth/signup", signupBody(email)), "nouveau code");
  assert.equal(sent.length, 2);
  if (codeIn(sent[0]) !== codeIn(sent[1])) fails(await c("POST", "/api/auth/verify", { email, code: codeIn(sent[0]) }), 400, "Code incorrect");
  ok(await c("POST", "/api/auth/verify", { email, code: codeIn(sent[1]) }), "nouveau code accepté");
  // Mot de passe oublié : même réponse pour un compte inscrit et pour une adresse inconnue (rien n'est envoyé à celle-ci).
  const registered = await account(), unknown = newEmail();
  for (const address of [registered, unknown]) {
    replies = address === registered ? [delivered] : [];
    ok(await client({ ip: ip() })("POST", "/api/auth/forgot", { email: address }), "code demandé");
    fails(await client({ ip: ip() })("POST", "/api/auth/forgot", { email: address }), 429, CODE_JUST_SENT);
  }
  assert.equal(sent.filter((s) => s.body.to === unknown).length, 0);
});

test("inscription d'une adresse déjà inscrite (constat M6) : même réponse qu'une nouvelle adresse ; son titulaire reçoit, sans code, un email pour se connecter", async () => {
  // Même réponse (statut et corps, l'adresse mise à part) ; un email part pour chacune avant la réponse. Autre mot de passe
  // pour l'adresse inscrite : son compte ne doit pas changer.
  const taken = await account(), fresh = newEmail();
  replies = [delivered, delivered];
  const a = ok(await client({ ip: ip() })("POST", "/api/auth/signup", { ...signupBody(taken), password: `${PASSWORD}-autre` }), "adresse déjà inscrite");
  const b = ok(await client({ ip: ip() })("POST", "/api/auth/signup", signupBody(fresh)), "nouvelle adresse");
  assert.deepEqual([a.status, { ...a.data, email: "" }], [b.status, { ...b.data, email: "" }]);
  assert.deepEqual(a.data, { ok: true, email: taken });
  assert.deepEqual(sent.map((s) => s.body.to), [taken, fresh]);
  const notice = sent[0].body;
  assert.match(notice.subject, /^Vous avez déjà un compte /);
  assert.match(notice.text, /« Mot de passe oublié »/);
  assert.doesNotMatch(notice.text, /\d{6}/);
  // Un code est enregistré pour les deux adresses : un code faux reçoit la même erreur ; le compte inscrit garde son mot de passe.
  assert.ok(await codeRow(taken, "signup"));
  const wrong = (code: string) => (code === "000000" ? "111111" : "000000");
  fails(await client({ ip: ip() })("POST", "/api/auth/verify", { email: taken, code: "000000" }), 400, "Code incorrect");
  fails(await client({ ip: ip() })("POST", "/api/auth/verify", { email: fresh, code: wrong(codeIn(sent[1])) }), 400, "Code incorrect");
  ok(await client({ ip: ip() })("POST", "/api/auth/login", { email: taken, password: PASSWORD }), "mot de passe du compte inchangé");
  fails(await client({ ip: ip() })("POST", "/api/auth/login", { email: taken, password: `${PASSWORD}-autre` }), 400, "Email ou mot de passe incorrect");
  // Un code par minute et par boîte mail, dans les deux cas.
  for (const address of [taken, fresh]) fails(await client({ ip: ip() })("POST", "/api/auth/signup", signupBody(address)), 429, CODE_JUST_SENT);
  // Email non parti : même 503 qu'une nouvelle adresse, code effacé.
  const taken2 = await account(), fresh2 = newEmail();
  sent.length = 0;
  replies = [resend(403, { name: "validation_error", message: "The exemple.dz domain is not verified." }), resend(403, { name: "validation_error", message: "The exemple.dz domain is not verified." })];
  for (const address of [taken2, fresh2]) fails(await client({ ip: ip() })("POST", "/api/auth/signup", signupBody(address)), 503, EMAIL_FAILED);
  assert.equal(sent.length, 2);
  assert.equal(await codeRow(taken2, "signup"), undefined);
  // Langue de l'interface, sinon celle du compte.
  const arabic = await account(), english = await account();
  await (await getDb()).update(schema.users).set({ locale: "ar" }).where(eq(schema.users.email, arabic));
  sent.length = 0;
  replies = [delivered, delivered];
  ok(await client({ ip: ip() })("POST", "/api/auth/signup", signupBody(arabic)), "sans langue : celle du compte");
  ok(await client({ ip: ip() })("POST", "/api/auth/signup", { ...signupBody(english), locale: "en" }), "langue de l'interface");
  assert.match(sent[0].body.subject, /^لديك حساب بالفعل على /);
  assert.match(sent[1].body.subject, /^You already have a .+ account$/);
  assert.match(sent[1].body.text, /“Forgot password”/);
  // Développement (code affiché à l'écran, aucun email) : le message reste explicite, rien n'est envoyé.
  setEnv({ RESEND_API_KEY: undefined });
  try {
    fails(await client({ ip: ip() })("POST", "/api/auth/signup", signupBody(await account())), 400, "Un compte existe déjà avec cet email");
  } finally {
    setEnv({ RESEND_API_KEY: KEY });
  }
  assert.equal(sent.length, 2);
});

test("email du code dans la langue de l'interface (fr, en, ar) ; mot de passe oublié : à défaut, la langue du compte", async () => {
  // Inscription en anglais puis en arabe : objet et texte traduits (expiration en toutes lettres), code reçu valable.
  const cases = [
    ["en", /^Your .+ verification code$/, /^Your code: (\d{6})\n\nIt expires in 10 minutes\. If you did not make this request, you can ignore this email\.$/],
    ["ar", /^رمز التحقق الخاص بك على /, /^رمزك: (\d{6})\n\nتنتهي صلاحيته بعد 10 دقائق\. إذا لم تطلب هذا الرمز، فتجاهل هذه الرسالة\.$/],
  ] as const;
  for (const [locale, subject, text] of cases) {
    const email = newEmail(), c = client({ ip: ip() });
    sent.length = 0;
    replies = [delivered];
    ok(await c("POST", "/api/auth/signup", { ...signupBody(email), locale }), `inscription (${locale})`);
    assert.match(sent[0].body.subject, subject, locale);
    const code = text.exec(sent[0].body.text)?.[1];
    assert.ok(code, `texte (${locale}) : ${sent[0].body.text}`);
    ok(await c("POST", "/api/auth/verify", { email, code }), `code reçu (${locale})`);
  }
  // Langue absente ou inconnue : email en français, jamais un refus de l'inscription.
  for (const locale of [undefined, "de", 3]) {
    sent.length = 0;
    replies = [delivered];
    ok(await client({ ip: ip() })("POST", "/api/auth/signup", { ...signupBody(newEmail()), locale }), `langue ${String(locale)}`);
    assert.match(sent[0].body.subject, /^Votre code de vérification /);
    assert.ok(codeIn(sent[0]), String(locale));
  }
  // Mot de passe oublié : la langue de l'interface, sinon celle mémorisée sur le compte.
  const email = await account();
  await (await getDb()).update(schema.users).set({ locale: "ar" }).where(eq(schema.users.email, email));
  sent.length = 0;
  replies = [delivered];
  ok(await client({ ip: ip() })("POST", "/api/auth/forgot", { email }), "sans langue : celle du compte");
  assert.match(sent[0].body.subject, /^إعادة تعيين كلمة المرور على /);
  await minuteLater(email);
  replies = [delivered];
  ok(await client({ ip: ip() })("POST", "/api/auth/forgot", { email, locale: "en" }), "langue de l'interface");
  assert.match(sent[1].body.subject, /^Reset your .+ password$/);
  const code = /^Your code: (\d{6})\n/.exec(sent[1].body.text)?.[1] ?? "";
  ok(await client({ ip: ip() })("POST", "/api/auth/reset", { email, code, password: `${PASSWORD}-nouveau` }), "code de réinitialisation reçu");
});

test("staging, boîte unique (EMAIL_REDIRECT_TO) : chaque email part vers elle, destinataire rappelé dans l'objet ; jamais en production", async () => {
  const BOX = "boite-du-staging@exemple.dz";
  setEnv({ EMAIL_REDIRECT_TO: BOX, VERCEL_ENV: "preview" });
  try {
    // Inscription de deux comptes : les deux codes arrivent dans la même boîte, chacun dit pour quelle adresse.
    const emails = [newEmail(), newEmail()];
    for (const email of emails) {
      replies = [delivered];
      ok(await client({ ip: ip() })("POST", "/api/auth/signup", signupBody(email)), "inscription");
    }
    assert.deepEqual(sent.map((s) => s.body.to), [BOX, BOX]);
    emails.forEach((email, i) => assert.equal(sent[i].body.subject.startsWith(`[Staging, pour ${email}] Votre code de vérification `), true, sent[i].body.subject));
    ok(await client({ ip: ip() })("POST", "/api/auth/verify", { email: emails[1], code: codeIn(sent[1]) }), "code reçu dans la boîte unique");
    // Production : la variable est ignorée, l'email part à son destinataire (le serveur refuse d'ailleurs de démarrer).
    setEnv({ VERCEL_ENV: "production" });
    const email = newEmail();
    replies = [delivered];
    ok(await client({ ip: ip() })("POST", "/api/auth/signup", signupBody(email)), "inscription en production");
    assert.deepEqual([sent[2].body.to, sent[2].body.subject.startsWith("Votre code de vérification ")], [email, true]);
  } finally {
    setEnv({ EMAIL_REDIRECT_TO: undefined, VERCEL_ENV: undefined });
  }
});
