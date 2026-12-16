// Droits d'accès de chaque route de l'API. La table ROUTES dit, pour chaque fichier app/api/**/route.ts et chaque méthode
// qu'il exporte, qui peut l'appeler : le test échoue si une route ou une méthode y manque (nouvelle route sans droits
// décidés) ou n'existe plus. Chaque route est appelée sans session, puis par un clipper, une agence et l'équipe, avec un
// identifiant inconnu et un corps vide : un rôle non autorisé est refusé avant toute lecture (401 sans session, 403
// sinon) ; un rôle autorisé passe ce contrôle (la requête échoue ensuite sur ses données : 400, 404).
// Équipe aux droits limités (lib/server/team.ts) : la table TEAM dit, pour chaque route ouverte à l'admin, les domaines
// qu'elle exige ; un membre qui n'a que l'un des domaines est admis sur leurs routes et refusé (403) sur les autres.
// Puis les ressources d'un autre compte : conversations de campagne, comptes sociaux, notifications, preuves des recours
// (images réservées au clipper et à l'équipe), et un compte suspendu. Les autres ressources (campagnes, clips, recours,
// retraits, recharges, paiements en ligne, factures) sont essayées par les tests de leurs routes.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "../../lib/server/db";
import { rateLimitKey } from "../../lib/server/rate-limit";
import { mailboxKey } from "../../lib/server/rules";
import { TEAM_AREAS, TEAM_FORBIDDEN, type TeamAccess } from "../../lib/server/team";
import { admin, fails, liveCampaign, ok, PASSWORD, signup, state, submitClip, verifiedClipper } from "./actors";
import { client, ROOT, setEnv, statusOf, withTestDb, type ApiResult, type Client } from "./harness";

withTestDb("cb-routes-permissions-");

type Role = "clipper" | "agence" | "admin";
const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] as const;
type Method = (typeof METHODS)[number];
/**
 * public : sans connexion (inscription, connexion et code de la double authentification de l'équipe, état public, images,
 * lien de parrainage, état du service) ;
 * user : tout compte connecté ; rôles : ces rôles seulement ; cron : planificateur (Authorization: Bearer <CRON_SECRET>),
 * jamais une session ; webhook : serveurs de Chargily (signature du corps), jamais une session.
 */
type Access = "public" | "user" | "cron" | "webhook" | Role[];

