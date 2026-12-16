// Connexion et inscription avec Google ou Discord, de bout en bout (mission « connexion Google / Discord », lot 2) : les
// vraies routes (départ et retour), le vrai code d'échange (lib/server/oauth.ts) et le vrai compte (oauthSignIn) face à
// un faux Google et un faux Discord, qui jouent ici le rôle des serveurs des fournisseurs sans réseau :
// - page de consentement acceptée : un code lié au défi PKCE, à l'adresse de retour, à l'identifiant client et au nonce ;
// - point « token » : il refuse un code inconnu ou déjà servi, un mauvais client, une autre adresse de retour et un
//   vérificateur PKCE dont le SHA-256 n'est pas le défi, comme les vrais (RFC 7636) ;
// - Google : id_token signé RS256 par une vraie paire de clés du test, publiée en JWKS ; Discord : jeton d'accès puis
//   profil /users/@me.
// Les identifiants clients sont ceux du test, jamais de vraies clés. Ces tests prouvent le code de LOOP ; seul un essai
// avec les vrais identifiants, sur le staging, prouve la configuration chez Google et Discord.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { after, before, test } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "../../lib/server/db";
import { clearJwksCache } from "../../lib/server/jwt";
import { admin, liveCampaign, ok, PASSWORD, signup, state, videoUrl } from "./actors";
import { client, ORIGIN, setEnv, withTestDb, type ApiResult, type Client } from "./harness";
import { cookieOptions } from "./next-headers";

withTestDb("cb-routes-oauth-");

const GOOGLE = { id: "id-client-google-du-test", secret: "secret-google-du-test" };
const DISCORD = { id: "id-client-discord-du-test", secret: "secret-discord-du-test" };
const KEYS = {
  GOOGLE_CLIENT_ID: GOOGLE.id, GOOGLE_CLIENT_SECRET: GOOGLE.secret,
  DISCORD_CLIENT_ID: DISCORD.id, DISCORD_CLIENT_SECRET: DISCORD.secret,
};

// ── Faux fournisseurs ─────────────────────────────────────────────────────────────────────────────────────────────

type Provider = "google" | "discord";
/** Compte chez le fournisseur : identifiant stable, adresse email (vérifiée ou non), nom affiché. */
type Person = { sub: string; email: string; verified: boolean; name: string };
type Grant = { provider: Provider; who: Person; challenge: string; method: string; redirect: string; clientId: string; nonce: string | null; used: boolean };

const grants = new Map<string, Grant>();
const accessTokens = new Map<string, Person>();
/** Adresses appelées par le serveur de LOOP, dans l'ordre. */
const calls: string[] = [];
const tokenCalls = () => calls.filter((u) => u.endsWith("/token")).length;

const KID = "cle-du-test";
const googleKeys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const otherKeys = generateKeyPairSync("rsa", { modulusLength: 2048 });
/** Modification d'un id_token de Google, pour les tests de refus (autre clé, autres revendications). */
let googleTamper: { key?: KeyObject; claims?: Record<string, unknown> } = {};

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const reply = (body: object, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function idToken(g: Grant) {
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: "https://accounts.google.com", azp: g.clientId, aud: g.clientId, sub: g.who.sub, email: g.who.email,
    email_verified: g.who.verified, name: g.who.name, nonce: g.nonce, iat: now, exp: now + 3600, ...googleTamper.claims,
  };
  const data = `${b64({ alg: "RS256", kid: KID, typ: "JWT" })}.${b64(claims)}`;
  return `${data}.${sign("sha256", Buffer.from(data), googleTamper.key ?? googleKeys.privateKey).toString("base64url")}`;
}

