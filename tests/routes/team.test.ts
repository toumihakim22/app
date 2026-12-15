// Écran « Équipe » (lib/server/team.ts, services/team.ts) : invitation par email (compte sans mot de passe, code valable
// 3 jours, mot de passe choisi avec /api/auth/reset puis double authentification), renvoi de l'invitation, droits relus
// à chaque requête, personne ne change ses propres droits ni son statut, un membre limité ne gère pas l'équipe ;
// suspension (motif, sessions fermées, connexion refusée) et réactivation ; journal d'audit. État d'un membre limité :
// seulement ses domaines, comptes réduits à leur profil hors Utilisateurs et Paiements ; notifications de l'équipe par
// domaine ; preuve d'un recours ; email d'invitation (lien, code, langue, double authentification annoncée ou non, boîte
// unique du staging, signalées à l'écran Équipe).
import assert from "node:assert/strict";
import { test } from "node:test";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "../../lib/server/db";
import { rateLimitKey } from "../../lib/server/rate-limit";
import { mailboxKey } from "../../lib/server/rules";
import { TEAM_FORBIDDEN } from "../../lib/server/team";
import { ALREADY_JOINED, MEMBER_NOT_FOUND, NOT_YOURSELF, TEAM_EMAIL_TAKEN } from "../../lib/server/services/team";
import { totpCode, totpStep } from "../../lib/server/totp";
import { admin, fails, liveCampaign, ok, PASSWORD, signup, state, submitClip, verifiedClipper } from "./actors";
import { client, setEnv, withTestDb, type Client } from "./harness";

withTestDb("cb-routes-team-");

let n = 0;
const ip = () => `198.18.7.${++n}`;
const JOINED = "Invite2026pass";
type Member = { id: string; name: string; email: string; status: string; rights: string[] | null; invited: boolean; twoFactor: boolean; you: boolean };
type Audit = { action: string; actor: { id: string } | null; reason: string | null; details: Record<string, unknown> };

const members = async (c: Client) => ok(await c("GET", "/api/admin/team"), "équipe").data.items as Member[];
const auditOf = async (c: Client, target: string) =>
  (ok(await c("GET", `/api/admin/audit?target=${encodeURIComponent(target)}`), "journal").data.items as Audit[]).map((x) => [x.action, x.actor?.id ?? null, x.reason, x.details]);
/** Les limites de codes de cette boîte mail remises à zéro (un code par minute et par boîte). */
const freeMailbox = async (email: string) => {
  const db = await getDb();
  for (const name of ["codeResend", "emailCode"]) await db.delete(schema.rateLimits).where(eq(schema.rateLimits.key, rateLimitKey(name, mailboxKey(email))));
};

/** Invitation acceptée : mot de passe choisi avec le code, puis double authentification activée. → client connecté. */
async function join(email: string, code: string) {
  const c = client({ ip: ip() });
  const r = ok(await c("POST", "/api/auth/reset", { email, code, password: JOINED }), "mot de passe choisi").data;
  assert.equal(r.twoFactor, "setup", "double authentification à activer");
  ok(await c("POST", "/api/auth/2fa", { code: totpCode(r.secret, totpStep(Date.now())), secret: r.secret }), "double authentification activée");
  return c;
}

