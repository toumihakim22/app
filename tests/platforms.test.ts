// Lecture de la bio et des statistiques d'un clip par les API des plateformes (lib/server/platforms.ts), sans réseau : fetch est remplacé par des
// réponses types de chaque API (forme des corps JSON et codes d'erreur documentés par TikTok, Meta et Google).
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { apiDate, fetchAccountId, fetchClipStats, fetchProfileBio, fetchVideoInfo, PLATFORM_ENV, PlatformError, platformConfigured, PlatformNotConfigured, platformsWithoutKeys, videoIdOf } from "../lib/server/platforms";
import { simulationAllowed } from "../lib/server/simulation";
import { videoKeyOf } from "../lib/server/rules";
import { setEnv } from "./fixtures";

const realFetch = globalThis.fetch;
const KEYS = Object.values(PLATFORM_ENV).flat();
const setKeys = () => KEYS.forEach((k) => { process.env[k] = `test-${k.toLowerCase()}`; });
// Mode simulé permis dans les tests (NODE_ENV « test ») ; un test qui change NODE_ENV ou VERCEL_ENV est rétabli ensuite.
const TEST_ENV = { NODE_ENV: "test", VERCEL_ENV: undefined };
setEnv(TEST_ENV);
afterEach(() => { globalThis.fetch = realFetch; KEYS.forEach((k) => { delete process.env[k]; }); setEnv(TEST_ENV); });

/** fetch simulé : chaque appel est noté, la réponse vient de `reply(url, init)` ([statut, corps JSON]). */
function mockFetch(reply: (url: string, init?: RequestInit) => [number, unknown]) {
  const calls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    const [status, body] = reply(url, init);
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return calls;
}

test("sans identifiants, la plateforme est simulée : aucun appel", async () => {
  const calls = mockFetch(() => [500, {}]);
  for (const p of ["TikTok", "Instagram", "YouTube", "Facebook"]) {
    assert.equal(platformConfigured(p), false);
    assert.deepEqual(await fetchProfileBio(p, "compte"), { status: "simulated" });
  }
  // Une partie seulement des identifiants (Instagram sans INSTAGRAM_BUSINESS_ID) : toujours simulé.
  process.env.INSTAGRAM_ACCESS_TOKEN = "jeton";
  assert.deepEqual(await fetchProfileBio("Instagram", "compte"), { status: "simulated" });
  assert.equal(calls.length, 0);
});

test("hors développement et tests, plateforme sans clés : PlatformNotConfigured, aucun appel, aucune réussite simulée", async () => {
  const calls = mockFetch(() => [200, { items: [{ snippet: { description: "CB-AB12" } }] }]);
  const yt = "https://www.youtube.com/shorts/dQw4w9WgXcQ";
  // Production, NODE_ENV absent (crontab) ou inconnu, et déploiement Vercel de production quel que soit NODE_ENV.
  for (const env of [{ NODE_ENV: "production" }, { NODE_ENV: undefined }, { NODE_ENV: "staging" }, { NODE_ENV: "development", VERCEL_ENV: "production" }, { NODE_ENV: "test", VERCEL_ENV: "production" }]) {
    setEnv({ VERCEL_ENV: undefined, ...env });
    assert.equal(simulationAllowed(), false, JSON.stringify(env));
    for (const p of ["TikTok", "Instagram", "YouTube", "Facebook"]) {
      await assert.rejects(fetchProfileBio(p, "compte"), (err: unknown) => err instanceof PlatformNotConfigured && err instanceof PlatformError && err.platform === p && err.message.includes(PLATFORM_ENV[p][0]));
      await assert.rejects(fetchClipStats(p, yt), PlatformNotConfigured);
    }
  }
  // Une partie seulement des clés (Instagram sans INSTAGRAM_BUSINESS_ID) : toujours refusé.
  setEnv({ NODE_ENV: "production", VERCEL_ENV: undefined, INSTAGRAM_ACCESS_TOKEN: "jeton" });
  await assert.rejects(fetchProfileBio("Instagram", "compte"), PlatformNotConfigured);
  assert.deepEqual(platformsWithoutKeys(), ["TikTok", "Instagram", "YouTube", "Facebook"]);
  assert.equal(calls.length, 0);
  // Avec ses clés, la plateforme est interrogée normalement en production.
  setKeys();
  assert.deepEqual(platformsWithoutKeys(), []);
  assert.deepEqual(await fetchProfileBio("YouTube", "compte"), { status: "found", bio: "CB-AB12", externalId: null });
  assert.equal(calls.length, 1);
  // Développement et tests : simulation permise.
  for (const NODE_ENV of ["development", "test"]) {
    setEnv({ NODE_ENV, VERCEL_ENV: undefined });
    assert.equal(simulationAllowed(), true);
  }
  setEnv({ NODE_ENV: "development", VERCEL_ENV: "preview" });
  assert.equal(simulationAllowed(), true);
});