const ADMIN: Role[] = ["admin"], AGENCY: Role[] = ["agence"], CLIPPER: Role[] = ["clipper"];
const ROUTES: Record<string, Partial<Record<Method, Access>>> = {
  "/api/admin/audit": { GET: ADMIN },
  "/api/admin/clips": { GET: ADMIN },
  "/api/admin/clippers/[id]/verification": { GET: ADMIN, POST: ADMIN },
  "/api/agency/clips": { GET: AGENCY },
  "/api/admin/users": { GET: ADMIN },
  "/api/admin/finance": { GET: ADMIN },
  "/api/admin/finance/entries": { POST: ADMIN },
  "/api/admin/finance/export": { GET: ADMIN },
  "/api/admin/settings": { PATCH: ADMIN },
  "/api/admin/team": { GET: ADMIN, POST: ADMIN },
  "/api/admin/team/[id]": { PATCH: ADMIN },
  "/api/admin/team/[id]/invitation": { POST: ADMIN },
  "/api/admin/track-views": { POST: ADMIN },
  "/api/admin/transactions": { GET: ADMIN },
  "/api/admin/transactions/export": { GET: ADMIN },
  "/api/admin/users/[id]": { PATCH: ADMIN },
  "/api/admin/users/[id]/delete": { GET: ADMIN, POST: ADMIN },
  "/api/admin/users/[id]/verification": { POST: ADMIN },
  "/api/appeals/[id]/review": { POST: ADMIN },
  "/api/auth/2fa": { POST: "public" },
  "/api/auth/forgot": { POST: "public" },
  "/api/auth/login": { POST: "public" },
  "/api/auth/logout": { POST: "public" },
  "/api/auth/oauth/[provider]": { GET: "public" },
  "/api/auth/oauth/[provider]/callback": { GET: "public", POST: "public" },
  "/api/auth/password": { POST: "user" },
  "/api/auth/reset": { POST: "public" },
  "/api/auth/signup": { POST: "public" },
  "/api/auth/verify": { POST: "public" },
  "/api/campaigns": { POST: ["agence", "admin"] },
  "/api/campaigns/[id]": { PATCH: ["agence", "admin"], PUT: AGENCY, DELETE: AGENCY },
  "/api/campaigns/[id]/budget": { POST: AGENCY },
  "/api/campaigns/[id]/membership": { POST: CLIPPER },
  "/api/campaigns/[id]/messages": { POST: ["clipper", "agence", "admin"] },
  "/api/clips": { POST: CLIPPER },
  "/api/clips/[id]/appeal": { POST: CLIPPER },
  "/api/clips/[id]/history": { GET: ADMIN },
  "/api/clips/[id]/ownership": { POST: ADMIN },
  "/api/clips/[id]/review": { POST: ADMIN },
  "/api/clips/[id]/views": { POST: ADMIN },
  "/api/credit": { POST: AGENCY },
  "/api/credit/checkout": { POST: AGENCY },
  "/api/credit/checkout/[id]": { POST: AGENCY },
  "/api/cron/views": { GET: "cron" },
  "/api/health": { GET: "public", HEAD: "public" },
  "/api/lessons": { POST: ADMIN },
  "/api/lessons/[id]": { PUT: ADMIN, DELETE: ADMIN },
  "/api/lessons/[id]/move": { POST: ADMIN },
  "/api/me": { PATCH: "user" },
  "/api/me/consent": { POST: ["clipper", "agence"] },
  "/api/me/deletion": { POST: ["clipper", "agence"], DELETE: ["clipper", "agence"] },
  "/api/me/verification": { POST: CLIPPER },
  "/api/media/[id]": { GET: "public" },
  "/api/messages/read": { POST: ["clipper", "agence", "admin"] },
  "/api/notifications/read": { POST: "user" },
  "/api/payments/chargily/webhook": { POST: "webhook" },
  "/api/payments/simulate/[id]": { POST: AGENCY },
  "/api/referral/[code]": { GET: "public" },
  "/api/social": { POST: CLIPPER },
  "/api/social/[id]": { DELETE: CLIPPER },
  "/api/social/[id]/verify": { POST: CLIPPER },
  "/api/state": { GET: "public" },
  "/api/transactions/[id]/document": { GET: "user" },
  "/api/transactions/[id]/review": { POST: ADMIN },
  "/api/verification": { POST: AGENCY },
  "/api/withdrawals": { POST: CLIPPER },
};

/**
 * Domaines de l'équipe exigés par chaque route ouverte à l'admin (« MÉTHODE chemin ») : un membre limité qui n'en a aucun
 * est refusé (403, TEAM_FORBIDDEN) ; « complet » : accès complet seulement. Les routes ouvertes à tout compte connecté qui
 * n'y figurent pas (mot de passe, profil, notifications) restent ouvertes à toute l'équipe. Lecture des clips : modération
 * et fiches d'une campagne, d'un compte ou d'un retrait ; des opérations : Paiements et fiche d'un compte.
 */