test("invitation : compte sans mot de passe, code valable 3 jours, mot de passe choisi puis double authentification ; journal d'audit", async () => {
  const owner = await admin(), clipper = await signup("clipper");
  const email = `samia-${Date.now()}@test.dz`;
  fails(await owner("POST", "/api/admin/team", { name: "Samia", email, rights: [] }), 400, "Choisissez au moins un domaine, ou l'accès complet");
  fails(await owner("POST", "/api/admin/team", { name: "Samia", email, rights: ["clips", "tout"] }), 400, "Domaine de l'équipe inconnu");
  fails(await owner("POST", "/api/admin/team", { name: "Samia", email }), 400);
  fails(await owner("POST", "/api/admin/team", { name: "Samia", email: clipper.email, rights: null }), 400, TEAM_EMAIL_TAKEN);

  const r = ok(await owner("POST", "/api/admin/team", { name: " Samia ", email: email.toUpperCase(), rights: ["academie", "clips", "clips"], locale: "fr" }), "invitation").data;
  assert.equal(r.emailSent, true);
  assert.match(r.devCode, /^\d{6}$/, "code renvoyé en développement sans service d'email");
  fails(await owner("POST", "/api/admin/team", { name: "Samia", email, rights: null }), 400, TEAM_EMAIL_TAKEN);
  const [code] = await (await getDb()).select().from(schema.emailCodes).where(and(eq(schema.emailCodes.email, email), eq(schema.emailCodes.purpose, "reset")));
  assert.ok(code.expiresAt.getTime() > Date.now() + 71 * 3_600_000 && code.expiresAt.getTime() <= Date.now() + 72 * 3_600_000, "valable 3 jours");

  const listed = (await members(owner)).find((m) => m.id === r.id)!;
  assert.deepEqual({ ...listed, joined: undefined }, { id: r.id, name: "Samia", email, status: "Actif", rights: ["clips", "academie"], invited: true, twoFactor: false, joined: undefined, you: false });
  assert.equal((await members(owner)).find((m) => m.id === owner.id)?.you, true);
  // Pas de mot de passe tant que l'invitation n'est pas acceptée : aucune connexion possible.
  fails(await client({ ip: ip() })("POST", "/api/auth/login", { email, password: "" }), 400);
  fails(await client({ ip: ip() })("POST", "/api/auth/login", { email, password: PASSWORD }), 400, "Email ou mot de passe incorrect");

  const samia = await join(email, r.devCode);
  const me = (await state(samia)).me;
  assert.deepEqual([me.id, me.role, me.teamRights], [r.id, "admin", ["clips", "academie"]]);
  const after = (await members(owner)).find((m) => m.id === r.id)!;
  assert.deepEqual([after.invited, after.twoFactor], [false, true]);
  fails(await owner("POST", `/api/admin/team/${r.id}/invitation`, {}), 400, ALREADY_JOINED);
  // Un membre limité ne voit ni ne gère l'équipe.
  fails(await samia("GET", "/api/admin/team"), 403, TEAM_FORBIDDEN);
  fails(await samia("POST", "/api/admin/team", { name: "Autre", email: `autre-${Date.now()}@test.dz`, rights: null }), 403, TEAM_FORBIDDEN);
  fails(await samia("PATCH", `/api/admin/team/${owner.id}`, { rights: ["clips"] }), 403, TEAM_FORBIDDEN);
  assert.deepEqual(await auditOf(owner, r.id), [["equipe.invitation", owner.id, null, { rights: ["clips", "academie"] }]]);
});

test("renvoi de l'invitation : nouveau code, l'ancien ne sert plus ; email pas parti : le membre est ajouté, invitation à renvoyer", async () => {
  const owner = await admin(), email = `karim-${Date.now()}@test.dz`;
  const first = ok(await owner("POST", "/api/admin/team", { name: "Karim", email, rights: null }), "invitation").data;
  await freeMailbox(email);
  const again = ok(await owner("POST", `/api/admin/team/${first.id}/invitation`, { locale: "en" }), "invitation renvoyée").data;
  assert.equal(again.emailSent, true);
  assert.notEqual(again.devCode, first.devCode);
  fails(await client({ ip: ip() })("POST", "/api/auth/reset", { email, code: first.devCode, password: JOINED }), 400, "Code incorrect");
  const karim = await join(email, again.devCode);
  assert.equal((await state(karim)).me.teamRights, null, "accès complet");
  ok(await karim("GET", "/api/admin/team"), "l'équipe, pour l'accès complet");

  // Un code vient de partir vers cette boîte (mot de passe oublié) : le membre est ajouté, l'email n'est pas parti.
  const late = `lina-${Date.now()}@test.dz`;
  ok(await client({ ip: ip() })("POST", "/api/auth/forgot", { email: late }), "code demandé pour cette adresse");
  const r = ok(await owner("POST", "/api/admin/team", { name: "Lina", email: late, rights: ["messages"] }), "invitation").data;
  assert.deepEqual([r.emailSent, r.devCode], [false, undefined]);
  assert.equal((await members(owner)).find((m) => m.id === r.id)?.invited, true);
  await freeMailbox(late);
  const resent = ok(await owner("POST", `/api/admin/team/${r.id}/invitation`, {}), "invitation renvoyée").data;
  assert.equal(resent.emailSent, true);
  await join(late, resent.devCode);
  fails(await owner("POST", "/api/admin/team/inconnu/invitation", {}), 404, MEMBER_NOT_FOUND);
});

