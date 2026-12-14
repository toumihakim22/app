// Relevé des vues groupé (lib/server/services/tracking.ts) sur une base PGlite neuve dans un dossier temporaire : quand
// la plateforme a ses clés, les clips YouTube sont lus par paquets de 50 (un appel à videos.list, une unité de quota, par
// paquet) et les clips Instagram d'un même compte vérifié en une seule Business Discovery. fetch est remplacé par des
// réponses types des API (forme des corps JSON de Google et de Meta).
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { inArray } from "drizzle-orm";
import { getDb, schema } from "../lib/server/db";
import { PLATFORM_ENV } from "../lib/server/platforms";
import { trackViews } from "../lib/server/services/tracking";
import { addCampaign, addPublication, addSocialAccount, addUser, setEnv, tempPglite } from "./fixtures";

after(tempPglite("clipboost-tracking-"));
for (const k of [...Object.values(PLATFORM_ENV).flat(), "DATABASE_URL", "VERCEL_ENV"]) delete process.env[k];
setEnv({ NODE_ENV: "test" });

const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; });

/** Vues d'une vidéo YouTube dans les réponses types : tirées de son numéro (« vid00000042 » : 42 000 vues). */
const ytViews = (id: string) => Number(id.slice(3)) * 1000;

test("relevé groupé : 120 clips YouTube en 3 appels, les clips Instagram d'un compte en un appel ; arrêt faute de temps entre deux paquets", async () => {
  const db = await getDb();
  const agency = await addUser(db, "agence"), amira = await addUser(db, "clipper"), karim = await addUser(db, "clipper");
  await addSocialAccount(db, amira.id, "Instagram", "amira.style", { status: "verified" });
  await addSocialAccount(db, karim.id, "Instagram", "karim.dz", { status: "verified" });
  const campaign = await addCampaign(db, { ownerId: agency.id });
  // 120 clips YouTube (dont une vidéo supprimée, absente des réponses), 3 clips Instagram d'amira.style, 1 de karim.dz.
  const youtube = [];
  for (let i = 1; i <= 120; i++) youtube.push(await addPublication(db, amira.id, campaign.id, { platform: "YouTube", url: `https://www.youtube.com/shorts/vid${String(i).padStart(8, "0")}` }));
  const instagram = [];
  for (const code of ["C5xYz_12AbC", "D9vues_OK", "E7autre_01"]) instagram.push(await addPublication(db, amira.id, campaign.id, { platform: "Instagram", url: `https://www.instagram.com/reel/${code}/` }));
  const other = await addPublication(db, karim.id, campaign.id, { platform: "Instagram", url: "https://www.instagram.com/reel/K4rim_000/" });
  const deleted = youtube[6];

  const calls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("googleapis.com/youtube/v3/videos")) {
      const ids = new URL(url).searchParams.get("id")!.split(",");
      assert.ok(ids.length <= 50, `${ids.length} vidéos dans un appel`);
      const items = ids.filter((id) => id !== "vid00000007").map((id) => ({ id, statistics: { viewCount: String(ytViews(id)), likeCount: "10" } }));
      return Response.json({ items });
    }
    if (url.includes("business_discovery")) {
      const handle = /username\(([^)]+)\)/.exec(decodeURIComponent(url))![1];
      const media = handle === "amira.style"
        ? [{ permalink: "https://www.instagram.com/reel/C5xYz_12AbC/", like_count: 512, view_count: 9100 }, { permalink: "https://www.instagram.com/reel/D9vues_OK/", like_count: 77, view_count: 8100 }, { permalink: "https://www.instagram.com/p/E7autre_01/", like_count: 3, view_count: 40 }]
        : [{ permalink: "https://www.instagram.com/reel/K4rim_000/", view_count: 2500 }];
      return Response.json({ business_discovery: { media: { data: media } } });
    }
    return Response.json({ error: { message: "inattendu" } }, { status: 500 });
  }) as typeof fetch;
  setEnv({ YOUTUBE_API_KEY: "cle-youtube", INSTAGRAM_ACCESS_TOKEN: "jeton-instagram", INSTAGRAM_BUSINESS_ID: "17841400000000000" });
  try {
    // Temps épuisé dès le premier lot : 4 paquets lus (4 appels), le cinquième reporté au relevé suivant.
    const first = await trackViews("script", { budgetMs: 0 });
    assert.equal(calls.length, 4);
    assert.equal(first.total, 124);
    assert.ok(first.deferred > 0 && first.updated + first.failed + first.deferred === first.total, JSON.stringify(first));
    // Relevé complet : 3 appels YouTube (50, 50, 20 vidéos) et 2 Business Discovery (un par compte), au lieu de 124 appels.
    calls.length = 0;
    const full = await trackViews("script");
    assert.deepEqual([full.total, full.updated, full.failed, full.unconfigured, full.deferred], [124, 123, 1, 0, 0]);
    assert.equal(calls.filter((u) => u.includes("googleapis.com")).length, 3);
    assert.deepEqual(calls.filter((u) => u.includes("business_discovery")).map((u) => /username\(([^)]+)\)/.exec(decodeURIComponent(u))![1]).sort(), ["amira.style", "karim.dz"]);
  } finally {
    setEnv({ YOUTUBE_API_KEY: undefined, INSTAGRAM_ACCESS_TOKEN: undefined, INSTAGRAM_BUSINESS_ID: undefined });
  }
  // Chaque clip a les vues de sa propre vidéo ; la vidéo supprimée n'est pas relevée (rien d'inventé).
  const P = schema.publications;
  const rows = new Map((await db.select().from(P).where(inArray(P.id, [...youtube, ...instagram, other].map((p) => p.id)))).map((p) => [p.id, p]));
  for (const p of youtube) {
    const row = rows.get(p.id)!;
    if (p.id === deleted.id) assert.deepEqual([row.views, row.checkedAt], [0, null]);
    else assert.deepEqual([row.views, row.likes], [ytViews(p.url.slice(-11)), 10], p.url);
  }
  assert.deepEqual(instagram.map((p) => [rows.get(p.id)!.views, rows.get(p.id)!.likes]), [[9100, 512], [8100, 77], [40, 3]]);
  // Likes masqués (like_count absent) : non relevés.
  assert.deepEqual([rows.get(other.id)!.views, rows.get(other.id)!.likes], [2500, null]);
});