const CLIP_READERS: TeamAccess[] = ["clips", "campagnes", "comptes", "argent"];
const TEAM: Record<string, TeamAccess[]> = {
  "GET /api/admin/audit": ["complet"],
  "GET /api/admin/clips": CLIP_READERS,
  "GET /api/admin/clippers/[id]/verification": ["comptes"],
  "POST /api/admin/clippers/[id]/verification": ["comptes"],
  "GET /api/admin/users": ["comptes"],
  "GET /api/admin/finance": ["argent"],
  "POST /api/admin/finance/entries": ["argent"],
  "GET /api/admin/finance/export": ["argent"],
  "PATCH /api/admin/settings": ["complet"],
  "GET /api/admin/team": ["complet"],
  "POST /api/admin/team": ["complet"],
  "PATCH /api/admin/team/[id]": ["complet"],
  "POST /api/admin/team/[id]/invitation": ["complet"],
  "POST /api/admin/track-views": ["clips"],
  "GET /api/admin/transactions": ["argent", "comptes"],
  "GET /api/admin/transactions/export": ["argent"],
  "PATCH /api/admin/users/[id]": ["comptes"],
  "GET /api/admin/users/[id]/delete": ["comptes"],
  "POST /api/admin/users/[id]/delete": ["comptes"],
  "POST /api/admin/users/[id]/verification": ["comptes"],
  "POST /api/appeals/[id]/review": ["clips"],
  "POST /api/campaigns": ["campagnes"],
  "PATCH /api/campaigns/[id]": ["campagnes"],
  "POST /api/campaigns/[id]/messages": ["messages"],
  "GET /api/clips/[id]/history": CLIP_READERS,
  "POST /api/clips/[id]/ownership": ["clips"],
  "POST /api/clips/[id]/review": ["clips"],
  "POST /api/clips/[id]/views": ["clips"],
  "POST /api/lessons": ["academie"],
  "PUT /api/lessons/[id]": ["academie"],
  "DELETE /api/lessons/[id]": ["academie"],
  "POST /api/lessons/[id]/move": ["academie"],
  "POST /api/messages/read": ["messages"],
  "GET /api/transactions/[id]/document": ["argent", "comptes"],
  "POST /api/transactions/[id]/review": ["argent"],
};

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? routeFiles(join(dir, d.name)) : d.name === "route.ts" ? [join(dir, d.name)] : []));
}

/** Chaque appel de la table : chemin avec ses paramètres remplacés par un identifiant inconnu, corps vide sauf en lecture. */
const calls = () => Object.entries(ROUTES).flatMap(([path, methods]) => Object.entries(methods).map(([method, access]) => ({
  label: `${method} ${path}`, method, url: path.replace(/\[\w+\]/g, "inconnu"), body: method === "GET" || method === "HEAD" || method === "DELETE" ? undefined : {}, access: access!,
})));
const label = (call: { label: string }, r: ApiResult) => `${call.label} : ${statusOf(r)}`;
const CRON_SECRET = "secret-des-tests-de-droits-0123456789";

test("la table des droits couvre chaque route de l'API et chaque méthode exportée", async () => {
  const found: Record<string, string[]> = {};
  for (const file of routeFiles(join(ROOT, "app", "api"))) {
    const mod = (await import(file)) as Record<string, unknown>;
    found[`/${relative(join(ROOT, "app"), dirname(file)).split(sep).join("/")}`] = METHODS.filter((m) => typeof mod[m] === "function");
  }
  const table = Object.fromEntries(Object.entries(ROUTES).map(([path, methods]) => [path, METHODS.filter((m) => m in methods)]));
  const sorted = (o: Record<string, string[]>) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
  assert.deepEqual(sorted(found), sorted(table));
  // Chaque route réservée à des rôles dont l'admin a ses domaines dans TEAM, et TEAM ne nomme que des routes de l'admin.
  const team = calls().filter((c) => Array.isArray(c.access) && c.access.includes("admin")).map((c) => c.label);
  assert.deepEqual(team.filter((l) => !(l in TEAM)), [], "routes de l'équipe sans domaines décidés");
  assert.deepEqual(Object.keys(TEAM).filter((l) => !calls().some((c) => c.label === l && (c.access === "user" || (Array.isArray(c.access) && c.access.includes("admin"))))), []);
});