test("droits relus à chaque requête ; personne ne change les siens ; un membre qui a perdu l'accès complet ne gère plus l'équipe", async () => {
  const owner = await admin(), member = await admin({ rights: ["clips"] }), clipper = await signup("clipper");
  fails(await member("GET", "/api/admin/transactions"), 403, TEAM_FORBIDDEN);
  ok(await owner("PATCH", `/api/admin/team/${member.id}`, { rights: ["argent", "clips"] }), "droits élargis");
  ok(await member("GET", "/api/admin/transactions"), "opérations, avec la même session");
  fails(await member("GET", "/api/admin/team"), 403, TEAM_FORBIDDEN);
  ok(await owner("PATCH", `/api/admin/team/${member.id}`, { rights: null }), "accès complet");
  ok(await member("GET", "/api/admin/team"), "l'équipe");

  fails(await member("PATCH", `/api/admin/team/${member.id}`, { rights: ["clips"] }), 400, NOT_YOURSELF);
  fails(await owner("PATCH", `/api/admin/team/${owner.id}`, { status: "Suspendu", reason: "Essai" }), 400, NOT_YOURSELF);
  fails(await owner("PATCH", `/api/admin/team/${clipper.id}`, { rights: ["clips"] }), 404, MEMBER_NOT_FOUND);
  fails(await owner("PATCH", "/api/admin/team/inconnu", { rights: null }), 404, MEMBER_NOT_FOUND);
  fails(await owner("PATCH", `/api/admin/team/${member.id}`, {}), 400, "Indiquez les droits ou le statut du membre");
  fails(await owner("PATCH", `/api/admin/team/${member.id}`, { rights: null, status: "Actif" }), 400, "Indiquez les droits ou le statut du membre");

  // Deux accès complets : celui qui perd le sien ne peut plus retirer celui de l'autre.
  ok(await owner("PATCH", `/api/admin/team/${member.id}`, { rights: ["academie"] }), "droits réduits");
  fails(await member("PATCH", `/api/admin/team/${owner.id}`, { rights: ["academie"] }), 403, TEAM_FORBIDDEN);
  assert.equal((await state(owner)).me.teamRights, null);
  assert.deepEqual(await auditOf(owner, member.id), [
    ["equipe.droits", owner.id, null, { before: "complet", after: ["academie"] }],
    ["equipe.droits", owner.id, null, { before: ["clips", "argent"], after: "complet" }],
    ["equipe.droits", owner.id, null, { before: ["clips"], after: ["clips", "argent"] }],
  ]);
});

test("suspension d'un membre : motif obligatoire, sessions fermées, connexion refusée ; réactivation", async () => {
  const owner = await admin(), member = await admin({ rights: ["comptes"] });
  fails(await owner("PATCH", `/api/admin/team/${member.id}`, { status: "Suspendu" }), 400, "Indiquez le motif de la suspension (3 caractères minimum)");
  ok(await owner("PATCH", `/api/admin/team/${member.id}`, { status: "Suspendu", reason: "Départ de l'équipe" }), "membre suspendu");
  const s = ok(await member("GET", "/api/state"), "état").data;
  assert.ok(s.user === null && !("me" in s), "plus aucune donnée de l'équipe");
  fails(await member("GET", "/api/admin/users"), 401, "Veuillez vous connecter");
  fails(await client({ ip: ip() })("POST", "/api/auth/login", { email: member.email, password: PASSWORD }), 403, "Votre compte est suspendu");
  // L'écran Utilisateurs ne suspend toujours pas un compte de l'équipe.
  fails(await owner("PATCH", `/api/admin/users/${owner.id}`, { status: "Suspendu", reason: "Essai" }), 400, "Un administrateur ne peut pas être suspendu");

  ok(await owner("PATCH", `/api/admin/team/${member.id}`, { status: "Actif" }), "membre réactivé");
  const back = client({ ip: ip() });
  ok(await back("POST", "/api/auth/login", { email: member.email, password: PASSWORD }), "connexion");
  ok(await back("POST", "/api/auth/2fa", { code: totpCode(member.totpSecret, totpStep(Date.now()) + 1) }), "code de l'application");
  ok(await back("GET", "/api/admin/users"), "de nouveau dans l'équipe");
  assert.deepEqual(await auditOf(owner, member.id), [
    ["equipe.reactive", owner.id, null, { before: "Suspendu" }],
    ["equipe.suspendu", owner.id, "Départ de l'équipe", { before: "Actif" }],
  ]);
});

