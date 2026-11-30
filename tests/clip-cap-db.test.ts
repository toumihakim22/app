// Plafond par clip sur une base PGlite neuve dans un dossier temporaire (services/clips.ts, règle payoutDelta) : les
// liens d'un même envoi (la même vidéo publiée sur plusieurs plateformes, même lot) partagent le plafond de la campagne,
// à la validation comme pour les vues supplémentaires, quel que soit l'ordre ; un lien seul garde tout le plafond ; le
// seuil reste vérifié lien par lien ; un ancien lot déjà payé au-delà du plafond (règle d'avant, par lien) ne reçoit plus
// rien, et rien ne lui est repris. Plafond par plateforme, au choix de l'agence (campaigns.cap_scope, migration 0016) :
// chaque lien a le sien ; le choix est enregistré avec la campagne, par clip par défaut.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "../lib/server/db";
import { newId } from "../lib/server/ids";
import { createCampaign, updateCampaign } from "../lib/server/services/campaigns";
import { recordViews, reviewClip } from "../lib/server/services/clips";
import { campaignSchema } from "../lib/server/validation";
import { addCampaign, addPublication, addUser, setEnv, tempPglite } from "./fixtures";

after(tempPglite("clipboost-cap-"));
for (const k of ["DATABASE_URL", "VERCEL_ENV"]) delete process.env[k];
setEnv({ NODE_ENV: "test" });

const P = schema.publications, T = schema.transactions, C = schema.campaigns;

test("plafond par clip : partagé par les liens d'un même envoi, à la validation et pour les vues supplémentaires", async () => {
  const db = await getDb();
  const admin = await addUser(db, "admin", { name: "Samia Admin" });
  const yacine = await addUser(db, "clipper", { name: "Yacine Benali" });
  // 100 DA les 1 000 vues, seuil 100 DA (1 000 vues), plafond 3 000 DA (30 000 vues), budget large.
  const c = await addCampaign(db, { rate: 100, minPayout: 100, maxPayout: 3000, budget: 100_000 });
  const link = (platform: string, views: number, batch: string | null, extra: Partial<typeof P.$inferInsert> = {}) =>
    addPublication(db, yacine.id, c.id, { platform, views, batch, ownership: "verified", ...extra });
  const paid = async (id: string) => (await db.select({ paid: P.paid }).from(P).where(eq(P.id, id)))[0].paid;
  const gains = async () => (await db.select({ amount: T.amount }).from(T).where(and(eq(T.userId, yacine.id), eq(T.type, "gain")))).map((t) => t.amount);
  const spent = async () => (await db.select({ spent: C.spent }).from(C).where(eq(C.id, c.id)))[0].spent;

  // Un envoi sur trois plateformes : TikTok 25 000 vues, Instagram 12 000, YouTube 500 (sous le seuil).
  const lot = newId();
  const tiktok = await link("TikTok", 25_000, lot), instagram = await link("Instagram", 12_000, lot), youtube = await link("YouTube", 500, lot);
  await reviewClip(admin, tiktok.id, { approve: true });
  assert.equal(await paid(tiktok.id), 2500);
  // Instagram rapporterait 1 200 DA seul : il ne reste que 500 DA de plafond pour ce clip.
  await reviewClip(admin, instagram.id, { approve: true });
  assert.deepEqual([await paid(tiktok.id), await paid(instagram.id)], [2500, 500]);
  // Vues supplémentaires sur chaque lien : plus rien, le plafond du clip est atteint.
  await recordViews(tiktok.id, 40_000);
  await recordViews(instagram.id, 30_000);
  // YouTube passe le seuil (5 000 vues) : validé, sans gain.
  await recordViews(youtube.id, 5000);
  await reviewClip(admin, youtube.id, { approve: true });
  assert.equal((await db.select({ status: P.status }).from(P).where(eq(P.id, youtube.id)))[0].status, "Validée");
  assert.deepEqual([await paid(tiktok.id), await paid(instagram.id), await paid(youtube.id)], [2500, 500, 0]);
  assert.deepEqual((await gains()).sort((a, b) => a - b), [500, 2500]);
  assert.equal(await spent(), 3000);

  // Ordre inverse : le petit lien d'abord, le grand ensuite ; les vues du premier ne rapportent plus rien ensuite.
  const lot2 = newId();
  const petit = await link("Facebook", 5000, lot2), grand = await link("TikTok", 50_000, lot2);
  await reviewClip(admin, petit.id, { approve: true });
  await reviewClip(admin, grand.id, { approve: true });
  await recordViews(petit.id, 10_000);
  assert.deepEqual([await paid(petit.id), await paid(grand.id)], [500, 2500]);

  // Un lien seul (sans lot) : tout le plafond, comme avant.
  const seul = await link("Instagram", 45_000, null);
  await reviewClip(admin, seul.id, { approve: true });
  assert.equal(await paid(seul.id), 3000);
  assert.equal(await spent(), 9000);

  // Ancien lot payé selon l'ancienne règle (plafond par lien) : 3 000 + 1 000 DA déjà versés. Rien n'est repris, et les
  // vues supplémentaires du second lien ne sont plus payées.
  const lot3 = newId(), approvedAt = new Date();
  const ancienA = await link("TikTok", 40_000, lot3, { status: "Validée", paid: 3000, approvedAt });
  const ancienB = await link("Instagram", 10_000, lot3, { status: "Validée", paid: 1000, approvedAt });
  await recordViews(ancienB.id, 30_000);
  assert.deepEqual([await paid(ancienA.id), await paid(ancienB.id)], [3000, 1000]);
  assert.equal(await spent(), 9000);
  assert.deepEqual((await gains()).sort((a, b) => a - b), [500, 500, 2500, 2500, 3000]);
});