/** Point « token » : mêmes contrôles que chez Google et Discord (code à usage unique, client, adresse de retour, PKCE). */
function token(provider: Provider, body: string) {
  const form = new URLSearchParams(body);
  const client = provider === "google" ? GOOGLE : DISCORD;
  const g = grants.get(form.get("code") ?? "");
  if (!g || g.provider !== provider || g.used) return reply({ error: "invalid_grant" }, 400);
  g.used = true;
  if (form.get("grant_type") !== "authorization_code") return reply({ error: "unsupported_grant_type" }, 400);
  if (form.get("client_id") !== client.id || form.get("client_secret") !== client.secret || g.clientId !== client.id) return reply({ error: "invalid_client" }, 401);
  if (form.get("redirect_uri") !== g.redirect) return reply({ error: "invalid_grant", error_description: "redirect_uri" }, 400);
  const verifier = form.get("code_verifier") ?? "";
  if (g.method !== "S256" || createHash("sha256").update(verifier).digest("base64url") !== g.challenge) return reply({ error: "invalid_grant", error_description: "code_verifier" }, 400);
  const access = randomBytes(24).toString("base64url");
  if (provider === "discord") {
    accessTokens.set(access, g.who);
    return reply({ access_token: access, token_type: "Bearer", expires_in: 604800, refresh_token: randomBytes(24).toString("base64url"), scope: "identify email" });
  }
  return reply({ access_token: access, token_type: "Bearer", expires_in: 3599, scope: "openid email profile", id_token: idToken(g) });
}

async function fakeFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  calls.push(url);
  if (url === "https://www.googleapis.com/oauth2/v3/certs") return reply({ keys: [{ ...googleKeys.publicKey.export({ format: "jwk" }), kid: KID, alg: "RS256", use: "sig" }] });
  if (url === "https://oauth2.googleapis.com/token") return token("google", String(init?.body ?? ""));
  if (url === "https://discord.com/api/oauth2/token") return token("discord", String(init?.body ?? ""));
  if (url === "https://discord.com/api/users/@me") {
    const who = accessTokens.get((new Headers(init?.headers).get("authorization") ?? "").replace(/^Bearer /, ""));
    if (!who) return reply({ message: "401: Unauthorized", code: 0 }, 401);
    return reply({ id: who.sub, username: who.name.toLowerCase().replace(/\s+/g, "_"), global_name: who.name, avatar: null, email: who.email, verified: who.verified });
  }
  throw new Error(`Réseau interdit dans ce test : ${url}`);
}

/** Page de consentement acceptée par `who` : le fournisseur renvoie le navigateur vers l'adresse de retour (code, état). */
function consent(auth: URL, who: Person): string {
  const p = auth.searchParams;
  const code = randomBytes(16).toString("hex");
  grants.set(code, {
    provider: auth.hostname === "accounts.google.com" ? "google" : "discord", who, used: false,
    challenge: p.get("code_challenge") ?? "", method: p.get("code_challenge_method") ?? "", redirect: p.get("redirect_uri") ?? "",
    clientId: p.get("client_id") ?? "", nonce: p.get("nonce"),
  });
  const back = new URL(p.get("redirect_uri")!);
  back.searchParams.set("code", code);
  back.searchParams.set("state", p.get("state")!);
  return back.toString();
}

const realFetch = globalThis.fetch;
before(() => {
  setEnv(KEYS);
  clearJwksCache();
  globalThis.fetch = fakeFetch as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
});

// ── Outils ────────────────────────────────────────────────────────────────────────────────────────────────────────

let n = 0;
const ip = () => `203.0.113.${100 + (++n % 150)}`;
const person = (what: string, over: Partial<Person> = {}): Person => {
  const id = `${Date.now()}${++n}`;
  return { sub: id, email: `${what}-${id}@test.dz`, verified: true, name: `Personne ${what}`, ...over };
};
const location = (r: ApiResult) => r.headers.get("location") ?? "";
const errorOf = (r: ApiResult) => {
  assert.equal(r.status, 303, `redirection attendue, reçu ${r.status}`);
  const url = new URL(location(r));
  assert.equal(`${url.pathname}${url.hash}`, "/espace#/connexion");
  return url.searchParams.get("oauth_error");
};
const opened = (r: ApiResult) => {
  assert.equal(r.status, 303, `redirection attendue, reçu ${r.status}`);
  assert.equal(location(r), `${ORIGIN}/espace#/`, "espace du compte");
};

