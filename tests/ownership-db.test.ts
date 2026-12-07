// Contrôle de propriété de la vidéo des clips sur une base PGlite neuve dans un dossier temporaire :
// - migration 0013 : mise en ligne des campagnes déjà actives (date de création), clips déjà enregistrés en vérification
//   manuelle avec leur note, validés compris, sans rien effacer ni payer ;
// - services (services/clips.ts, services/ownership.ts, services/appeals.ts, services/leaderboard.ts, services/social.ts),
//   API des plateformes remplacées par des réponses types : vidéo d'un autre compte ou publiée avant la mise en ligne
//   refusée, vidéo vérifiée, API en panne ou sans contrôle possible (TikTok) en vérification manuelle ; validation et
//   paiements bloqués tant que l'équipe n'a pas confirmé, confirmation enregistrée ; hors développement, rien de simulé.
import assert from "node:assert/strict";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { and, desc, eq } from "drizzle-orm";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { getDb, schema } from "../lib/server/db";
import { ApiError } from "../lib/server/http";
import { PLATFORM_ENV } from "../lib/server/platforms";
import { OWNERSHIP_LEGACY_NOTE, OWNERSHIP_UNCONFIRMED } from "../lib/server/rules";
import { reviewAppeal } from "../lib/server/services/appeals";
import { confirmClipOwnership, recordViews, reviewClip, submitClip } from "../lib/server/services/clips";
import { leaderboardState } from "../lib/server/services/leaderboard";
import { addSocialAccount as addAccount, verifySocialAccount } from "../lib/server/services/social";
import { addCampaign, addPublication, addSocialAccount, addUser, setEnv, tempPglite } from "./fixtures";

after(tempPglite("clipboost-ownership-"));
const KEYS = Object.values(PLATFORM_ENV).flat();
for (const k of [...KEYS, "DATABASE_URL", "VERCEL_ENV"]) delete process.env[k];
setEnv({ NODE_ENV: "test" });
const realFetch = globalThis.fetch, realError = console.error;
after(() => { globalThis.fetch = realFetch; console.error = realError; });

const P = schema.publications, S = schema.socialAccounts;
const isApiError = (status: number, text: string) => (err: unknown) => err instanceof ApiError && err.status === status && err.message === text;
const DAY = 86_400_000;

