// Doublons de vidéos sur une base PGlite neuve dans un dossier temporaire :
// - migration 0012 : clé de la vidéo des clips déjà enregistrés, calculée en SQL avec la même règle que videoKeyOf
//   (lib/server/rules.ts, test de parité sur des liens de toutes les formes), doublons historiques marqués sans rien effacer ;
// - services (services/clips.ts, services/appeals.ts, services/tracking.ts) : la même vidéo sous une autre forme de lien est
//   refusée, un lien sans identifiant aussi, un doublon n'est ni validé, ni payé, ni suivi ; l'index unique bloque un envoi
//   simultané.
import assert from "node:assert/strict";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { getDb, isUniqueViolation, schema } from "../lib/server/db";
import type { User } from "../lib/server/auth";
import { ApiError } from "../lib/server/http";
import { newId } from "../lib/server/ids";
import { RISK_DUPLICATE, videoKeyOf } from "../lib/server/rules";
import { reviewAppeal } from "../lib/server/services/appeals";
import { recordViews, reviewClip, submitClip } from "../lib/server/services/clips";
import { trackViews } from "../lib/server/services/tracking";
import { setEnv, tempPglite } from "./fixtures";

after(tempPglite("clipboost-video-key-"));
setEnv({ NODE_ENV: "test", VERCEL_ENV: undefined });