// PNG 4×4 rouge.
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAEAQMAAACTPww9AAAAA1BMVEX/AAAZ4gk3AAAAC0lEQVQI12NgQAcAABQAAWo9jqcAAAAASUVORK5CYII=";
type U = { id: string; email?: string; payoutAccount?: unknown; name: string };
type Note = { text: string };

test("membre limité : état réduit à ses domaines, comptes réduits à leur profil, notifications de son domaine seulement", async () => {
  const owner = await admin(), mod = await admin({ rights: ["clips"] }), cash = await admin({ rights: ["argent"] }), acad = await admin({ rights: ["academie"] });
  const agency = await signup("agence"), live = await liveCampaign(agency, owner);
  const clipper = await verifiedClipper(["TikTok"]);
  ok(await clipper("PATCH", "/api/me", { payoutMethod: "BaridiMob", payoutAccount: "00799999001234567890" }), "compte de retrait");
  const [clip] = await submitClip(clipper, live, ["TikTok"]);
  ok(await owner("POST", `/api/clips/${clip}/review`, { approve: false, reason: "Vidéo hors sujet" }), "clip refusé");
  ok(await clipper("POST", `/api/clips/${clip}/appeal`, { message: "Ma vidéo respecte toutes les règles de la campagne.", proof: PNG }), "recours");
  ok(await agency("POST", "/api/credit", { amount: 50_000, method: "virement bancaire" }), "recharge annoncée");

  const sm = await state(mod), sc = await state(cash), sa = await state(acad), so = await state(owner);
  // Modération des clips : recours, compteurs et relevé des vues ; ni argent, ni comptes, ni vue d'ensemble.
  assert.deepEqual(sm.me.teamRights, ["clips"]);
  assert.equal(sm.appeals.length, 1);
  assert.ok(sm.clipCounts && sm.tracking && sm.campaigns.some((c: { id: string }) => c.id === live) && sm.leaderboard);
  assert.deepEqual([sm.transactions, sm.threads, sm.activity], [[], [], []]);
  for (const k of ["accounting", "serverErrors", "userCounts", "lessons", "payments"]) assert.ok(!(k in sm), `modération sans ${k}`);
  const seen = (s: { users: U[] }, id: string) => s.users.find((u) => u.id === id)!;
  assert.equal(seen(sm, clipper.id).name, clipper.displayName);
  assert.ok(!("email" in seen(sm, clipper.id)) && !("payoutAccount" in seen(sm, clipper.id)), "clipper : profil seulement");
  assert.ok(!("email" in seen(sm, agency.id)) && !("credit" in seen(sm, agency.id)), "agence : profil seulement");
  // Paiements et finances : la recharge en cours, les comptes complets ; ni recours ni compteurs des clips.
  assert.equal(sc.transactions.length, 1);
  assert.equal(seen(sc, agency.id).email, agency.email);
  assert.ok("payments" in sc && !("clipCounts" in sc) && !("tracking" in sc));
  assert.deepEqual(sc.appeals, []);
  // Académie : ses leçons, rien d'autre que les campagnes et le classement.
  assert.ok(Array.isArray(sa.lessons));
  assert.deepEqual([sa.appeals, sa.transactions, sa.publications], [[], [], []]);
  // Accès complet : tout, comme avant l'écran « Équipe ».
  for (const k of ["accounting", "serverErrors", "userCounts", "lessons", "payments", "clipCounts", "tracking"]) assert.ok(k in so, `accès complet avec ${k}`);
  assert.equal(so.me.teamRights, null);
  assert.equal(seen(so, agency.id).email, agency.email);

  // Clips page par page : auteurs réduits pour la modération, complets pour Paiements et finances.
  const authorFor = async (c: Client) => ok(await c("GET", `/api/admin/clips?ids=${clip}`), "clip").data.users[0] as U;
  assert.ok(!("email" in (await authorFor(mod))));
  assert.equal((await authorFor(cash)).email, clipper.email);
  fails(await acad("GET", `/api/admin/clips?ids=${clip}`), 403, TEAM_FORBIDDEN);

  // Notifications : la recharge à Paiements et à l'accès complet, le recours à la modération et à l'accès complet.
  const texts = async (c: Client) => (await state(c)).notifications.map((x: Note) => x.text).join("\n");
  assert.match(await texts(cash), /annonce une recharge/);
  assert.doesNotMatch(await texts(cash), /conteste le refus/);
  assert.match(await texts(mod), /conteste le refus/);
  assert.doesNotMatch(await texts(mod), /annonce une recharge/);
  assert.doesNotMatch(await texts(acad), /annonce une recharge|conteste le refus/);
  assert.match(await texts(owner), /annonce une recharge/);
  assert.match(await texts(owner), /conteste le refus/);

  // Preuve du recours : modération (et Utilisateurs), pas Paiements et finances.
  const proof = sm.appeals[0].proof as string;
  assert.equal((await mod("GET", proof)).status, 200);
  fails(await cash("GET", proof), 404, "Image introuvable");
});