test("migration 0013 : mise en ligne des campagnes déjà actives, clips déjà enregistrés en vérification manuelle, rien d'effacé", async () => {
  // Base au schéma d'avant (migrations 0000 à 0012), avec des campagnes et des clips déjà enregistrés.
  const old = join(dirname(process.env.PGLITE_DIR!), "drizzle-0012");
  cpSync("drizzle", old, { recursive: true });
  const journal = JSON.parse(readFileSync(join(old, "meta/_journal.json"), "utf8"));
  journal.entries = journal.entries.filter((e: { idx: number }) => e.idx <= 12);
  writeFileSync(join(old, "meta/_journal.json"), JSON.stringify(journal));
  const client = new PGlite(process.env.PGLITE_DIR);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: old });
  // Lignes écrites en SQL : le schéma actuel a des colonnes plus récentes que la migration 0012.
  await client.query(`insert into users (id, role, email, password_hash, name) values ('cl', 'clipper', 'cl@test.dz', '', 'Clipper'), ('ag', 'agence', 'ag@test.dz', '', 'Agence')`);
  const created = new Date(Date.now() - 30 * DAY);
  for (const [id, status] of [["active", "Active"], ["pause", "En pause"], ["finie", "Terminée"], ["attente", "En attente"], ["refusee", "Refusée"]]) {
    await client.query(`insert into campaigns (id, owner_id, title, brand, category, rate, budget, min_payout, max_payout, status, gradient, platforms, rules, created_at)
      values ($1, 'ag', $2, 'Marque', 'Humour', 100, 1000000, 0, 50000, $3, 'g', '["YouTube"]', '[]', $4)`, [id, `Campagne ${id}`, status, created]);
  }
  await client.query(`insert into social_accounts (id, user_id, platform, handle, code, status, verified_at) values ('yt', 'cl', 'YouTube', 'anciennechaine', 'CB-AAAA', 'verified', now())`);
  await client.query(`insert into publications (id, user_id, campaign_id, title, platform, url, video_key, views, status, paid, approved_at)
    values ('payé', 'cl', 'active', 'Payé', 'YouTube', 'https://youtu.be/dQw4w9WgXcQ', 'YouTube:dQw4w9WgXcQ', 7000, 'Validée', 700, now()),
           ('attente', 'cl', 'active', 'En attente', 'YouTube', 'https://youtu.be/aaaaaaaaaa1', 'YouTube:aaaaaaaaaa1', 100, 'En attente', 0, null)`);
  await client.query(`insert into transactions (id, ref, user_id, type, label, amount, status, publication_id) values ('g1', 'T-G1', 'cl', 'gain', 'Campagne', 700, 'Validé', 'payé')`);

  await migrate(db, { migrationsFolder: "drizzle" });
  const campaigns = await db.select({ id: schema.campaigns.id, startedAt: schema.campaigns.startedAt, createdAt: schema.campaigns.createdAt }).from(schema.campaigns).orderBy(schema.campaigns.id);
  // Déjà en ligne (active, en pause, terminée) : la date de création ; jamais en ligne (en attente, refusée) : aucune.
  assert.deepEqual(campaigns.map((c) => [c.id, c.startedAt?.getTime() ?? null]), [
    ["active", created.getTime()], ["attente", null], ["finie", created.getTime()], ["pause", created.getTime()], ["refusee", null],
  ]);
  const pubs = await db.select().from(P).orderBy(P.id);
  for (const p of pubs) assert.deepEqual([p.ownership, p.ownershipNote, p.ownershipCheckedAt], ["manual", OWNERSHIP_LEGACY_NOTE, null], p.id);
  // Rien n'est effacé ni modifié dans l'argent : le clip validé garde son statut, ses vues et son gain.
  assert.deepEqual(pubs.map((p) => [p.id, p.status, p.views, p.paid]), [["attente", "En attente", 100, 0], ["payé", "Validée", 7000, 700]]);
  assert.equal((await db.select().from(schema.transactions)).length, 1);
  const [yt] = await db.select().from(S);
  assert.deepEqual([yt.status, yt.externalId], ["verified", null]);
  // Un clip enregistré ensuite sans propriété indiquée : vérification manuelle (valeur par défaut), jamais vérifiée.
  await client.query(`insert into publications (id, user_id, campaign_id, title, platform, url) values ('neuf', 'cl', 'active', 'Neuf', 'YouTube', 'https://youtu.be/bbbbbbbbbb2')`);
  const [neuf] = await db.select().from(P).where(eq(P.id, "neuf"));
  assert.deepEqual([neuf.ownership, neuf.ownershipNote], ["manual", null]);
  await client.close();
});

// ---------- Services, API des plateformes remplacées par des réponses types ----------

const START = Date.parse("2026-03-10T08:00:00Z"), AFTER = "2026-03-12T17:30:00Z", BEFORE = "2026-03-09T23:15:00Z";
const CHANNEL = "UCyacine0000000000000001", PAGE = "100012345678901";

/** fetch simulé : chaque appel est noté (URL décodée), la réponse vient de `reply` ([statut, corps JSON]). */
function mockFetch(reply: (url: string) => [number, unknown]) {
  const calls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = decodeURIComponent(String(input));
    calls.push(url);
    const [status, body] = reply(url);
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return calls;
}

// Réponses types des API (formes documentées) : YouTube Data API v3, Graph API de Meta.
const youtubeVideo = (id: string, channelId: string, publishedAt?: string) => [200, { items: [{ id, snippet: { channelId, ...(publishedAt ? { publishedAt } : {}) } }] }] as [number, unknown];
function platformReply(url: string): [number, unknown] {
  if (url.includes("tiktok")) throw new Error(`API TikTok appelée : ${url}`);
  if (url.includes("youtube/v3/channels?part=snippet")) return [200, { items: [{ id: "UCnouvelle00000000000001", snippet: { description: "Ma chaîne · CB-NEW1" } }] }];
  if (url.includes("youtube/v3/videos?part=snippet")) {
    const id = /[?&]id=([^&]+)/.exec(url)![1];
    if (id === "otherChan01") return youtubeVideo(id, "UCautre00000000000000001", AFTER);
    if (id === "oldVideo001") return youtubeVideo(id, CHANNEL, BEFORE);
    if (id === "noDate00001") return youtubeVideo(id, CHANNEL);
    if (id === "apiDown0001") return [500, { error: { code: 500, message: "backendError" } }];
    return youtubeVideo(id, CHANNEL, AFTER);
  }
  if (url.includes("business_discovery")) return [200, { business_discovery: { media: { data: [{ permalink: "https://www.instagram.com/reel/C5xYz_12AbC/", timestamp: "2026-03-12T17:30:00+0000" }] } } }];
  if (url.includes("/v21.0/dzsketchs?fields=id&")) return [200, { id: PAGE }];
  if (url.includes("/v21.0/1234567890123?fields=from,created_time&")) return [200, { id: "1234567890123", from: { id: PAGE, name: "DZ Sketchs" }, created_time: "2026-03-12T17:30:00+0000" }];
  if (url.includes("/v21.0/2234567890123?fields=from,created_time&")) return [200, { id: "2234567890123", from: { id: "100099999999999", name: "Autre page" }, created_time: "2026-03-12T17:30:00+0000" }];
  return [500, { error: { message: `inattendu : ${url}` } }];
}