test("YouTube, Instagram, Facebook : bio lue, compte introuvable, erreur de l'API", async () => {
  setKeys();
  const calls = mockFetch((url) => {
    if (url.includes("googleapis.com")) return url.includes("forHandle=%40inconnu") ? [200, { items: [] }] : url.includes("quota") ? [403, { error: { code: 403, message: "quotaExceeded" } }] : [200, { items: [{ id: "UCyacine0000000000000001", snippet: { description: "Clips foot · CB-7F3K" } }] }];
    if (url.includes("business_discovery")) return decodeURIComponent(url).includes("username(perso)") ? [400, { error: { code: 110, error_subcode: 2207013, message: "Cannot find User" } }] : [200, { business_discovery: { biography: "Mode à Oran cb-7f3k" } }];
    if (url.includes("graph.facebook.com/v21.0/inconnue")) return [404, { error: { code: 803, message: "Some of the aliases you requested do not exist" } }];
    if (url.includes("graph.facebook.com/v21.0/panne")) return [500, { error: { code: 1, message: "An unknown error occurred" } }];
    return [200, { id: "100012345678901", about: "Sketchs", description: "Code : CB-7F3K" }];
  });
  // Lue, avec l'identifiant stable de la chaîne YouTube ou de la page Facebook (auteur des vidéos des clips).
  assert.deepEqual(await fetchProfileBio("YouTube", "yacineclips"), { status: "found", bio: "Clips foot · CB-7F3K", externalId: "UCyacine0000000000000001" });
  assert.match(calls[0], /youtube\/v3\/channels\?part=snippet&forHandle=%40yacineclips&key=test-youtube_api_key$/);
  assert.deepEqual(await fetchProfileBio("YouTube", "inconnu"), { status: "not_found" });
  await assert.rejects(fetchProfileBio("YouTube", "quota"), (e) => e instanceof PlatformError && /YouTube : 403 quotaExceeded/.test(e.message));
  assert.deepEqual(await fetchProfileBio("Instagram", "amira.style"), { status: "found", bio: "Mode à Oran cb-7f3k" });
  assert.match(decodeURIComponent(calls.at(-1)!), /v21\.0\/test-instagram_business_id\?fields=business_discovery\.username\(amira\.style\)\{biography\}&access_token=test-instagram_access_token$/);
  assert.deepEqual(await fetchProfileBio("Instagram", "perso"), { status: "not_found" });
  assert.deepEqual(await fetchProfileBio("Facebook", "dzsketchs"), { status: "found", bio: "Sketchs\nCode : CB-7F3K", externalId: "100012345678901" });
  assert.match(decodeURIComponent(calls.at(-1)!), /v21\.0\/dzsketchs\?fields=id,about,description&access_token=test-facebook_access_token$/);
  assert.deepEqual(await fetchProfileBio("Facebook", "inconnue"), { status: "not_found" });
  await assert.rejects(fetchProfileBio("Facebook", "panne"), PlatformError);
});