// Liens enregistrés avant la migration (forme normalisée d'URL.toString, comme les enregistre submitClip), dans l'ordre d'envoi.
const LEGACY: [string, string][] = [
  ["YouTube", "https://youtu.be/dQw4w9WgXcQ"],
  ["YouTube", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"],
  ["YouTube", "https://m.youtube.com/watch?v=dQw4w9WgXcQ&feature=share"],
  ["YouTube", "https://www.youtube.com/shorts/dQw4w9WgXcQ?si=abc"],
  ["YouTube", "https://youtube.com/Shorts/aaaaaaaaaa1"],
  ["YouTube", "https://music.youtube.com/watch?v=bbbbbbbbbb2&list=x"],
  ["YouTube", "https://www.youtube.com/live/ccccccccc_3"],
  ["YouTube", "https://www.youtube.com/embed/ddddddddd-4?start=3"],
  ["YouTube", "https://www.youtube.com/watch?app=desktop&v=eeeeeeeeee5"],
  ["YouTube", "https://www.youtube.com/shorts//fffffffff66"],
  ["YouTube", "https://www.youtube.com/watch?vv=ggggggggg77"],
  ["YouTube", "https://www.youtube.com/watch?x=1&v=hhhhhhhhh88#t=10"],
  ["YouTube", "https://www.youtube.com/watch?v="],
  ["YouTube", "https://www.youtube.com/watch?v=court"],
  ["YouTube", "https://www.youtube.com/@yacineclips"],
  ["YouTube", "https://youtu.be/"],
  ["YouTube", "https://user@youtu.be:8443/iiiiiiiii99"],
  ["YouTube", "https://youtu.be/demo3"],
  ["TikTok", "https://www.tiktok.com/@yacine.clips/video/7351234567890123456?lang=fr"],
  ["TikTok", "https://www.tiktok.com/@yacine.clips/video/7351234567890123456/"],
  ["TikTok", "https://m.tiktok.com/v/7351234567890123456.html"],
  ["TikTok", "https://www.tiktok.com/@lina.lol/photo/7300000000000000001"],
  ["TikTok", "https://www.tiktok.com/@x/VIDEO/7300000000000000002"],
  ["TikTok", "https://www.tiktok.com/@x/video/abc/v/7300000000000000003.html"],
  ["TikTok", "https://vm.tiktok.com/ZMabc123/"],
  ["TikTok", "https://www.tiktok.com/t/ZTabc/"],
  ["TikTok", "https://www.tiktok.com/@x/video/1"],
  ["TikTok", "https://www.tiktok.com/@yacine.clips/video/demo1"],
  ["Instagram", "https://www.instagram.com/reel/C5xYz_12AbC/"],
  ["Instagram", "https://www.instagram.com/p/C5xYz_12AbC/?img_index=1"],
  ["Instagram", "https://www.instagram.com/amira.style/reel/C5xYz_12AbC/"],
  ["Instagram", "https://www.instagram.com/reels/D9vues_OK/"],
  ["Instagram", "https://www.instagram.com/tv/E1tv_code1/"],
  ["Instagram", "https://www.instagram.com/share/reel/BAabcdefgh/"],
  ["Instagram", "https://www.instagram.com/amira.style/"],
  ["Instagram", "https://www.instagram.com/reel/demo-batch"],
  ["Instagram", "https://www.instagram.com/reel/abc"],
  ["Facebook", "https://www.facebook.com/watch?v=1234567890123"],
  ["Facebook", "https://www.facebook.com/watch/?v=1234567890123"],
  ["Facebook", "https://www.facebook.com/dzsketchs/videos/1234567890123/"],
  ["Facebook", "https://m.facebook.com/video.php?v=1234567890123&set=x"],
  ["Facebook", "https://www.facebook.com/dzsketchs/videos/mon-sketch/2234567890123/"],
  ["Facebook", "https://www.facebook.com/dzsketchs/videos/vb.123456/3234567890123/"],
  ["Facebook", "https://www.facebook.com/reel/987654321098"],
  ["Facebook", "https://fb.watch/abcDEF123/"],
  ["Facebook", "https://www.facebook.com/share/v/1AbCdEf/"],
  ["Facebook", "https://www.facebook.com/share/r/1AbCdEf/"],
  ["Facebook", "https://www.facebook.com/watch?v=abc"],
  ["Facebook", "https://www.facebook.com/dzsketchs/videos/4234567890123/?v=abc"],
  ["Facebook", "https://www.facebook.com/reel/festival1"],
];
const START = Date.now() - 4 * 86_400_000;
const legacyId = (i: number) => `old${String(i).padStart(2, "0")}`;
// Le deuxième lien YouTube (même vidéo que le premier) avait été validé et payé.
const PAID_DUPLICATE = legacyId(1);

test("migration 0012 : clé de la vidéo des clips déjà enregistrés, doublons historiques marqués, rien d'effacé", async () => {
  // Base au schéma d'avant (migrations 0000 à 0011), avec des clips déjà envoyés.
  const old = join(dirname(process.env.PGLITE_DIR!), "drizzle-0011");
  cpSync("drizzle", old, { recursive: true });
  const journal = JSON.parse(readFileSync(join(old, "meta/_journal.json"), "utf8"));
  journal.entries = journal.entries.filter((e: { idx: number }) => e.idx <= 11);
  writeFileSync(join(old, "meta/_journal.json"), JSON.stringify(journal));
  const client = new PGlite(process.env.PGLITE_DIR);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: old });
  // Lignes écrites en SQL : le schéma actuel a des colonnes plus récentes que la migration 0011.
  await client.query(`insert into users (id, role, email, password_hash, name) values ('cl', 'clipper', 'cl@test.dz', '', 'Clipper'), ('ag', 'agence', 'ag@test.dz', '', 'Agence'), ('adm', 'admin', 'adm@test.dz', '', 'Équipe')`);
  await client.query(`insert into campaigns (id, owner_id, title, brand, category, rate, budget, min_payout, max_payout, status, gradient, platforms, rules)
    values ('camp', 'ag', 'Campagne', 'Marque', 'Humour', 100, 1000000, 0, 50000, 'Active', 'g', '["TikTok", "Instagram", "YouTube", "Facebook"]', '[]')`);
  for (const [i, [platform, url]] of LEGACY.entries()) {
    assert.equal(new URL(url).toString(), url, "lien sous la forme enregistrée par submitClip");
    const paid = legacyId(i) === PAID_DUPLICATE;
    await client.query(`insert into publications (id, user_id, campaign_id, title, platform, url, views, status, paid, approved_at, risk_score, risk_flags, created_at)
      values ($1, 'cl', 'camp', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [legacyId(i), `Clip ${i}`, platform, url, paid ? 7000 : 100, paid ? "Validée" : "En attente", paid ? 700 : 0, paid ? new Date(Date.now() - 86_400_000) : null, paid ? 20 : 0, JSON.stringify(paid ? ["Compte récent"] : []), new Date(START + i * 60_000)]);
  }
  await client.query(`insert into transactions (id, ref, user_id, type, label, amount, status, publication_id) values ('g1', 'T-G1', 'cl', 'gain', 'Campagne', 700, 'Validé', $1)`, [PAID_DUPLICATE]);

  await migrate(db, { migrationsFolder: "drizzle" });
  const rows = await db.select().from(schema.publications).orderBy(schema.publications.createdAt);
  assert.equal(rows.length, LEGACY.length);
  // Parité : la clé calculée en SQL est celle de videoKeyOf, lien par lien.
  for (const r of rows) assert.equal(r.videoKey, videoKeyOf(r.platform, r.url), `${r.platform} ${r.url}`);
  assert.equal(rows.filter((r) => r.videoKey).length, 30);
  // Doublons : le premier clip de chaque vidéo la garde, les suivants pointent vers lui (risque 100, signal en tête).
  const first = new Map<string, string>();
  for (const r of rows) {
    if (!r.videoKey) {
      assert.equal(r.duplicateOf, null);
      continue;
    }
    const original = first.get(r.videoKey);
    if (!original) first.set(r.videoKey, r.id);
    assert.equal(r.duplicateOf, original ?? null, r.url);
    if (original) assert.deepEqual([r.riskScore, r.riskFlags[0]], [100, RISK_DUPLICATE]);
    else assert.ok(!r.riskFlags.includes(RISK_DUPLICATE));
  }
  assert.deepEqual(rows.filter((r) => r.duplicateOf).map((r) => [r.id, r.duplicateOf]), [
    ["old01", "old00"], ["old02", "old00"], ["old03", "old00"], ["old19", "old18"], ["old20", "old18"], ["old29", "old28"], ["old30", "old28"], ["old38", "old37"], ["old39", "old37"], ["old40", "old37"],
  ]);
  // Rien n'est effacé ni modifié dans l'argent : le doublon validé garde ses vues, son gain et ses signaux.
  const paid = rows.find((r) => r.id === PAID_DUPLICATE)!;
  assert.deepEqual([paid.status, paid.views, paid.paid, paid.riskFlags], ["Validée", 7000, 700, [RISK_DUPLICATE, "Compte récent"]]);
  assert.equal((await db.select().from(schema.transactions)).length, 1);
  // Index unique : une deuxième ligne active pour la même vidéo est refusée par la base.
  await assert.rejects(client.query(`insert into publications (id, user_id, campaign_id, title, platform, url, video_key) values ('x', 'cl', 'camp', 'x', 'YouTube', 'https://youtu.be/dQw4w9WgXcQ?x', 'YouTube:dQw4w9WgXcQ')`), (err: unknown) => isUniqueViolation(err));
  await client.close();
});

test("services : même vidéo sous un autre lien refusée, lien sans identifiant refusé, doublon ni validé ni payé ni suivi", async () => {
  const db = await getDb();
  const [cl] = await db.select().from(schema.users).where(eq(schema.users.id, "cl"));
  const admin = { id: "adm", role: "admin", name: "Équipe" } as User;
  await db.insert(schema.campaignMembers).values({ campaignId: "camp", userId: "cl", joined: true });
  for (const platform of ["YouTube", "TikTok", "Instagram", "Facebook"]) {
    await db.insert(schema.socialAccounts).values({ id: newId(), userId: "cl", platform, handle: platform === "TikTok" ? "yacine.clips" : "compte", code: `CB-${platform.slice(0, 4).toUpperCase()}`, status: "verified", verifiedAt: new Date(START - 30 * 86_400_000) });
  }
  const send = (platform: string, url: string) => submitClip(cl, { campaignId: "camp", title: "Nouveau", links: [{ platform, url }] });
  const refused = (message: string) => (err: unknown) => err instanceof ApiError && err.status === 400 && err.message === message;
  // Une forme de lien jamais enregistrée, mais une vidéo déjà soumise : refusée.
  for (const [platform, url] of [["YouTube", "https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0"], ["TikTok", "https://www.tiktok.com/@yacine.clips/photo/7351234567890123456"], ["Facebook", "https://www.facebook.com/reel/1234567890123"], ["Instagram", "https://www.instagram.com/tv/C5xYz_12AbC"]]) {
    await assert.rejects(send(platform, url), refused(`Cette vidéo a déjà été soumise : ${url}`), url);
  }
  // Le même lien que celui d'un clip enregistré : message du lien.
  await assert.rejects(send("YouTube", "https://youtu.be/dQw4w9WgXcQ"), refused("Ce lien a déjà été soumis : https://youtu.be/dQw4w9WgXcQ"));
  // Lien court ou de partage : refusé, il faut le lien complet.
  await assert.rejects(send("TikTok", "https://vm.tiktok.com/ZMnew123/"), refused("Lien TikTok incomplet : collez le lien complet de la vidéo (pas un lien court, de partage ou de profil)"));
  await assert.rejects(send("Instagram", "https://www.instagram.com/share/reel/BAnouveau1/"), refused("Lien Instagram incomplet : collez le lien complet de la vidéo (pas un lien court, de partage ou de profil)"));
  // Une nouvelle vidéo : acceptée, avec sa clé ; la même ensuite sous une autre forme : refusée.
  const { id } = await send("YouTube", "https://youtu.be/newvideo_01?si=x");
  const [created] = await db.select().from(schema.publications).where(eq(schema.publications.id, id));
  assert.deepEqual([created.videoKey, created.duplicateOf], ["YouTube:newvideo_01", null]);
  await assert.rejects(send("YouTube", "https://www.youtube.com/watch?v=newvideo_01"), refused("Cette vidéo a déjà été soumise : https://www.youtube.com/watch?v=newvideo_01"));
  // Deux envois simultanés passés tous deux avant l'enregistrement : la base refuse le second.
  await assert.rejects(db.insert(schema.publications).values({ id: newId(), userId: "cl", campaignId: "camp", title: "Course", platform: "YouTube", url: "https://youtube.com/shorts/newvideo_01", videoKey: "YouTube:newvideo_01" }), (err: unknown) => isUniqueViolation(err));

  // Doublon historique en attente : ni validé, ni accepté sur recours ; il peut être refusé.
  const doublon = "Ce clip est un doublon : la même vidéo a déjà été soumise sous un autre lien. Il ne peut pas être validé.";
  await assert.rejects(reviewClip(admin, "old02", { approve: true }), refused(doublon));
  await reviewClip(admin, "old02", { approve: false, reason: "Doublon" });
  await db.insert(schema.appeals).values({ id: "ap1", publicationId: "old02", userId: "cl", message: "Ce n'est pas un doublon, c'est une autre version.", proof: "/api/media/x" });
  await assert.rejects(reviewAppeal(admin, "ap1", { approve: true, reason: "Accepté" }), refused(doublon));
  const [ap] = await db.select().from(schema.appeals).where(eq(schema.appeals.id, "ap1"));
  assert.equal(ap.status, "En attente");

  // Doublon historique validé : ses nouvelles vues sont enregistrées, sans aucun gain de plus ; le signal reste.
  await recordViews(PAID_DUPLICATE, 50_000, 3_000);
  const [dup] = await db.select().from(schema.publications).where(eq(schema.publications.id, PAID_DUPLICATE));
  assert.deepEqual([dup.views, dup.paid, dup.riskScore, dup.riskFlags[0]], [50_000, 700, 100, RISK_DUPLICATE]);
  assert.equal((await db.select().from(schema.transactions).where(and(eq(schema.transactions.publicationId, PAID_DUPLICATE), eq(schema.transactions.type, "gain")))).length, 1);

  // Relevé automatique (simulé dans les tests) : les doublons ne sont pas suivis.
  await trackViews("admin");
  const after = await db.select().from(schema.publications);
  for (const p of after) if (p.duplicateOf) assert.equal(p.checkedAt?.getTime() ?? null, p.id === PAID_DUPLICATE ? dup.checkedAt!.getTime() : null, p.id);
  assert.ok(after.find((p) => p.id === "old00")!.checkedAt);
});