test("sans session : chaque route réservée répond 401, le relevé planifié et le webhook refusent ; les routes publiques répondent", async () => {
  setEnv({ CRON_SECRET });
  try {
    const visitor = client({ ip: "203.0.113.90" });
    for (const call of calls()) {
      const r = await visitor(call.method, call.url, call.body);
      if (call.access === "public") assert.ok(![401, 403, 500].includes(r.status), label(call, r));
      // Webhook sans signature : jamais accepté (503 ici, paiement en ligne non configuré ; 401 avec la clé : wallet.test.ts).
      else if (call.access === "webhook") assert.ok(r.status >= 400 && r.status !== 500, label(call, r));
      else if (call.access === "cron") assert.equal(r.status, 401, label(call, r));
      else assert.deepEqual([r.status, r.data?.error], [401, "Veuillez vous connecter"], label(call, r));
    }
  } finally {
    setEnv({ CRON_SECRET: undefined });
  }
});

test("chaque rôle : refusé (403) sur les routes des autres rôles, admis sur les siennes ; jamais le relevé planifié", async () => {
  setEnv({ CRON_SECRET });
  try {
    const actors: [Role, Client][] = [["clipper", await signup("clipper")], ["agence", await signup("agence")], ["admin", await admin()]];
    for (const [role, actor] of actors) {
      for (const call of calls()) {
        // Routes publiques et webhook : essayées sans session (la déconnexion fermerait la session de l'acteur).
        if (call.access === "public" || call.access === "webhook") continue;
        const r = await actor(call.method, call.url, call.body);
        const what = `${role} · ${label(call, r)}`;
        if (call.access === "cron") assert.equal(r.status, 401, what);
        else if (call.access === "user" || call.access.includes(role)) assert.ok(![401, 403, 500].includes(r.status), what);
        else assert.deepEqual([r.status, r.data?.error], [403, "Accès refusé"], what);
      }
    }
  } finally {
    setEnv({ CRON_SECRET: undefined });
  }
});

test("équipe aux droits limités : un membre est admis sur les routes de son domaine, refusé (403) sur les autres", async () => {
  setEnv({ CRON_SECRET });
  try {
    for (const area of TEAM_AREAS) {
      const member = await admin({ rights: [area] });
      for (const call of calls()) {
        if (call.access === "public" || call.access === "webhook" || call.access === "cron") continue;
        if (call.access !== "user" && !call.access.includes("admin")) continue;
        const need = TEAM[call.label], r = await member(call.method, call.url, call.body);
        const what = `${area} · ${label(call, r)}`;
        if (!need || need.includes(area)) assert.ok(![401, 403, 500].includes(r.status), what);
        else assert.deepEqual([r.status, r.data?.error], [403, TEAM_FORBIDDEN], what);
      }
    }
  } finally {
    setEnv({ CRON_SECRET: undefined });
  }
});

type Thread = { campaignId: string; clipperId: string; messages: { body: string }[] };
type Note = { id: string; text: string; unread: boolean };
const bodies = (s: { threads: Thread[] }) => s.threads.flatMap((t) => t.messages.map((m) => m.body)).sort();