/** Bouton « Continuer avec … » : départ du parcours, adresse de la page de consentement du fournisseur. */
async function start(c: Client, provider: Provider, query = "mode=signup&role=clipper") {
  const r = await c("GET", `/api/auth/oauth/${provider}?${query}`);
  assert.equal(r.status, 302, `départ ${provider} : ${r.status} ${location(r)}`);
  return new URL(location(r));
}
/** Parcours complet : départ, consentement de `who`, retour vers LOOP. */
async function signIn(c: Client, provider: Provider, who: Person, query?: string) {
  return c("GET", consent(await start(c, provider, query), who));
}

const usersWithEmail = async (email: string) => (await getDb()).select().from(schema.users).where(eq(schema.users.email, email.toLowerCase()));
const linksOf = async (userId: string) =>
  (await (await getDb()).select().from(schema.oauthAccounts).where(eq(schema.oauthAccounts.userId, userId))).map((a) => `${a.provider}:${a.subject}`).sort();
const flowCookie = (c: Client) => JSON.parse(Buffer.from(c.jar.get("cb_oauth")!, "base64url").toString("utf8")) as Record<string, unknown>;
const setFlowCookie = (c: Client, flow: Record<string, unknown>) => c.jar.set("cb_oauth", Buffer.from(JSON.stringify(flow)).toString("base64url"));

// ── Tests ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test("boutons proposés : Google et Discord avec leurs clés ; sans l'une des deux clés, ni bouton ni parcours", async () => {
  const visitor = client({ ip: ip() });
  assert.deepEqual((await state(visitor)).public.oauth, ["google", "discord"]);
  setEnv({ DISCORD_CLIENT_SECRET: undefined });
  try {
    assert.deepEqual((await state(visitor)).public.oauth, ["google"]);
    assert.equal(errorOf(await visitor("GET", "/api/auth/oauth/discord?mode=login")), "config");
    assert.equal(errorOf(await visitor("GET", "/api/auth/oauth/apple?mode=login")), "config");
    assert.equal(errorOf(await visitor("GET", "/api/auth/oauth/github?mode=login")), "config");
  } finally {
    setEnv(KEYS);
  }
  assert.equal(calls.length, 0, "aucun appel aux fournisseurs");
});

test("inscription avec Google : état, PKCE S256 et nonce ; cookie du parcours protégé et à usage unique ; compte clipper créé et connecté", async () => {
  const c = client({ ip: ip() }), who = person("google", { name: "Yanis Google" });
  const auth = await start(c, "google", "mode=signup&role=clipper");
  assert.equal(`${auth.origin}${auth.pathname}`, "https://accounts.google.com/o/oauth2/v2/auth");
  const p = Object.fromEntries(auth.searchParams);
  assert.deepEqual(
    { client_id: p.client_id, redirect_uri: p.redirect_uri, response_type: p.response_type, scope: p.scope, method: p.code_challenge_method, prompt: p.prompt },
    { client_id: GOOGLE.id, redirect_uri: `${ORIGIN}/api/auth/oauth/google/callback`, response_type: "code", scope: "openid email profile", method: "S256", prompt: "select_account" },
  );
  assert.match(p.state, /^[\w-]{43}$/, "état de 32 octets aléatoires");
  assert.match(p.nonce, /^[\w-]{43}$/, "nonce de 32 octets aléatoires");
  assert.match(p.code_challenge, /^[\w-]{43}$/, "défi PKCE (SHA-256)");
  const flow = flowCookie(c);
  assert.equal(createHash("sha256").update(String(flow.v)).digest("base64url"), p.code_challenge, "le défi est le SHA-256 du vérificateur gardé");
  assert.deepEqual(cookieOptions.get(c.jar)?.get("cb_oauth"), { httpOnly: true, secure: false, sameSite: "lax", path: "/api/auth/oauth", maxAge: 600 }, "Secure en production (NODE_ENV)");

  const back = consent(auth, who);
  const before = tokenCalls();
  opened(await c("GET", back));
  assert.equal(tokenCalls(), before + 1, "un seul échange du code");
  assert.equal(c.jar.has("cb_oauth"), false, "cookie du parcours effacé au retour");
  assert.ok(c.jar.has("cb_session"), "session ouverte");
  const session = cookieOptions.get(c.jar)?.get("cb_session");
  assert.deepEqual({ httpOnly: session?.httpOnly, sameSite: session?.sameSite, path: session?.path }, { httpOnly: true, sameSite: "lax", path: "/" });

  const { me } = await state(c);
  assert.deepEqual({ role: me.role, email: me.email, name: me.name, hasPassword: me.hasPassword, providers: me.providers }, { role: "clipper", email: who.email, name: "Yanis Google", hasPassword: false, providers: ["google"] });
  assert.equal(me.consent.required, true, "conditions d'utilisation demandées à l'écran suivant");
  // Vérification des clippers : profil « en attente d'examen » dès la création, comme une inscription par email.
  assert.deepEqual({ verification: me.verification, verified: me.verified, history: me.verificationHistory }, { verification: "pending", verified: false, history: [] });
  assert.equal((await usersWithEmail(who.email)).length, 1);
  assert.deepEqual(await linksOf(me.id), [`google:${who.sub}`]);

  // Le même retour rejoué (lien copié, retour arrière) : cookie déjà consommé, rien n'est échangé.
  assert.equal(errorOf(await c("GET", back)), "state");
  assert.equal(tokenCalls(), before + 1);
});

