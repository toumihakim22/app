// Données envoyées par GET /api/state à chaque rôle : ses données seulement, sans champ réservé à un autre rôle (un
// clipper ne voit ni la commission ni le montant réservé d'une campagne, une agence ne voit des clippers que leur profil
// public, les champs de contrôle des clips restent à l'équipe). Opérations : les plus récentes, et toutes celles en cours
// quel que soit leur âge (l'équipe traite chaque demande, l'agence voit son crédit en attente). Historique d'un clip :
// envoyé à part, à l'équipe seulement (GET /api/clips/[id]/history), le même que celui que l'état envoyait. Clips de
// l'équipe : l'état n'en envoie que les compteurs et ceux des recours et des retraits à risque ; ses listes arrivent page par
// page (GET /api/admin/clips ; requêtes et pages : tests/clip-pages-db.test.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "../../lib/server/db";
import { newId } from "../../lib/server/ids";
import { admin, campaignBody, fails, liveCampaign, ok, signup, state, submitClip, teamClip, txOf, verifiedClipper } from "./actors";
import { client, withTestDb } from "./harness";

withTestDb("cb-routes-state-");

const keys = (o: object) => Object.keys(o).sort();
const CLIPPER_CAMPAIGN = ["id", "ownerId", "title", "brand", "category", "rate", "budget", "spent", "minPayout", "maxPayout", "capScope", "status", "top", "emoji", "gradient", "platforms", "rules", "image", "createdAt", "clippers"].sort();
const PUBLIC_USER = ["id", "role", "name", "country", "status", "level", "joined", "handle", "avatar", "verified"].sort();
const PUBLIC_AGENCY = ["id", "name", "country", "bio", "joined", "avatar", "cover", "verified"].sort();
const PUBLIC_CAMPAIGN = ["id", "title", "brand", "category", "rate", "budget", "spent", "minPayout", "maxPayout", "emoji", "gradient", "image", "top", "platforms", "createdAt"].sort();
const ADMIN_CLIP = ["riskScore", "riskFlags", "duplicateOf", "ownership", "ownershipNote", "ownershipCheckedAt", "ownershipToConfirm"];
const ADMIN_ONLY = ["payments", "tracking", "serverErrors", "accounting"];

type Row = { id: string; userId?: string; ownerId?: string | null; status?: string; campaign?: string };
const ids = (rows: Row[]) => rows.map((r) => r.id).sort();