test("conversations : une agence ne lit ni n'écrit dans celles d'une autre, l'équipe ne répond pas à sa place, un clipper n'écrit que dans la sienne", async () => {
  const team = await admin(), owner = await signup("agence"), rival = await signup("agence");
  const live = await liveCampaign(owner, team);
  const clipper = await signup("clipper"), other = await signup("clipper");
  ok(await clipper("POST", `/api/campaigns/${live}/messages`, { body: "Bonjour, une question sur les règles." }), "question du clipper");
  const thread = { campaignId: live, clipperId: clipper.id };

  fails(await rival("POST", `/api/campaigns/${live}/messages`, { body: "Réponse", clipperId: clipper.id }), 404, "Campagne introuvable");
  fails(await rival("POST", "/api/messages/read", thread), 404, "Campagne introuvable");
  assert.deepEqual((await state(rival)).threads, []);
  fails(await team("POST", `/api/campaigns/${live}/messages`, { body: "Réponse", clipperId: clipper.id }), 403, "Cette campagne appartient à une agence");
  fails(await team("POST", "/api/messages/read", thread), 403, "Cette campagne appartient à une agence");
  assert.ok(!(await state(team)).threads.some((t: Thread) => t.campaignId === live), "conversation absente chez l'équipe");
  // L'agence répond seulement à un clipper qui lui a écrit.
  fails(await owner("POST", `/api/campaigns/${live}/messages`, { body: "Bonjour", clipperId: other.id }), 400, "Vous pouvez seulement répondre à un clipper qui vous a écrit");
  ok(await owner("POST", `/api/campaigns/${live}/messages`, { body: "Voici la réponse.", clipperId: clipper.id }), "réponse de l'agence");

  // Un autre clipper : clipperId ignoré, son message ouvre sa propre conversation ; il ne lit pas celle du premier.
  ok(await other("POST", `/api/campaigns/${live}/messages`, { body: "Une autre question.", clipperId: clipper.id }), "question d'un autre clipper");
  ok(await other("POST", "/api/messages/read", thread), "lecture de sa propre conversation");
  assert.deepEqual(bodies(await state(clipper)), ["Bonjour, une question sur les règles.", "Voici la réponse."]);
  assert.deepEqual(bodies(await state(other)), ["Une autre question."]);
  assert.deepEqual(bodies(await state(owner)), ["Bonjour, une question sur les règles.", "Une autre question.", "Voici la réponse."]);
  assert.equal((await state(clipper)).threads[0].messages.length, 2, "réponse toujours non lue chez le clipper");

  // Notifications : celles d'un autre compte ne sont jamais marquées comme lues.
  const reply = (await state(clipper)).notifications.find((n: Note) => n.unread && n.text.includes("Voici la réponse")) as Note;
  assert.ok(reply, "réponse notifiée au clipper");
  ok(await other("POST", "/api/notifications/read", { ids: [reply.id] }), "lecture demandée par un autre compte");
  ok(await other("POST", "/api/notifications/read", {}), "tout lire, pour un autre compte");
  assert.equal((await state(clipper)).notifications.find((n: Note) => n.id === reply.id)?.unread, true);
});

test("comptes sociaux : un clipper ne vérifie ni ne retire le compte d'un autre", async () => {
  const clipper = await signup("clipper"), other = await signup("clipper");
  const { id } = ok(await clipper("POST", "/api/social", { platform: "TikTok", handle: "moncompte" }), "compte ajouté").data;
  fails(await other("POST", `/api/social/${id}/verify`), 404, "Compte introuvable");
  fails(await other("DELETE", `/api/social/${id}`), 404, "Compte introuvable");
  assert.deepEqual((await state(clipper)).me.socialAccounts.map((a: { id: string; status: string }) => [a.id, a.status]), [[id, "pending"]]);
  assert.equal((await state(other)).me.socialAccounts.length, 0);
});

// PNG 4×4 rouge.
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAEAQMAAACTPww9AAAAA1BMVEX/AAAZ4gk3AAAAC0lEQVQI12NgQAcAABQAAWo9jqcAAAAASUVORK5CYII=";