test("email d'invitation : lien de la page « Rejoindre l'équipe », code, langue de l'interface ; double authentification annoncée hors staging", async () => {
  type Sent = { to: string; subject: string; text: string };
  const sent: Sent[] = [], realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith("https://api.resend.com/")) return realFetch(input, init);
    sent.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  setEnv({ RESEND_API_KEY: "re_test_123456789", EMAIL_FROM: "LOOP <no-reply@exemple.dz>", APP_URL: "https://loop.exemple.dz" });
  try {
    const owner = await admin(), email = `nadia-${Date.now()}@test.dz`;
    const r = ok(await owner("POST", "/api/admin/team", { name: "Nadia", email, rights: ["campagnes"], locale: "fr" }), "invitation").data;
    assert.deepEqual([r.emailSent, r.devCode], [true, undefined], "aucun code renvoyé avec un service d'email");
    const [mail] = sent.splice(0);
    assert.equal(mail.to, email);
    assert.equal(mail.subject, "Invitation dans l'équipe LOOP");
    assert.match(mail.text, /^Bonjour Nadia,\n\nÉquipe vous invite dans l'équipe LOOP\./);
    assert.ok(mail.text.includes("ouvrez https://loop.exemple.dz/espace#/invitation puis saisissez votre adresse email"));
    assert.match(mail.text, /Votre code : \d{6}\n\nIl expire dans 3 jours\./);
    assert.match(mail.text, /vous activerez la double authentification/);
    const flags = async () => { const d = ok(await owner("GET", "/api/admin/team"), "équipe").data; return [d.twoFactorRequired, d.emailRedirected]; };
    assert.deepEqual(await flags(), [true, false], "double authentification exigée, emails envoyés à leurs destinataires");

    // Staging : double authentification facultative (rien à annoncer), emails envoyés à la boîte unique du staging ;
    // anglais, langue de l'interface.
    setEnv({ ADMIN_2FA_OPTIONAL: "1", EMAIL_REDIRECT_TO: "boite-staging@exemple.dz" });
    assert.deepEqual(await flags(), [false, true], "écran Équipe prévenu");
    await freeMailbox(email);
    ok(await owner("POST", `/api/admin/team/${r.id}/invitation`, { locale: "en" }), "invitation renvoyée");
    const [en] = sent.splice(0);
    assert.equal(en.to, "boite-staging@exemple.dz");
    assert.equal(en.subject, `[Staging, pour ${email}] Invitation to the LOOP team`);
    assert.match(en.text, /Your code: \d{6}\n\nIt expires in 3 days\./);
    assert.doesNotMatch(en.text, /two-factor/);
  } finally {
    globalThis.fetch = realFetch;
    setEnv({ RESEND_API_KEY: undefined, EMAIL_FROM: undefined, APP_URL: undefined, ADMIN_2FA_OPTIONAL: undefined, EMAIL_REDIRECT_TO: undefined });
  }
});