test("plafond par plateforme, au choix de l'agence : chaque lien d'un envoi a le sien", async () => {
  const db = await getDb();
  const admin = await addUser(db, "admin", { name: "Samia Admin" });
  const nour = await addUser(db, "clipper", { name: "Nour Haddad" });
  // Mêmes montants que le test précédent (100 DA les 1 000 vues, seuil 100 DA), plafond de 3 000 DA par plateforme.
  const c = await addCampaign(db, { rate: 100, minPayout: 100, maxPayout: 3000, budget: 100_000, capScope: "platform" });
  const link = (platform: string, views: number, batch: string) => addPublication(db, nour.id, c.id, { platform, views, batch, ownership: "verified" });
  const paid = async (id: string) => (await db.select({ paid: P.paid }).from(P).where(eq(P.id, id)))[0].paid;
  const lot = newId();
  const tiktok = await link("TikTok", 25_000, lot), instagram = await link("Instagram", 12_000, lot);
  await reviewClip(admin, tiktok.id, { approve: true });
  await reviewClip(admin, instagram.id, { approve: true });
  // Instagram reçoit ses 1 200 DA en entier : ce que TikTok a reçu ne réduit pas son plafond.
  assert.deepEqual([await paid(tiktok.id), await paid(instagram.id)], [2500, 1200]);
  // Vues supplémentaires : chaque lien jusqu'à son propre plafond de 3 000 DA, puis plus rien.
  await recordViews(tiktok.id, 40_000);
  await recordViews(instagram.id, 35_000);
  await recordViews(instagram.id, 50_000);
  assert.deepEqual([await paid(tiktok.id), await paid(instagram.id)], [3000, 3000]);
  assert.equal((await db.select({ spent: C.spent }).from(C).where(eq(C.id, c.id)))[0].spent, 6000);
  const gains = (await db.select({ amount: T.amount }).from(T).where(and(eq(T.userId, nour.id), eq(T.type, "gain")))).map((t) => t.amount);
  assert.deepEqual(gains.sort((a, b) => a - b), [500, 1200, 1800, 2500]);
});

test("choix du plafond : enregistré avec la campagne, modifiable avant le financement, par clip par défaut", async () => {
  const db = await getDb();
  const agence = await addUser(db, "agence", { name: "Agence Sahel" });
  const scope = async (id: string) => (await db.select({ capScope: C.capScope }).from(C).where(eq(C.id, id)))[0].capScope;
  // Données telles que le formulaire les envoie, lues par le même schéma que l'API.
  const input = campaignSchema.parse({ title: "Tournoi des plages", category: "Sport", rate: 100, budget: 200_000, minPayout: 200, maxPayout: 20_000, platforms: ["TikTok", "Instagram"], rules: [] });
  assert.equal(input.capScope, "clip");
  const id = await createCampaign(agence, { ...input, capScope: "platform" });
  assert.equal(await scope(id), "platform");
  await updateCampaign(agence, id, { ...input, capScope: "clip" });
  assert.equal(await scope(id), "clip");
  assert.equal(await scope(await createCampaign(agence, input)), "clip");
  // Valeur inconnue refusée ; plafond au-delà du budget : le message nomme le plafond choisi.
  assert.equal(campaignSchema.safeParse({ ...input, capScope: "lien" }).error?.issues[0].message, "Choix du plafond inconnu");
  await assert.rejects(createCampaign(agence, { ...input, maxPayout: 300_000, capScope: "platform" }), { message: "Le plafond par plateforme ne peut pas dépasser le budget" });
  // Campagne créée sans la colonne (comme avant la migration 0016) : valeur par défaut de la base, par clip.
  assert.equal((await addCampaign(db)).capScope, "clip");
});