test("état de chaque rôle : ses données seulement, sans champ réservé à un autre rôle", async () => {
  const team = await admin(), agency = await signup("agence"), rival = await signup("agence");
  const live = await liveCampaign(agency, team, { platforms: ["TikTok"], minPayout: 500 });
  const rivalLive = await liveCampaign(rival, team, { platforms: ["TikTok"] });
  const rivalPending = ok(await rival("POST", "/api/campaigns", campaignBody()), "campagne en attente").data.id as string;
  const clipper = await verifiedClipper(["TikTok"]), other = await verifiedClipper(["TikTok"]);
  const [mine] = await submitClip(clipper, live, ["TikTok"]);
  const [theirs] = await submitClip(other, rivalLive, ["TikTok"]);

  // Clipper : campagnes ouvertes aux clippers, sans leur financement ; lui seul parmi les utilisateurs ; ses clips sans
  // les champs de contrôle ; ses opérations ; les agences par leur profil public ; rien de l'équipe.
  const c = await state(clipper);
  assert.ok([live, rivalLive].every((id) => c.campaigns.some((x: Row) => x.id === id)) && !c.campaigns.some((x: Row) => x.id === rivalPending));
  for (const x of c.campaigns) assert.deepEqual(keys(x), CLIPPER_CAMPAIGN, `campagne ${x.id}`);
  assert.deepEqual(ids(c.users), [clipper.id]);
  assert.deepEqual(ids(c.publications), [mine]);
  for (const p of c.publications) assert.ok(ADMIN_CLIP.every((k) => !(k in p)) && !("history" in p), "clip sans champ de contrôle");
  assert.ok(c.transactions.every((t: Row) => t.userId === clipper.id));
  assert.deepEqual(ids(c.agencies), [agency.id, rival.id].sort());
  for (const a of c.agencies) assert.deepEqual(keys(a), PUBLIC_AGENCY);
  assert.ok(ADMIN_ONLY.every((k) => !(k in c)), "rien de l'équipe");
  assert.deepEqual(c.activity, []);

  // Agence : ses campagnes ; les clips reçus sur elles, sans champ de contrôle ; l'auteur par son profil public ; ses
  // opérations ; aucun recours, aucun classement ni parrainage.
  const a = await state(agency);
  assert.ok(a.campaigns.length > 0 && a.campaigns.every((x: Row) => x.ownerId === agency.id));
  assert.deepEqual(ids(a.publications), [mine]);
  for (const p of a.publications) assert.ok(ADMIN_CLIP.every((k) => !(k in p)) && !("history" in p), "clip sans champ de contrôle");
  assert.deepEqual(ids(a.users), [agency.id, clipper.id].sort());
  assert.deepEqual(keys(a.users.find((u: Row) => u.id === clipper.id)), PUBLIC_USER, "auteur du clip : profil public");
  assert.ok(a.transactions.length > 0 && a.transactions.every((t: Row) => t.userId === agency.id));
  assert.deepEqual(a.appeals, []);
  assert.ok(["leaderboard", "referral", "lessons", "tracking", "serverErrors", "accounting"].every((k) => !(k in a)));

  // Équipe : tout, champs de contrôle compris (l'historique jour par jour est envoyé à part). Ses clips : les compteurs de
  // tous (clipCounts) et de chaque campagne (clipStats), et ceux des recours et des retraits à risque, ici aucun ; ses listes
  // arrivent page par page, avec les mêmes champs (GET /api/admin/clips).
  const t = await state(team);
  assert.deepEqual(t.publications, []);
  const page = ok(await team("GET", "/api/admin/clips"), "clips de l'équipe").data;
  assert.ok([mine, theirs].every((id) => page.items.some((p: Row) => p.id === id)));
  for (const p of page.items) assert.ok(ADMIN_CLIP.every((k) => k in p) && !("history" in p));
  const { under, ...counts } = t.clipCounts;
  assert.deepEqual(counts, page.counts);
  // Sous le seuil : clips en attente dont les vues ne paient pas encore le minimum de leur campagne (le mien, campagne à
  // 500 DA minimum ; pas l'autre, campagne sans minimum).
  assert.equal(under, 1, "clips en attente sous le seuil de paiement");
  assert.deepEqual(t.campaigns.find((x: Row) => x.id === live).clipStats, { total: 1, pending: 1, views: 0 });
  assert.ok(t.campaigns.every((x: { clipStats?: object }) => x.clipStats), "compteurs de chaque campagne");
  assert.ok(!("clipCounts" in c) && !("clipCounts" in a) && !c.campaigns.some((x: object) => "clipStats" in x) && !a.campaigns.some((x: object) => "clipStats" in x), "compteurs réservés à l'équipe");
  assert.ok(ADMIN_ONLY.every((k) => k in t));
  assert.ok(t.users.every((u: { email?: string }) => typeof u.email === "string"));

  // Visiteur : campagnes actives par leurs champs publics.
  const v = ok(await client({ ip: "203.0.113.95" })("GET", "/api/state"), "état public").data;
  assert.equal(v.user, null);
  assert.ok(v.public.campaigns.some((x: Row) => x.id === live) && !v.public.campaigns.some((x: Row) => x.id === rivalPending));
  for (const x of v.public.campaigns) assert.deepEqual(keys(x), PUBLIC_CAMPAIGN);
});

test("clips de l'équipe page par page : équipe seulement, paramètres contrôlés, clips demandés par leur identifiant", async () => {
  const team = await admin(), agency = await signup("agence");
  const live = await liveCampaign(agency, team, { platforms: ["TikTok", "Instagram"] });
  const clipper = await verifiedClipper(["TikTok", "Instagram"]);
  const [tiktok, instagram] = await submitClip(clipper, live, ["TikTok", "Instagram"]);
  for (const who of [client({ ip: "203.0.113.96" }), clipper, agency]) {
    const r = await who("GET", "/api/admin/clips");
    assert.ok(r.status === 401 || r.status === 403, `accès refusé : ${r.status}`);
  }
  fails(await team("GET", "/api/admin/clips?status=Payée"), 400, "Statut invalide");
  fails(await team("GET", "/api/admin/clips?sort=vues"), 400, "Tri invalide");
  fails(await team("GET", "/api/admin/clips?page=-1"), 400, "Page invalide");
  fails(await team("GET", "/api/admin/clips?page=1.5"), 400, "Page invalide");
  fails(await team("GET", "/api/admin/clips?ids=,,"), 400, "Clips invalides");
  fails(await team("GET", `/api/admin/clips?ids=${Array.from({ length: 51 }, (_, i) => `c${i}`).join(",")}`), 400, "Trop de clips demandés (50 au plus)");
  // Clips d'un clipper, d'une campagne, ou par leur identifiant (l'autre plateforme du même envoi suit dans related).
  const mine = ok(await team("GET", `/api/admin/clips?user=${clipper.id}&status=${encodeURIComponent("En attente")}`), "clips du clipper").data;
  assert.deepEqual([ids(mine.items), mine.total, mine.page, mine.pageSize], [[tiktok, instagram].sort(), 2, 0, 50]);
  assert.deepEqual(mine.counts, { pending: 2, validated: 0, refused: 0, total: 2, views: 0 });
  assert.equal(ok(await team("GET", `/api/admin/clips?campaign=${live}&sort=risk`), "clips de la campagne").data.total, 2);
  const one = ok(await team("GET", `/api/admin/clips?ids=${tiktok},inconnu`), "clip par son identifiant").data;
  assert.deepEqual([ids(one.items), ids(one.related)], [[tiktok], [instagram]]);
  assert.equal((await teamClip(team, "inconnu")), undefined);
});