test("inscription avec Discord en agence : PKCE S256, pas de « prompt=none », profil lu avec le jeton, compte agence créé", async () => {
  const c = client({ ip: ip() }), who = person("discord", { name: "Studio Discord" });
  const auth = await start(c, "discord", "mode=signup&role=agence");
  assert.equal(`${auth.origin}${auth.pathname}`, "https://discord.com/oauth2/authorize");
  const p = Object.fromEntries(auth.searchParams);
  assert.deepEqual(
    { client_id: p.client_id, redirect_uri: p.redirect_uri, response_type: p.response_type, scope: p.scope, method: p.code_challenge_method },
    { client_id: DISCORD.id, redirect_uri: `${ORIGIN}/api/auth/oauth/discord/callback`, response_type: "code", scope: "identify email", method: "S256" },
  );
  assert.equal(p.prompt, undefined, "l'écran d'autorisation de Discord reste affiché");
  assert.equal(p.nonce, undefined, "Discord : OAuth 2.0 sans nonce");
  assert.match(p.state, /^[\w-]{43}$/);

  opened(await c("GET", consent(auth, who)));
  assert.ok(calls.includes("https://discord.com/api/users/@me"), "profil Discord demandé");
  const { me } = await state(c);
  assert.deepEqual({ role: me.role, email: me.email, name: me.name, providers: me.providers }, { role: "agence", email: who.email, name: "Studio Discord", providers: ["discord"] });
  assert.deepEqual(await linksOf(me.id), [`discord:${who.sub}`]);
  assert.equal(me.verification, "none", "badge des agences : aucune demande, sans examen de clipper");
});

test("inscription avec Discord en clipper : espace clipper ouvert tout de suite, premier clip validé et gain calculé, profil toujours « en attente d'examen »", async () => {
  const team = await admin(), agency = await signup("agence");
  const live = await liveCampaign(agency, team);
  const c = client({ ip: ip() }), who = person("clipper-discord", { name: "Rania Discord" });
  opened(await signIn(c, "discord", who, "mode=signup&role=clipper"));
  let { me } = await state(c);
  assert.deepEqual({ role: me.role, providers: me.providers, verification: me.verification, history: me.verificationHistory }, { role: "clipper", providers: ["discord"], verification: "pending", history: [] });
  // Écran des conditions, puis le travail sans attendre l'équipe : compte TikTok vérifié, campagne rejointe, clip envoyé.
  ok(await c("POST", "/api/me/consent", { terms: true, adult: true }), "conditions acceptées");
  const handle = `rania${n}`;
  const social = ok(await c("POST", "/api/social", { platform: "TikTok", handle }), "compte TikTok ajouté").data.id as string;
  ok(await c("POST", `/api/social/${social}/verify`), "compte TikTok vérifié");
  ok(await c("POST", `/api/campaigns/${live}/membership`, { joined: true }), "campagne rejointe avant tout examen");
  const sent = ok(await c("POST", "/api/clips", { campaignId: live, title: "Premier clip", links: [{ platform: "TikTok", url: videoUrl({ handles: { TikTok: handle } }, "TikTok") }] }), "clip envoyé avant tout examen");
  const [clip] = sent.data.ids as string[];
  ok(await team("POST", `/api/clips/${clip}/views`, { views: 12_000, likes: 500 }), "vues relevées");
  ok(await team("POST", `/api/clips/${clip}/review`, { approve: true }), "clip validé");
  ({ me } = await state(c));
  assert.ok(me.earned > 0, "gain calculé");
  assert.equal(me.verification, "pending", "l'examen du profil suit son cours à part");
});