test("TikTok : jeton d'application réutilisé, bio lue, compte inexistant, jeton refusé", async () => {
  setKeys();
  let tokens = 0;
  const calls = mockFetch((url, init) => {
    if (url.endsWith("/oauth/token/")) { tokens++; return [200, { access_token: `jeton-${tokens}`, expires_in: 7200, token_type: "Bearer" }]; }
    const { username } = JSON.parse(String(init?.body));
    if (username === "absent") return [400, { data: {}, error: { code: "invalid_params", message: "The user does not exist or is private" } }];
    if (username === "expire") return [401, { error: { code: "access_token_invalid", message: "The access token is invalid" } }];
    return [200, { data: { bio_description: "Clips · CB-7F3K" }, error: { code: "ok", message: "" } }];
  });
  assert.deepEqual(await fetchProfileBio("TikTok", "yacine.clips"), { status: "found", bio: "Clips · CB-7F3K" });
  assert.match(calls[1], /research\/user\/info\/\?fields=bio_description$/);
  assert.deepEqual(await fetchProfileBio("TikTok", "absent"), { status: "not_found" });
  assert.equal(tokens, 1);
  // Jeton refusé : erreur, puis un nouveau jeton à l'appel suivant.
  await assert.rejects(fetchProfileBio("TikTok", "expire"), PlatformError);
  await fetchProfileBio("TikTok", "yacine.clips");
  assert.equal(tokens, 2);
});

test("réseau injoignable : PlatformError qui ne cite que l'hôte (jamais la clé)", async () => {
  setKeys();
  globalThis.fetch = (async () => { throw new TypeError("fetch failed"); }) as typeof fetch;
  await assert.rejects(fetchProfileBio("YouTube", "x"), (e) => e instanceof PlatformError && e.message === "www.googleapis.com : fetch failed");
});