test("images : la preuve d'un recours est réservée au clipper et à l'équipe, jamais gardée en cache ; une photo de profil reste publique", async () => {
  const team = await admin(), agency = await signup("agence");
  const live = await liveCampaign(agency, team);
  const clipper = await verifiedClipper(["TikTok"]), stranger = await signup("clipper");
  const [clip] = await submitClip(clipper, live, ["TikTok"]);
  ok(await team("POST", `/api/clips/${clip}/review`, { approve: false, reason: "Vidéo hors sujet" }), "clip refusé");
  ok(await clipper("POST", `/api/clips/${clip}/appeal`, { message: "Ma vidéo respecte toutes les règles de la campagne.", proof: PNG }), "recours");
  const proof = (await state(clipper)).appeals[0].proof as string;
  assert.match(proof, /^\/api\/media\/[a-z0-9]{16}$/);
  assert.equal((await state(team)).appeals.find((a: { proof: string }) => a.proof === proof)?.proof, proof);

  const refused: [string, Client][] = [["visiteur", client({ ip: "203.0.113.91" })], ["autre clipper", stranger], ["agence de la campagne", agency]];
  for (const [who, c] of refused) {
    const r = await c("GET", proof);
    assert.deepEqual([r.status, r.data?.error], [404, "Image introuvable"], who);
  }
  for (const [who, c] of [["clipper", clipper], ["équipe", team]] as [string, Client][]) {
    const r = await c("GET", proof);
    assert.equal(r.status, 200, who);
    assert.equal(r.headers.get("content-type"), "image/png", who);
    assert.equal(r.headers.get("cache-control"), "private, no-store", who);
  }

  ok(await clipper("PATCH", "/api/me", { avatar: PNG }), "photo de profil");
  const avatar = (await state(clipper)).me.avatar as string;
  const r = await client({ ip: "203.0.113.92" })("GET", avatar);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "public, max-age=31536000, immutable");
});

test("mot de passe changé ou réinitialisé : les sessions des autres appareils sont fermées", async () => {
  const laptop = await signup("clipper"), next = "Nouveau2026pass";
  let n = 0;
  const device = () => client({ ip: `203.0.113.${++n}` });
  const signedIn = async (c: Client) => ((await c("GET", "/api/state")).data.me?.id ?? null) as string | null;
  const phone = device();
  ok(await phone("POST", "/api/auth/login", { email: laptop.email, password: PASSWORD }), "connexion du téléphone");
  assert.deepEqual([await signedIn(laptop), await signedIn(phone)], [laptop.id, laptop.id]);
  // Changé depuis l'ordinateur : le téléphone est déconnecté, l'ordinateur reste connecté.
  ok(await laptop("POST", "/api/auth/password", { current: PASSWORD, next }), "mot de passe changé");
  assert.deepEqual([await signedIn(laptop), await signedIn(phone)], [laptop.id, null]);
  fails(await phone("PATCH", "/api/me", { name: "Autre nom" }), 401, "Veuillez vous connecter");
  // Oublié puis réinitialisé depuis un nouvel appareil : toutes les autres sessions sont fermées, ordinateur compris.
  ok(await phone("POST", "/api/auth/login", { email: laptop.email, password: next }), "téléphone reconnecté");
  const fresh = device();
  await (await getDb()).delete(schema.rateLimits).where(eq(schema.rateLimits.key, rateLimitKey("codeResend", mailboxKey(laptop.email))));
  const { devCode } = ok(await fresh("POST", "/api/auth/forgot", { email: laptop.email }), "code demandé").data;
  ok(await fresh("POST", "/api/auth/reset", { email: laptop.email, code: devCode, password: PASSWORD }), "mot de passe réinitialisé");
  assert.deepEqual([await signedIn(laptop), await signedIn(phone), await signedIn(fresh)], [null, null, laptop.id]);
  // L'ancien mot de passe ne sert plus.
  fails(await device()("POST", "/api/auth/login", { email: laptop.email, password: next }), 400, "Email ou mot de passe incorrect");
});

test("compte suspendu : sessions fermées, plus aucune action ni connexion ; état public seulement", async () => {
  const team = await admin(), clipper = await signup("clipper");
  ok(await team("PATCH", `/api/admin/users/${clipper.id}`, { status: "Suspendu", reason: "Fraude aux vues" }), "compte suspendu");
  const s = ok(await clipper("GET", "/api/state"), "état").data;
  assert.equal(s.user, null);
  assert.ok(s.public && !("me" in s), "état public seulement");
  fails(await clipper("POST", "/api/withdrawals", { amount: 2_000 }), 401, "Veuillez vous connecter");
  fails(await clipper("PATCH", "/api/me", { name: "Autre nom" }), 401, "Veuillez vous connecter");
  fails(await clipper("POST", "/api/auth/login", { email: clipper.email, password: PASSWORD }), 403, "Votre compte est suspendu");
});