test("compte existant : même adresse (écrite autrement) reliée au compte, sans doublon ; reconnu ensuite par l'identifiant du fournisseur", async () => {
  const clipper = await signup("clipper");
  const variant = clipper.email[0].toUpperCase() + clipper.email.slice(1);
  const googleWho = person("lien", { email: variant }), discordWho = person("lien-discord", { email: clipper.email });

  const viaGoogle = client({ ip: ip() });
  opened(await signIn(viaGoogle, "google", googleWho, "mode=login"));
  assert.equal((await state(viaGoogle)).me.id, clipper.id, "connecté au compte existant");
  const viaDiscord = client({ ip: ip() });
  opened(await signIn(viaDiscord, "discord", discordWho, "mode=login"));
  assert.equal((await state(viaDiscord)).me.id, clipper.id);
  assert.equal((await usersWithEmail(clipper.email)).length, 1, "un seul compte pour cette adresse");
  assert.deepEqual(await linksOf(clipper.id), [`discord:${discordWho.sub}`, `google:${googleWho.sub}`].sort());

  // Adresse changée chez Google depuis : le compte reste reconnu par l'identifiant Google, aucun compte n'est créé.
  const moved = { ...googleWho, email: `nouvelle-${googleWho.sub}@test.dz` };
  const again = client({ ip: ip() });
  opened(await signIn(again, "google", moved, "mode=signup&role=clipper"));
  assert.equal((await state(again)).me.id, clipper.id);
  assert.equal((await usersWithEmail(moved.email)).length, 0);
  assert.equal((await linksOf(clipper.id)).length, 2, "pas de second lien Google");

  // Inscription « clipper » avec l'adresse d'une agence : connexion à l'agence, son rôle ne change pas.
  const agency = await signup("agence");
  const asAgency = client({ ip: ip() });
  opened(await signIn(asAgency, "google", person("agence", { email: agency.email }), "mode=signup&role=clipper"));
  const { me } = await state(asAgency);
  assert.deepEqual({ id: me.id, role: me.role }, { id: agency.id, role: "agence" });

  // Le mot de passe du compte relié marche toujours.
  ok(await client({ ip: ip() })("POST", "/api/auth/login", { email: clipper.email, password: PASSWORD }), "connexion par mot de passe");
});

test("« Se connecter » sans compte LOOP : refusé (no_account), aucun compte créé, aucune session", async () => {
  const c = client({ ip: ip() }), who = person("inconnu");
  for (const provider of ["google", "discord"] as const) {
    assert.equal(errorOf(await signIn(c, provider, { ...who, sub: `${who.sub}-${provider}` }, "mode=login")), "no_account", provider);
  }
  assert.equal((await usersWithEmail(who.email)).length, 0);
  assert.equal((await c("GET", "/api/state")).data.user, null);
});

test("retours refusés sans échange du code : état différent, autre navigateur, parcours expiré, consentement refusé", async () => {
  const before = tokenCalls();
  const c = client({ ip: ip() }), who = person("refus");

  // État modifié dans l'adresse de retour.
  const forged = new URL(consent(await start(c, "google"), who));
  forged.searchParams.set("state", randomBytes(32).toString("base64url"));
  assert.equal(errorOf(await c("GET", forged.toString())), "state");

  // Retour ouvert dans un autre navigateur, sans le cookie du parcours.
  const back = consent(await start(c, "discord"), who);
  assert.equal(errorOf(await client({ ip: ip() })("GET", back)), "state");

  // Parcours de plus de 10 minutes.
  const late = consent(await start(c, "google"), who);
  setFlowCookie(c, { ...flowCookie(c), e: Date.now() - 1000 });
  assert.equal(errorOf(await c("GET", late)), "state");

  // Retour d'un parcours Google sur l'adresse de Discord.
  const google = new URL(consent(await start(c, "google"), who));
  assert.equal(errorOf(await c("GET", `/api/auth/oauth/discord/callback${google.search}`)), "state");

  // Consentement refusé chez le fournisseur.
  const auth = await start(c, "discord");
  assert.equal(errorOf(await c("GET", `/api/auth/oauth/discord/callback?error=access_denied&state=${auth.searchParams.get("state")}`)), "denied");

  assert.equal(tokenCalls(), before, "aucun code échangé");
  assert.equal((await usersWithEmail(who.email)).length, 0);
  assert.equal(c.jar.has("cb_session"), false);
});