test("opérations : les plus récentes, et toutes celles en cours quel que soit leur âge", async () => {
  const team = await admin(), agency = await signup("agence");
  // Deux recharges annoncées par virement, restées en cours (il y a 90 et 60 jours), puis 600 opérations plus récentes
  // (insérées en base) : elles sont plus anciennes que les 200 dernières de l'agence et les 500 dernières de l'équipe.
  const older = ok(await agency("POST", "/api/credit", { amount: 20_000, method: "virement bancaire" }), "recharge annoncée").data.ref as string;
  const old = ok(await agency("POST", "/api/credit", { amount: 30_000, method: "virement bancaire" }), "recharge annoncée").data.ref as string;
  const db = await getDb(), T = schema.transactions;
  await db.update(T).set({ createdAt: new Date(Date.now() - 90 * 86_400_000) }).where(eq(T.ref, older));
  await db.update(T).set({ createdAt: new Date(Date.now() - 60 * 86_400_000) }).where(eq(T.ref, old));
  await db.insert(T).values(Array.from({ length: 600 }, (_, i) => ({
    id: newId(), ref: `T-ESSAI-${i}`, userId: agency.id, type: "recharge" as const, label: "Recharge par virement", amount: 10_000, status: "Validé" as const,
    method: "virement bancaire", createdAt: new Date(Date.now() - (600 - i) * 60_000),
  })));

  type Op = { ref: string; status: string };
  const a = await state(agency);
  assert.equal(a.transactions.length, 202, "200 plus récentes et les deux recharges en cours");
  // Plus récentes d'abord : les recharges en cours, les plus anciennes, en dernier.
  assert.deepEqual(a.transactions.slice(-2).map((t: Op) => [t.ref, t.status]), [[old, "En cours"], [older, "En cours"]]);
  const s = await state(team);
  assert.equal(s.transactions.length, 502);
  // L'équipe confirme la plus ancienne comme toute recharge en attente ; réglée, elle n'est plus qu'une ancienne opération.
  const pending = await txOf(team, agency.id, "recharge", older);
  ok(await team("POST", `/api/transactions/${pending.id}/review`, { approve: true, expectedAmount: 20_000 }), "recharge confirmée");
  const after = await state(agency);
  assert.equal(after.transactions.length, 201);
  assert.deepEqual(after.transactions.at(-1).ref, old);
});

test("historique d'un clip : à l'équipe seulement, jour par jour sur 14 jours avec le gain de chaque jour", async () => {
  const team = await admin(), agency = await signup("agence");
  const live = await liveCampaign(agency, team, { platforms: ["TikTok"] });
  const clipper = await verifiedClipper(["TikTok"]);
  const [id] = await submitClip(clipper, live, ["TikTok"]);
  // Relevés des jours passés (insérés en base) puis relevé d'aujourd'hui par l'équipe.
  const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  const db = await getDb();
  await db.update(schema.publications).set({ createdAt: new Date(Date.now() - 20 * 86_400_000) }).where(eq(schema.publications.id, id));
  await db.insert(schema.viewSnapshots).values([
    { publicationId: id, day: day(16), views: 500, likes: 20 },
    { publicationId: id, day: day(12), views: 1_000, likes: 40 },
    { publicationId: id, day: day(2), views: 4_000, likes: 150 },
  ]);
  ok(await team("POST", `/api/clips/${id}/views`, { views: 6_000, likes: 200 }), "relevé d'aujourd'hui");

  // Gain d'un jour : vues gagnées depuis le relevé précédent, réparties sur les jours écoulés (dailyGains) ; le relevé
  // d'il y a 16 jours, hors des 14 jours, sert au gain du premier jour montré.
  const r = ok(await team("GET", `/api/clips/${id}/history`), "historique").data;
  assert.deepEqual(r.history, [
    { day: day(12), views: 1_000, likes: 40, gain: 125 },
    { day: day(2), views: 4_000, likes: 150, gain: 300 },
    { day: day(0), views: 6_000, likes: 200, gain: 1_000 },
  ]);
  fails(await clipper("GET", `/api/clips/${id}/history`), 403);
  fails(await agency("GET", `/api/clips/${id}/history`), 403);
  fails(await client({ ip: "203.0.113.96" })("GET", `/api/clips/${id}/history`), 401);
  fails(await team("GET", "/api/clips/inconnu/history"), 404, "Clip introuvable");
});