test("services : vidéo d'un autre compte ou publiée avant la mise en ligne refusée, vérifiée par l'API, sinon vérification manuelle ; validation et paiements bloqués sans confirmation", async () => {
  const db = await getDb();
  const clipper = await addUser(db, "clipper", { name: "Yacine Benali" }), other = await addUser(db, "clipper", { name: "Lina Mansouri" });
  const admin = await addUser(db, "admin", { name: "Samia Admin" });
  const campaign = await addCampaign(db, { title: "Derby", createdAt: new Date(START - 5 * DAY), startedAt: new Date(START) });
  await db.insert(schema.campaignMembers).values({ campaignId: campaign.id, userId: clipper.id, joined: true });
  const verifiedAt = new Date(START - 60 * DAY);
  await addSocialAccount(db, clipper.id, "YouTube", "yacineclips", { status: "verified", verifiedAt, externalId: CHANNEL });
  // Compte Facebook vérifié avant le contrôle : identifiant de sa page inconnu, lu une fois par l'API puis gardé.
  const facebook = await addSocialAccount(db, clipper.id, "Facebook", "dzsketchs", { status: "verified", verifiedAt });
  await addSocialAccount(db, clipper.id, "Instagram", "amira.style", { status: "verified", verifiedAt });
  await addSocialAccount(db, clipper.id, "TikTok", "yacine.clips", { status: "verified", verifiedAt });
  KEYS.forEach((k) => { process.env[k] = `test-${k.toLowerCase()}`; });
  const calls = mockFetch(platformReply);
  const logged: string[] = [];
  console.error = (...args: unknown[]) => { logged.push(args.join(" ")); };

  const send = (title: string, ...links: [string, string][]) => submitClip(clipper, { campaignId: campaign.id, title, links: links.map(([platform, url]) => ({ platform, url })) });
  const row = async (id: string) => (await db.select().from(P).where(eq(P.id, id)))[0];
  const count = async () => (await db.select().from(P)).length;
  const refused = (message: string) => isApiError(400, message);

  // Vérifiée : vidéo de la chaîne du compte vérifié, publiée après la mise en ligne ; la trace du contrôle est gardée.
  const verified = (await send("Derby en 30 s", ["YouTube", "https://www.youtube.com/shorts/ownVideo001"])).id;
  let p = await row(verified);
  assert.deepEqual([p.ownership, p.ownershipNote], ["verified", "Vérifiée par l'API YouTube : vidéo du compte @yacineclips, publiée le 12/03/2026 18:30 (heure d'Alger)"]);
  assert.ok(p.ownershipCheckedAt && Math.abs(p.ownershipCheckedAt.getTime() - Date.now()) < 60_000);

  // Refusées, rien d'enregistré : vidéo d'une autre chaîne, vidéo publiée avant la mise en ligne de la campagne.
  const before = await count();
  await assert.rejects(send("Pas à moi", ["YouTube", "https://youtu.be/otherChan01"]), refused("Cette vidéo n'a pas été publiée par votre compte YouTube vérifié (@yacineclips)"));
  await assert.rejects(send("Trop tôt", ["YouTube", "https://youtu.be/oldVideo001"]), refused(
    "Cette vidéo a été publiée le 10/03/2026 00:15, avant la mise en ligne de la campagne le 10/03/2026 09:00 (heure d'Alger) : seules les vidéos publiées après sont acceptées"));
  // Un seul lien refusé refuse tout l'envoi : la vidéo Instagram, vérifiée, n'est pas enregistrée non plus.
  await assert.rejects(send("Mélange", ["Instagram", "https://www.instagram.com/reel/C5xYz_12AbC/"], ["YouTube", "https://youtu.be/otherChan01"]), refused("Cette vidéo n'a pas été publiée par votre compte YouTube vérifié (@yacineclips)"));
  assert.equal(await count(), before);

  // Facebook : page du compte lue une fois par l'API et gardée, puis comparée à l'auteur de chaque vidéo.
  const fb = (await send("Sketch", ["Facebook", "https://www.facebook.com/watch?v=1234567890123"])).id;
  assert.deepEqual([(await row(fb)).ownership, (await db.select().from(S).where(eq(S.id, facebook.id)))[0].externalId], ["verified", PAGE]);
  await assert.rejects(send("Sketch volé", ["Facebook", "https://www.facebook.com/watch?v=2234567890123"]), refused("Cette vidéo n'a pas été publiée par votre compte Facebook vérifié (@dzsketchs)"));
  assert.equal(calls.filter((u) => u.includes("dzsketchs?fields=id&")).length, 1);
  // Instagram : publication trouvée parmi les dernières du compte vérifié.
  const ig = (await send("Reel", ["Instagram", "https://www.instagram.com/reel/C5xYz_12AbC/"])).id;
  assert.equal((await row(ig)).ownership, "verified");

  // Vérification manuelle, jamais une réussite : API en panne (notée dans les journaux), date inconnue, TikTok hors
  // développement (aucune API TikTok branchée depuis le retrait de l'API Research : rien n'est appelé).
  const down = (await send("Panne", ["YouTube", "https://youtu.be/apiDown0001"])).id;
  assert.deepEqual([(await row(down)).ownership, (await row(down)).ownershipNote], ["manual", "API YouTube indisponible à l'envoi : propriété à vérifier par l'équipe"]);
  assert.ok(logged.some((l) => l.includes("YouTube : 500")));
  const noDate = (await send("Sans date", ["YouTube", "https://youtu.be/noDate00001"])).id;
  assert.deepEqual([(await row(noDate)).ownership, (await row(noDate)).ownershipNote], ["manual", "Date de publication non communiquée par l'API YouTube : propriété à vérifier par l'équipe"]);
  setEnv({ NODE_ENV: "production" });
  let tiktok: string;
  try {
    tiktok = (await send("TikTok", ["TikTok", "https://www.tiktok.com/@yacine.clips/video/7351234567890123456"])).id;
  } finally {
    setEnv({ NODE_ENV: "test" });
  }
  assert.deepEqual([(await row(tiktok)).ownership, (await row(tiktok)).ownershipNote], ["manual", "Aucune API TikTok autorisée pour ce contrôle : propriété à vérifier par l'équipe"]);
  assert.equal(calls.filter((u) => u.includes("tiktok")).length, 0);

  // Validation : sans confirmation de l'équipe, refusée pour une propriété non vérifiée ; acceptée pour une vidéo vérifiée.
  await reviewClip(admin, verified, { approve: true });
  assert.deepEqual([(await row(verified)).status, (await row(verified)).ownership], ["Validée", "verified"]);
  await assert.rejects(reviewClip(admin, down, { approve: true }), refused(OWNERSHIP_UNCONFIRMED));
  await assert.rejects(reviewClip(admin, down, { approve: true, confirmOwnership: false }), refused(OWNERSHIP_UNCONFIRMED));
  assert.deepEqual([(await row(down)).status, (await row(down)).ownership], ["En attente", "manual"]);
  // Confirmée par l'équipe : validée, confirmation enregistrée (raison gardée, date, journal).
  await reviewClip(admin, down, { approve: true, confirmOwnership: true });
  p = await row(down);
  assert.deepEqual([p.status, p.ownership, p.ownershipNote], ["Validée", "confirmed", "Confirmée par Samia Admin après vérification manuelle (API YouTube indisponible à l'envoi : propriété à vérifier par l'équipe)"]);
  assert.equal(p.ownershipCheckedAt!.getTime(), p.approvedAt!.getTime());
  const journal = await db.select().from(schema.activity).orderBy(desc(schema.activity.createdAt));
  assert.ok(journal.some((a) => a.icon === "🛡️" && a.text === "Propriété de la vidéo « Panne » confirmée par Samia Admin (vérification manuelle)."));

  // Recours accepté : même règle que la validation, le recours reste en attente sans confirmation.
  await reviewClip(admin, tiktok, { approve: false, reason: "Vidéo d'un autre compte ?" });
  await db.insert(schema.appeals).values({ id: "ap1", publicationId: tiktok, userId: clipper.id, message: "C'est bien mon compte TikTok, voici la capture.", proof: "/api/media/x" });
  await assert.rejects(reviewAppeal(admin, "ap1", { approve: true, reason: "Compte vérifié" }), refused(OWNERSHIP_UNCONFIRMED));
  assert.equal((await db.select().from(schema.appeals).where(eq(schema.appeals.id, "ap1")))[0].status, "En attente");
  await reviewAppeal(admin, "ap1", { approve: true, reason: "Compte vérifié", confirmOwnership: true });
  assert.deepEqual([(await row(tiktok)).status, (await row(tiktok)).ownership], ["Validée", "confirmed"]);

  // Clip validé avant le contrôle (migration 0013), premier relevé à 5 000 vues : ses nouvelles vues sont enregistrées, sans
  // gain ni classement…
  const legacy = await addPublication(db, other.id, campaign.id, { title: "Ancien clip", platform: "YouTube", url: "https://youtu.be/legacy00001", videoKey: "YouTube:legacy00001",
    status: "Validée", approvedAt: new Date(), views: 5_000, firstViews: 5_000, paid: 500, ownership: "manual", ownershipNote: OWNERSHIP_LEGACY_NOTE });
  const gains = async (id: string) => (await db.select().from(schema.transactions).where(and(eq(schema.transactions.publicationId, id), eq(schema.transactions.type, "gain")))).length;
  await recordViews(legacy.id, 20_000);
  assert.deepEqual([(await row(legacy.id)).views, (await row(legacy.id)).paid, await gains(legacy.id)], [20_000, 500, 0]);
  // Clip vérifié : premier relevé (0 vue), puis 1 000 vues payées et classées.
  await recordViews(verified, 0);
  await recordViews(verified, 1_000);
  assert.deepEqual([(await row(verified)).paid, await gains(verified)], [100, 1]);
  const top = async () => (await leaderboardState(admin, [5000, 3000])).top.map((r) => [r.name, r.views]);
  assert.deepEqual(await top(), [["Yacine Benali", 1_000]]);
  // … jusqu'à la confirmation par l'équipe : classé, et ses vues supplémentaires de nouveau payées.
  await assert.rejects(confirmClipOwnership(admin, verified), refused("La propriété de cette vidéo est déjà vérifiée"));
  await assert.rejects(confirmClipOwnership(admin, "inconnu"), isApiError(404, "Clip introuvable"));
  await confirmClipOwnership(admin, legacy.id);
  p = await row(legacy.id);
  assert.deepEqual([p.ownership, p.ownershipNote], ["confirmed", `Confirmée par Samia Admin après vérification manuelle (${OWNERSHIP_LEGACY_NOTE})`]);
  assert.ok((await db.select().from(schema.activity)).some((a) => a.text === "Propriété de la vidéo « Ancien clip » confirmée par Samia Admin (vérification manuelle)."));
  // Les 5 000 vues du premier relevé ne comptent pas au classement (migration 0014).
  assert.deepEqual(await top(), [["Lina Mansouri", 15_000], ["Yacine Benali", 1_000]]);
  await recordViews(legacy.id, 30_000);
  assert.deepEqual([(await row(legacy.id)).paid, await gains(legacy.id)], [3_000, 1]);

  // Vérification d'un compte : l'identifiant stable de la chaîne est gardé ; un compte en attente qui change d'identifiant le perd.
  const pending = await addSocialAccount(db, other.id, "YouTube", "nouvellechaine", { code: "CB-NEW1" });
  await verifySocialAccount(other, pending.id);
  assert.deepEqual((await db.select().from(S).where(eq(S.id, pending.id))).map((a) => [a.status, a.externalId]), [["verified", "UCnouvelle00000000000001"]]);
  const waiting = await addSocialAccount(db, other.id, "Facebook", "anciennepage", { externalId: "100000000000001" });
  await addAccount(other, { platform: "Facebook", handle: "nouvellepage" });
  assert.deepEqual((await db.select().from(S).where(eq(S.id, waiting.id))).map((a) => [a.handle, a.externalId]), [["nouvellepage", null]]);

  // Hors développement, sans clés : vérification manuelle (jamais simulée), et une propriété simulée n'est plus payable.
  KEYS.forEach((k) => { delete process.env[k]; });
  setEnv({ NODE_ENV: "production" });
  try {
    const prod = (await send("Production", ["YouTube", "https://youtu.be/prodVideo01"])).id;
    assert.deepEqual([(await row(prod)).ownership, (await row(prod)).ownershipNote], ["manual", "Clés d'API YouTube absentes : propriété à vérifier par l'équipe"]);
    const simulated = await addPublication(db, clipper.id, campaign.id, { platform: "YouTube", url: "https://youtu.be/simulated01", videoKey: "YouTube:simulated01", ownership: "simulated" });
    await assert.rejects(reviewClip(admin, simulated.id, { approve: true }), refused(OWNERSHIP_UNCONFIRMED));
  } finally {
    setEnv({ NODE_ENV: "test" });
  }
});