test("PKCE : un vérificateur qui n'est pas celui du départ est refusé par le fournisseur, rien n'est créé", async () => {
  const c = client({ ip: ip() }), who = person("pkce");
  for (const provider of ["google", "discord"] as const) {
    const back = consent(await start(c, provider), who);
    setFlowCookie(c, { ...flowCookie(c), v: randomBytes(48).toString("base64url") });
    assert.equal(errorOf(await c("GET", back)), "failed", provider);
  }
  assert.equal((await usersWithEmail(who.email)).length, 0);
});

test("adresse email non vérifiée chez Google ou Discord : refusée (email)", async () => {
  const c = client({ ip: ip() });
  const who = person("non-verifiee", { verified: false });
  assert.equal(errorOf(await signIn(c, "google", who)), "email");
  assert.equal(errorOf(await signIn(c, "discord", { ...who, sub: `${who.sub}-d` })), "email");
  assert.equal((await usersWithEmail(who.email)).length, 0);
});

test("id_token de Google modifié : autre clé, autre audience, autre nonce ou expiré, refusé (failed)", async () => {
  const c = client({ ip: ip() }), who = person("jeton");
  const cases: [string, typeof googleTamper][] = [
    ["signé par une autre clé", { key: otherKeys.privateKey }],
    ["autre application (aud)", { claims: { aud: "autre-client", azp: "autre-client" } }],
    ["autre nonce", { claims: { nonce: randomBytes(32).toString("base64url") } }],
    ["expiré", { claims: { exp: Math.floor(Date.now() / 1000) - 3600 } }],
    ["autre émetteur", { claims: { iss: "https://faux-google.test" } }],
  ];
  try {
    for (const [what, tamper] of cases) {
      googleTamper = tamper;
      assert.equal(errorOf(await signIn(c, "google", who)), "failed", what);
    }
  } finally {
    googleTamper = {};
  }
  assert.equal((await usersWithEmail(who.email)).length, 0);
  opened(await signIn(c, "google", who));
});

test("compte de l'équipe ou compte suspendu : connexion par Google ou Discord refusée, aucun lien ajouté", async () => {
  const team = await admin();
  const c = client({ ip: ip() });
  assert.equal(errorOf(await signIn(c, "google", person("equipe", { email: team.email }), "mode=login")), "admin");
  assert.equal(errorOf(await signIn(c, "discord", person("equipe-d", { email: team.email }), "mode=login")), "admin");
  assert.deepEqual(await linksOf(team.id), []);

  const clipper = await signup("clipper");
  await (await getDb()).update(schema.users).set({ status: "Suspendu" }).where(eq(schema.users.id, clipper.id));
  assert.equal(errorOf(await signIn(c, "google", person("suspendu", { email: clipper.email }), "mode=login")), "suspended");
  assert.deepEqual(await linksOf(clipper.id), []);
  assert.equal(c.jar.has("cb_session"), false);
});

test("parrainage : le code du lien d'inscription suit le parcours Google jusqu'au compte créé", async () => {
  const sponsor = await signup("clipper");
  const code = (await state(sponsor)).referral.code as string;
  assert.ok(code, "code de parrainage du parrain");
  const c = client({ ip: ip() }), who = person("filleul");
  opened(await signIn(c, "google", who, `mode=signup&role=clipper&ref=${encodeURIComponent(code)}`));
  const [created] = await usersWithEmail(who.email);
  assert.equal(created.referredBy, sponsor.id);
});