test("identifiant de la vidéo dans le lien d'un clip", () => {
  assert.equal(videoIdOf("YouTube", "https://www.youtube.com/shorts/dQw4w9WgXcQ?feature=share"), "dQw4w9WgXcQ");
  assert.equal(videoIdOf("YouTube", "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10"), "dQw4w9WgXcQ");
  assert.equal(videoIdOf("YouTube", "https://youtu.be/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(videoIdOf("YouTube", "https://www.youtube.com/@yacineclips"), null);
  assert.equal(videoIdOf("TikTok", "https://www.tiktok.com/@yacine.clips/video/7351234567890123456?lang=fr"), "7351234567890123456");
  assert.equal(videoIdOf("TikTok", "https://vm.tiktok.com/ZMabc123/"), null);
  assert.equal(videoIdOf("Instagram", "https://www.instagram.com/reel/C5xYz_12AbC/"), "C5xYz_12AbC");
  assert.equal(videoIdOf("Instagram", "https://www.instagram.com/p/C5xYz_12AbC/?img_index=1"), "C5xYz_12AbC");
  assert.equal(videoIdOf("Facebook", "https://www.facebook.com/dzsketchs/videos/1234567890123/"), "1234567890123");
  assert.equal(videoIdOf("Facebook", "https://www.facebook.com/watch?v=1234567890123"), "1234567890123");
  assert.equal(videoIdOf("Facebook", "https://www.facebook.com/reel/987654321098"), "987654321098");
  assert.equal(videoIdOf("Facebook", "pas un lien"), null);
  // Toutes les formes d'un même lien donnent le même identifiant, donc la même clé contre les doublons.
  const same = (platform: string, id: string, urls: string[]) => { for (const u of urls) assert.equal(videoKeyOf(platform, u), `${platform}:${id}`, u); };
  same("YouTube", "dQw4w9WgXcQ", ["https://youtu.be/dQw4w9WgXcQ", "https://youtu.be/dQw4w9WgXcQ?si=partage", "https://www.youtube.com/shorts/dQw4w9WgXcQ", "https://youtube.com/Shorts/dQw4w9WgXcQ/",
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://m.youtube.com/watch?v=dQw4w9WgXcQ&feature=share", "https://music.youtube.com/watch?v=dQw4w9WgXcQ", "https://www.youtube.com/watch?app=desktop&v=dQw4w9WgXcQ",
    "https://www.youtube.com/live/dQw4w9WgXcQ", "https://www.youtube.com/embed/dQw4w9WgXcQ?start=3"]);
  same("TikTok", "7351234567890123456", ["https://www.tiktok.com/@yacine.clips/video/7351234567890123456", "https://www.tiktok.com/@yacine.clips/video/7351234567890123456/?is_from_webapp=1",
    "https://m.tiktok.com/v/7351234567890123456.html", "https://www.tiktok.com/@yacine.clips/VIDEO/7351234567890123456"]);
  same("Instagram", "C5xYz_12AbC", ["https://www.instagram.com/reel/C5xYz_12AbC/", "https://www.instagram.com/reels/C5xYz_12AbC", "https://www.instagram.com/p/C5xYz_12AbC/?img_index=1", "https://www.instagram.com/amira.style/reel/C5xYz_12AbC/"]);
  same("Facebook", "1234567890123", ["https://www.facebook.com/watch?v=1234567890123", "https://www.facebook.com/watch/?v=1234567890123", "https://m.facebook.com/video.php?v=1234567890123",
    "https://www.facebook.com/dzsketchs/videos/1234567890123/", "https://www.facebook.com/dzsketchs/videos/mon-sketch/1234567890123/", "https://www.facebook.com/dzsketchs/videos/vb.1002/1234567890123/", "https://www.facebook.com/reel/1234567890123"]);
  // Liens sans identifiant (courts, de partage, profils) : null, le clip est refusé ; casse gardée (YouTube, Instagram).
  for (const [p, u] of [["TikTok", "https://www.tiktok.com/t/ZTabc123/"], ["Instagram", "https://www.instagram.com/share/reel/BAabcdefgh/"], ["Instagram", "https://www.instagram.com/amira.style/"],
    ["Facebook", "https://fb.watch/abcDEF123/"], ["Facebook", "https://www.facebook.com/share/v/1AbCdEf/"], ["Facebook", "https://www.facebook.com/share/r/1AbCdEf/"], ["YouTube", "https://www.youtube.com/watch?v="],
    ["YouTube", "https://www.youtube.com/watch?v=court"], ["YouTube", "https://youtu.be/"], ["Snapchat", "https://www.snapchat.com/spotlight/abc"]]) assert.equal(videoKeyOf(p, u), null, u);
  assert.notEqual(videoKeyOf("YouTube", "https://youtu.be/dqw4w9wgxcq"), videoKeyOf("YouTube", "https://youtu.be/dQw4w9WgXcQ"));
  // Le paramètre « v » décide seul : un « v » invalide n'est pas complété par le chemin.
  assert.equal(videoIdOf("Facebook", "https://www.facebook.com/dzsketchs/videos/1234567890123/?v=abc"), null);
  // Un segment « video » qui ne contient pas d'identifiant n'est pas complété par un autre (même règle que la migration 0012).
  assert.equal(videoIdOf("TikTok", "https://www.tiktok.com/@x/video/abc/v/7351234567890123456.html"), null);
});

test("statistiques d'un clip : simulées sans clés, lues par chaque API, introuvables, erreur", async () => {
  const yt = "https://www.youtube.com/shorts/dQw4w9WgXcQ", tk = "https://www.tiktok.com/@yacine.clips/video/7351234567890123456";
  const ig = "https://www.instagram.com/reel/C5xYz_12AbC/", fb = "https://www.facebook.com/dzsketchs/videos/1234567890123/";
  const none = mockFetch(() => [500, {}]);
  for (const [p, u] of [["YouTube", yt], ["TikTok", tk], ["Instagram", ig], ["Facebook", fb]]) assert.deepEqual(await fetchClipStats(p, u), { status: "simulated" });
  assert.equal(none.length, 0);

  setKeys();
  const bodies: unknown[] = [];
  const calls = mockFetch((url, init) => {
    if (url.includes("googleapis.com")) return url.includes("id=AAAAAAAAAAA") ? [200, { items: [] }] : url.includes("id=BBBBBBBBBBB") ? [403, { error: { code: 403, message: "quotaExceeded" } }]
      : [200, { items: [{ id: "dQw4w9WgXcQ", statistics: { viewCount: "48200", likeCount: "2110", commentCount: "35" } }] }];
    if (url.endsWith("/oauth/token/")) return [200, { access_token: "jeton", expires_in: 7200 }];
    if (url.includes("research/video/query")) {
      const body = JSON.parse(String(init?.body));
      bodies.push(body);
      // Réponse invalide : une autre vidéo que celle demandée.
      if (body.query.and[0].field_values[0] === "7000000000000000001") return [200, { data: { videos: [{ id: 7351234567890123456, view_count: 99000, like_count: 1 }], has_more: false }, error: { code: "ok" } }];
      return [200, { data: { videos: [{ id: 7351234567890123456, view_count: 15300, like_count: 940 }], has_more: false }, error: { code: "ok" } }];
    }
    if (url.includes("business_discovery")) return [200, { business_discovery: { media: { data: [
      { permalink: "https://www.instagram.com/p/AUTRE123/", like_count: 3, view_count: 10 },
      { permalink: "https://www.instagram.com/reel/C5xYz_12AbC/", like_count: 512 },
      { permalink: "https://www.instagram.com/reel/D9vues_OK/", like_count: 77, view_count: 8100 },
    ] } } }];
    if (url.includes("/v21.0/1234567890123")) return [200, { views: 22000, likes: { data: [], summary: { total_count: 640 } }, id: "1234567890123" }];
    if (url.includes("/v21.0/1111111111111")) return [400, { error: { code: 100, error_subcode: 33, message: "Unsupported get request" } }];
    return [500, { error: { message: "inattendu" } }];
  });
  assert.deepEqual(await fetchClipStats("YouTube", yt), { status: "found", views: 48200, likes: 2110 });
  assert.match(calls.at(-1)!, /youtube\/v3\/videos\?part=statistics&id=dQw4w9WgXcQ&key=test-youtube_api_key$/);
  assert.deepEqual(await fetchClipStats("YouTube", "https://youtu.be/AAAAAAAAAAA"), { status: "not_found" });
  await assert.rejects(fetchClipStats("YouTube", "https://youtu.be/BBBBBBBBBBB"), (e) => e instanceof PlatformError && /YouTube : 403/.test(e.message));
  // TikTok : vidéo cherchée par son identifiant parmi celles créées dans les 30 jours avant l'envoi.
  assert.deepEqual(await fetchClipStats("TikTok", tk, { submittedAt: new Date("2026-03-10T12:00:00Z") }), { status: "found", views: 15300, likes: 940 });
  assert.match(decodeURIComponent(calls.at(-1)!), /research\/video\/query\/\?fields=id,view_count,like_count$/);
  assert.deepEqual(bodies[0], { query: { and: [{ operation: "EQ", field_name: "video_id", field_values: ["7351234567890123456"] }] }, start_date: "20260210", end_date: "20260311", max_count: 1 });
  // Une vidéo renvoyée qui n'est pas celle du lien : introuvable (jamais ses vues).
  assert.deepEqual(await fetchClipStats("TikTok", "https://www.tiktok.com/@yacine.clips/video/7000000000000000001"), { status: "not_found" });
  // Instagram : par le compte vérifié du clipper ; publication sans view_count (compte non professionnel) : introuvable.
  assert.deepEqual(await fetchClipStats("Instagram", "https://www.instagram.com/reel/D9vues_OK/", { handle: "amira.style" }), { status: "found", views: 8100, likes: 77 });
  assert.match(decodeURIComponent(calls.at(-1)!), /business_discovery\.username\(amira\.style\)\{media\.limit\(50\)\{permalink,like_count,view_count\}\}/);
  assert.deepEqual(await fetchClipStats("Instagram", ig, { handle: "amira.style" }), { status: "not_found" });
  assert.deepEqual(await fetchClipStats("Instagram", ig), { status: "not_found" });
  assert.deepEqual(await fetchClipStats("Facebook", fb), { status: "found", views: 22000, likes: 640 });
  assert.deepEqual(await fetchClipStats("Facebook", "https://www.facebook.com/watch?v=1111111111111"), { status: "not_found" });
  // Lien sans identifiant de vidéo : introuvable, sans appel.
  const before = calls.length;
  assert.deepEqual(await fetchClipStats("TikTok", "https://vm.tiktok.com/ZMabc123/"), { status: "not_found" });
  assert.equal(calls.length, before);
});

test("dates des API : ISO 8601, « +0000 » de la Graph API, absente ou illisible", () => {
  assert.equal(apiDate("2026-03-12T17:30:00Z"), Date.parse("2026-03-12T17:30:00Z"));
  assert.equal(apiDate("2026-03-12T17:30:00+0000"), Date.parse("2026-03-12T17:30:00Z"));
  assert.equal(apiDate("2026-03-12T18:30:00+0100"), Date.parse("2026-03-12T17:30:00Z"));
  assert.equal(apiDate("2026-03-12T17:30:00.000Z"), Date.parse("2026-03-12T17:30:00Z"));
  for (const v of [undefined, null, "", "hier", 1773336600000]) assert.equal(apiDate(v), null, String(v));
});

test("propriété de la vidéo d'un clip : auteur et date lus par l'API, comparés au compte vérifié", async () => {
  const yt = "https://www.youtube.com/shorts/dQw4w9WgXcQ", tk = "https://www.tiktok.com/@yacine.clips/video/7351234567890123456";
  const ig = "https://www.instagram.com/reel/C5xYz_12AbC/", fb = "https://www.facebook.com/dzsketchs/videos/1234567890123/";
  const chaine = { handle: "yacineclips", externalId: "UCyacine0000000000000001" }, page = { handle: "dzsketchs", externalId: "100012345678901" };
  // Sans clés (tests) : simulé, sans appel ; TikTok aussi.
  const none = mockFetch(() => [500, {}]);
  for (const [p, u] of [["YouTube", yt], ["TikTok", tk], ["Instagram", ig], ["Facebook", fb]]) assert.deepEqual(await fetchVideoInfo(p, u, chaine), { status: "simulated" }, p);
  assert.deepEqual(await fetchAccountId("YouTube", "yacineclips"), null);
  assert.equal(none.length, 0);
  // Hors développement sans clés : PlatformNotConfigured (aucune réussite simulée) ; TikTok : contrôle non pris en charge.
  setEnv({ NODE_ENV: "production" });
  for (const [p, u] of [["YouTube", yt], ["Instagram", ig], ["Facebook", fb]]) await assert.rejects(fetchVideoInfo(p, u, chaine), PlatformNotConfigured);
  await assert.rejects(fetchAccountId("Facebook", "dzsketchs"), PlatformNotConfigured);
  assert.deepEqual(await fetchVideoInfo("TikTok", tk, chaine), { status: "unsupported" });
  assert.equal(none.length, 0);
  setEnv(TEST_ENV);

  setKeys();
  const calls = mockFetch((url) => {
    if (url.includes("googleapis.com/youtube/v3/channels")) return url.includes("forHandle=%40inconnu") ? [200, { items: [] }] : [200, { items: [{ id: "UCyacine0000000000000001" }] }];
    if (url.includes("googleapis.com")) return url.includes("id=AAAAAAAAAAA") ? [200, { items: [] }] : url.includes("id=BBBBBBBBBBB") ? [403, { error: { code: 403, message: "quotaExceeded" } }]
      : url.includes("id=CCCCCCCCCCC") ? [200, { items: [{ id: "CCCCCCCCCCC", snippet: { channelId: "UCautre00000000000000001", publishedAt: "2026-03-12T17:30:00Z" } }] }]
      : [200, { items: [{ id: "dQw4w9WgXcQ", snippet: { channelId: "UCyacine0000000000000001", publishedAt: "2026-03-12T17:30:00Z" } }] }];
    if (url.includes("business_discovery")) return decodeURIComponent(url).includes("username(perso)") ? [400, { error: { code: 110, error_subcode: 2207013, message: "Cannot find User" } }]
      : [200, { business_discovery: { media: { data: [
        { permalink: "https://www.instagram.com/p/AUTRE123/", timestamp: "2026-03-01T10:00:00+0000" },
        { permalink: "https://www.instagram.com/reel/C5xYz_12AbC/", timestamp: "2026-03-12T17:30:00+0000" },
      ] } } }];
    if (url.includes("/v21.0/1234567890123")) return [200, { from: { name: "DZ Sketchs", id: "100012345678901" }, created_time: "2026-03-12T17:30:00+0000", id: "1234567890123" }];
    if (url.includes("/v21.0/2222222222222")) return [200, { from: { name: "Autre page", id: "100099999999999" }, created_time: "2026-03-12T17:30:00+0000", id: "2222222222222" }];
    if (url.includes("/v21.0/1111111111111")) return [400, { error: { code: 100, error_subcode: 33, message: "Unsupported get request" } }];
    if (url.includes("/v21.0/dzsketchs")) return [200, { id: "100012345678901" }];
    if (url.includes("/v21.0/inconnue")) return [404, { error: { code: 803, message: "Some of the aliases you requested do not exist" } }];
    return [500, { error: { message: "inattendu" } }];
  });
  const at = Date.parse("2026-03-12T17:30:00Z");
  // YouTube : chaîne de la vidéo comparée à celle du compte vérifié ; chaîne du compte inconnue : auteur non comparé.
  assert.deepEqual(await fetchVideoInfo("YouTube", yt, chaine), { status: "found", owner: true, publishedAt: at });
  assert.match(calls.at(-1)!, /youtube\/v3\/videos\?part=snippet&id=dQw4w9WgXcQ&key=test-youtube_api_key$/);
  assert.deepEqual(await fetchVideoInfo("YouTube", "https://youtu.be/CCCCCCCCCCC", chaine), { status: "found", owner: false, publishedAt: at });
  assert.deepEqual(await fetchVideoInfo("YouTube", yt, { handle: "yacineclips", externalId: null }), { status: "found", owner: null, publishedAt: at });
  assert.deepEqual(await fetchVideoInfo("YouTube", "https://youtu.be/AAAAAAAAAAA", chaine), { status: "not_found" });
  await assert.rejects(fetchVideoInfo("YouTube", "https://youtu.be/BBBBBBBBBBB", chaine), (e) => e instanceof PlatformError && /YouTube : 403/.test(e.message));
  // Instagram : publication cherchée parmi les 50 dernières du compte vérifié ; absente, ou compte non professionnel : introuvable.
  assert.deepEqual(await fetchVideoInfo("Instagram", ig, { handle: "amira.style", externalId: null }), { status: "found", owner: true, publishedAt: at });
  assert.match(decodeURIComponent(calls.at(-1)!), /business_discovery\.username\(amira\.style\)\{media\.limit\(50\)\{permalink,timestamp\}\}&access_token=test-instagram_access_token$/);
  assert.deepEqual(await fetchVideoInfo("Instagram", "https://www.instagram.com/reel/D9pasLa_OK/", { handle: "amira.style", externalId: null }), { status: "not_found" });
  assert.deepEqual(await fetchVideoInfo("Instagram", ig, { handle: "perso", externalId: null }), { status: "not_found" });
  // Facebook : page de la vidéo comparée à celle du compte vérifié.
  assert.deepEqual(await fetchVideoInfo("Facebook", fb, page), { status: "found", owner: true, publishedAt: at });
  assert.match(decodeURIComponent(calls.at(-1)!), /v21\.0\/1234567890123\?fields=from,created_time&access_token=test-facebook_access_token$/);
  assert.deepEqual(await fetchVideoInfo("Facebook", "https://www.facebook.com/watch?v=2222222222222", page), { status: "found", owner: false, publishedAt: at });
  assert.deepEqual(await fetchVideoInfo("Facebook", fb, { handle: "dzsketchs", externalId: null }), { status: "found", owner: null, publishedAt: at });
  assert.deepEqual(await fetchVideoInfo("Facebook", "https://www.facebook.com/watch?v=1111111111111", page), { status: "not_found" });
  // TikTok, même avec ses clés : non pris en charge, l'API Research (non commerciale) n'est jamais appelée.
  const before = calls.length;
  assert.deepEqual(await fetchVideoInfo("TikTok", tk, chaine), { status: "unsupported" });
  // Lien sans identifiant de vidéo : introuvable, sans appel.
  assert.deepEqual(await fetchVideoInfo("YouTube", "https://www.youtube.com/@yacineclips", chaine), { status: "not_found" });
  assert.equal(calls.length, before);
  // Identifiant stable d'un compte vérifié avant le contrôle : chaîne YouTube, page Facebook ; null ailleurs ou introuvable.
  assert.equal(await fetchAccountId("YouTube", "yacineclips"), "UCyacine0000000000000001");
  assert.match(calls.at(-1)!, /youtube\/v3\/channels\?part=id&forHandle=%40yacineclips&key=test-youtube_api_key$/);
  assert.equal(await fetchAccountId("YouTube", "inconnu"), null);
  assert.equal(await fetchAccountId("Facebook", "dzsketchs"), "100012345678901");
  assert.match(decodeURIComponent(calls.at(-1)!), /v21\.0\/dzsketchs\?fields=id&access_token=test-facebook_access_token$/);
  assert.equal(await fetchAccountId("Facebook", "inconnue"), null);
  const n = calls.length;
  assert.equal(await fetchAccountId("TikTok", "yacine.clips"), null);
  assert.equal(await fetchAccountId("Instagram", "amira.style"), null);
  assert.equal(calls.length, n);
});
