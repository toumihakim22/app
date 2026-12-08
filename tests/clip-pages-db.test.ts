// Clips de l'équipe page par page (services/clip-pages.ts ; audit final, constat C3) sur une base PGlite neuve :
// - GET /api/admin/clips : filtres (statut, clipper, campagne), tris (récents, risque), compteurs de la portée, page
//   au-delà de la dernière, clips demandés par identifiant, autres plateformes des envois (related) ;
// - /api/state de l'équipe : compteurs des clips (sous le seuil compris, sans débordement des grands nombres de vues),
//   clipStats de chaque campagne, et seulement les clips des recours et des retraits à risque (avec leurs envois).
// Clips reçus par une agence page par page (GET /api/agency/clips) : ceux de ses campagnes seulement (identifiants et
// autres plateformes des envois compris), sans champ de contrôle, auteurs par leur profil public ; son état n'a plus que
// leurs compteurs par campagne (clipStats) et le budget consommé par jour sur ses clips.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { getDb, schema } from "../lib/server/db";
import { newId } from "../lib/server/ids";
import { adminClipPage, agencyClipPage, CLIP_PAGE_SIZE } from "../lib/server/services/clip-pages";
import { stateFor } from "../lib/server/services/state";
import { agencyClipListSchema, clipListSchema } from "../lib/server/validation";
import { addCampaign, addPublication, addUser, setEnv, tempPglite } from "./fixtures";

after(tempPglite("clipboost-clip-pages-"));
for (const k of ["DATABASE_URL", "VERCEL_ENV"]) delete process.env[k];
setEnv({ NODE_ENV: "test" });

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
type Item = { id: string; status: string; riskScore: number; userId: string; campaign: string; date: string };
const idsOf = (rows: { id: string }[]) => rows.map((r) => r.id);

test("clips de l'équipe page par page : filtres, tris, compteurs, dernière page, identifiants et autres plateformes des envois", async () => {
  const db = await getDb();
  const a = await addUser(db, "clipper"), b = await addUser(db, "clipper");
  const c1 = await addCampaign(db, { rate: 100, minPayout: 500 }), c2 = await addCampaign(db, { rate: 200, minPayout: 1_000 });
  // 120 clips de A sur c1, du plus récent (i = 0) au plus ancien : 60 en attente, 40 validés, 20 refusés ; scores 0 à 99.
  const statuses = ["En attente", "Validée", "Refusée"] as const;
  const made: { id: string; status: string; risk: number; views: number; at: number }[] = [];
  for (let i = 0; i < 120; i++) {
    const status = i < 60 ? statuses[0] : i < 100 ? statuses[1] : statuses[2], risk = (i * 37) % 100, views = 1_000 + i;
    const p = await addPublication(db, a.id, c1.id, { status, riskScore: risk, views, createdAt: minutesAgo(10 + i) });
    made.push({ id: p.id, status, risk, views, at: p.createdAt.getTime() });
  }
  // Un envoi sur trois plateformes (B, c2) : TikTok en attente, le plus récent de tous ; Instagram validé ; YouTube refusé.
  const lot = newId();
  const tk = await addPublication(db, b.id, c2.id, { batch: lot, status: "En attente", createdAt: minutesAgo(1) });
  const ig = await addPublication(db, b.id, c2.id, { batch: lot, platform: "Instagram", url: `https://www.instagram.com/reel/${lot}/`, status: "Validée", views: 9_000, createdAt: minutesAgo(500) });
  const yt = await addPublication(db, b.id, c2.id, { batch: lot, platform: "YouTube", url: `https://youtube.com/shorts/${lot.slice(0, 11)}`, status: "Refusée", createdAt: minutesAgo(501) });

  // Toutes, les plus récentes d'abord : 123 clips, 3 pages ; la première commence par le TikTok de l'envoi, dont les deux
  // autres plateformes (sur une autre page) arrivent dans related.
  const all = await adminClipPage({});
  assert.deepEqual([all.total, all.page, all.pageSize, all.items.length], [123, 0, CLIP_PAGE_SIZE, 50]);
  assert.equal(all.items[0].id, tk.id);
  assert.deepEqual(idsOf(all.items.slice(1)), made.slice(0, 49).map((p) => p.id));
  assert.deepEqual(idsOf(all.related).sort(), [ig.id, yt.id].sort());
  assert.deepEqual(all.counts, { pending: 61, validated: 41, refused: 21, total: 123, views: made.filter((p) => p.status === "Validée").reduce((s, p) => s + p.views, 0) + 9_000 });
  // Champs de l'équipe (risque, propriété), sans l'historique (envoyé à part).
  for (const p of all.items) assert.ok("riskScore" in p && "ownershipToConfirm" in p && !("history" in p));

  // En attente, page 2 (la dernière) : les 11 derniers ; une page au-delà donne la dernière.
  const last = await adminClipPage({ status: "En attente", page: 1 });
  assert.deepEqual([last.total, last.page, last.items.length], [61, 1, 11]);
  assert.ok((last.items as Item[]).every((p) => p.status === "En attente"));
  const beyond = await adminClipPage({ status: "En attente", page: 99 });
  assert.deepEqual([beyond.page, idsOf(beyond.items)], [1, idsOf(last.items)]);
  const empty = await adminClipPage({ status: "Refusée", user: a.id, campaign: c2.id });
  assert.deepEqual([empty.total, empty.page, empty.items.length], [0, 0, 0]);

  // Tri par risque : score décroissant, puis les plus récents (même ordre que le tri de la modération avant).
  const risky = await adminClipPage({ status: "Validée", sort: "risk" });
  const expected = [...made.filter((p) => p.status === "Validée"), { id: ig.id, status: "Validée", risk: 0, views: 9_000, at: ig.createdAt.getTime() }]
    .sort((x, y) => y.risk - x.risk || y.at - x.at).map((p) => p.id);
  assert.deepEqual(idsOf(risky.items), expected);

  // Clipper B, campagne c2 : leurs compteurs seulement.
  const ofB = await adminClipPage({ user: b.id });
  assert.deepEqual([ofB.total, idsOf(ofB.items)], [3, [tk.id, ig.id, yt.id]]);
  assert.deepEqual(ofB.counts, { pending: 1, validated: 1, refused: 1, total: 3, views: 9_000 });
  assert.deepEqual(ofB.related, [], "les autres plateformes de l'envoi sont déjà dans la page");
  const ofC1 = await adminClipPage({ campaign: c1.id, status: "Refusée" });
  assert.deepEqual([ofC1.total, ofC1.counts.total, ofC1.counts.refused], [20, 120, 20]);

  // Par identifiant (fiche ouverte par un lien) : ces clips seulement, quel que soit leur statut, inconnus ignorés.
  const byId = await adminClipPage({ ids: [yt.id, made[119].id, "inconnu"] });
  assert.deepEqual([byId.total, idsOf(byId.items)], [2, [made[119].id, yt.id]]);
  assert.deepEqual(idsOf(byId.related).sort(), [tk.id, ig.id].sort());
});

test("paramètres de GET /api/admin/clips : vides ignorés, identifiants dédoublonnés, valeurs refusées", () => {
  const given = (q: object) => Object.fromEntries(Object.entries(clipListSchema.parse(q)).filter(([, v]) => v !== undefined));
  assert.deepEqual(given({ status: "", sort: null, user: "", campaign: null, ids: null, page: "" }), {});
  assert.deepEqual(given({ status: "Validée", sort: "risk", page: "2" }), { status: "Validée", sort: "risk", page: 2 });
  assert.deepEqual(clipListSchema.parse({ ids: " a, b ,a,," }).ids, ["a", "b"]);
  const message = (q: object) => { const r = clipListSchema.safeParse(q); return r.success ? "" : r.error.issues[0].message; };
  assert.equal(message({ status: "Toutes" }), "Statut invalide");
  assert.equal(message({ sort: "views" }), "Tri invalide");
  assert.equal(message({ page: "-1" }), "Page invalide");
  assert.equal(message({ page: "1.5" }), "Page invalide");
  assert.equal(message({ ids: "," }), "Clips invalides");
  assert.equal(message({ ids: Array.from({ length: 51 }, (_, i) => `c${i}`).join(",") }), "Trop de clips demandés (50 au plus)");
  // Agence (GET /api/agency/clips) : mêmes règles, sans tri ni clipper (ignorés).
  assert.deepEqual(agencyClipListSchema.parse({ status: "Refusée", campaign: "c1", sort: "risk", user: "u1", page: "1" }), { status: "Refusée", campaign: "c1", page: 1 });
  assert.equal(agencyClipListSchema.safeParse({ status: "Toutes" }).error?.issues[0].message, "Statut invalide");
});

test("état de l'équipe : compteurs, clipStats des campagnes, et seulement les clips des recours et des retraits à risque", async () => {
  const db = await getDb();
  await db.delete(schema.publications);
  const team = await addUser(db, "admin"), waiting = await addUser(db, "clipper"), quiet = await addUser(db, "clipper"), appellant = await addUser(db, "clipper");
  const camp = await addCampaign(db, { rate: 100, minPayout: 500 }), other = await addCampaign(db, { rate: 100, minPayout: 500 });
  // Seuil de camp : 5 000 vues (vues × tarif < seuil × 1 000). 30 millions de vues × 100 dépasse un entier 32 bits.
  const under = await addPublication(db, quiet.id, camp.id, { views: 4_999 });
  await addPublication(db, quiet.id, camp.id, { views: 5_000 });
  await addPublication(db, quiet.id, other.id, { views: 30_000_000 });
  // Retrait en cours de « waiting » : ses clips validés à risque élevé (60 et plus) viennent avec l'état, avec les autres
  // plateformes de leur envoi ; pas son clip à 59, ni le clip à risque élevé d'un clipper sans retrait en cours.
  const lot = newId();
  const risky = await addPublication(db, waiting.id, camp.id, { status: "Validée", riskScore: 60, views: 20_000, batch: lot });
  const sibling = await addPublication(db, waiting.id, camp.id, { status: "Validée", riskScore: 10, views: 7_000, batch: lot, platform: "Instagram", url: `https://www.instagram.com/reel/${lot}/` });
  await addPublication(db, waiting.id, camp.id, { status: "Validée", riskScore: 59, views: 6_000 });
  await addPublication(db, quiet.id, other.id, { status: "Validée", riskScore: 90, views: 8_000 });
  await db.insert(schema.transactions).values({ id: newId(), ref: "T-PAGES01", userId: waiting.id, type: "retrait", label: "Retrait vers CCP", amount: -2_000, status: "En cours", method: "CCP" });
  await db.insert(schema.transactions).values({ id: newId(), ref: "T-PAGES02", userId: quiet.id, type: "retrait", label: "Retrait vers CCP", amount: -2_000, status: "Validé", method: "CCP" });
  // Recours d'un clip refusé.
  const refused = await addPublication(db, appellant.id, other.id, { status: "Refusée", reason: "Doublon d'un clip existant" });
  await db.insert(schema.appeals).values({ id: newId(), publicationId: refused.id, userId: appellant.id, message: "C'est bien ma vidéo.", proof: "" });

  const s = await stateFor(team);
  assert.deepEqual(idsOf(s.publications).sort(), [risky.id, sibling.id, refused.id].sort());
  assert.deepEqual(s.clipCounts, { pending: 3, validated: 4, refused: 1, total: 8, views: 41_000, under: 1 });
  assert.equal(under.views * camp.rate < camp.minPayout * 1_000, true);
  const stats = Object.fromEntries(s.campaigns.map((c) => [c.id, "clipStats" in c ? c.clipStats : null]));
  assert.deepEqual(stats[camp.id], { total: 5, pending: 2, validated: 3, refused: 0, views: 33_000 });
  assert.deepEqual(stats[other.id], { total: 3, pending: 1, validated: 1, refused: 1, views: 8_000 });

  // Clipper : inchangé (tous ses clips, sans compteurs ni clipStats).
  const mine = await stateFor(waiting);
  assert.equal(mine.publications.length, 3);
  assert.ok(!("clipCounts" in mine) && mine.campaigns.every((c) => !("clipStats" in c)));
});

test("clips reçus par une agence page par page : ses campagnes seulement, sans champ de contrôle ; son état n'a que leurs compteurs", async () => {
  const db = await getDb();
  await db.delete(schema.publications);
  const agency = await addUser(db, "agence"), rival = await addUser(db, "agence"), a = await addUser(db, "clipper"), b = await addUser(db, "clipper");
  const mine = await addCampaign(db, { ownerId: agency.id }), mine2 = await addCampaign(db, { ownerId: agency.id }), theirs = await addCampaign(db, { ownerId: rival.id });
  // 60 clips de A sur mine, du plus récent au plus ancien : 30 en attente, 20 validés, 10 refusés (risque élevé : un champ
  // de contrôle à ne pas envoyer). Un envoi de B sur mine2 (TikTok, le plus récent de tous ; Instagram, le plus ancien) ;
  // un clip de B chez rival, et une plateforme du même envoi rangée chez rival (portée des autres plateformes).
  const made: { id: string; views: number }[] = [];
  for (let i = 0; i < 60; i++) {
    const status = i < 30 ? "En attente" : i < 50 ? "Validée" : "Refusée";
    made.push(await addPublication(db, a.id, mine.id, { status, views: 1_000 + i, riskScore: 80, createdAt: minutesAgo(10 + i) }));
  }
  const lot = newId();
  const tk = await addPublication(db, b.id, mine2.id, { batch: lot, createdAt: minutesAgo(1) });
  const ig = await addPublication(db, b.id, mine2.id, { batch: lot, platform: "Instagram", url: `https://www.instagram.com/reel/${lot}/`, status: "Validée", views: 9_000, createdAt: minutesAgo(500) });
  const elsewhere = await addPublication(db, b.id, theirs.id, { status: "Validée", views: 50_000, createdAt: minutesAgo(2) });
  const leak = await addPublication(db, b.id, theirs.id, { batch: lot, platform: "YouTube", url: `https://youtube.com/shorts/${lot.slice(0, 11)}`, createdAt: minutesAgo(600) });
  // Gains du jour : un sur un clip de l'agence, un sur celui de rival.
  for (const [ref, p, amount] of [["T-AGPAGE1", ig, 900], ["T-AGPAGE2", elsewhere, 5_000]] as const) {
    await db.insert(schema.transactions).values({ id: newId(), ref, userId: b.id, type: "gain", label: "Gain", amount, status: "Validé", publicationId: p.id });
  }

  // Tous : 62 clips (pas ceux de rival), 2 pages ; la première commence par le TikTok de l'envoi, son Instagram (page 2)
  // arrive dans related, pas sa plateforme rangée chez rival.
  const all = await agencyClipPage(agency.id, {});
  assert.deepEqual([all.total, all.page, all.pageSize, all.items.length], [62, 0, CLIP_PAGE_SIZE, 50]);
  assert.equal(all.items[0].id, tk.id);
  assert.deepEqual(idsOf(all.items.slice(1)), idsOf(made.slice(0, 49)));
  assert.deepEqual(idsOf(all.related), [ig.id]);
  assert.deepEqual(all.counts, { pending: 31, validated: 21, refused: 10, total: 62, views: made.slice(30, 50).reduce((s, p) => s + p.views, 0) + 9_000 });
  for (const p of [...all.items, ...all.related]) assert.ok(!("riskScore" in p) && !("ownership" in p) && !("history" in p), "clip sans champ de contrôle");
  assert.deepEqual(idsOf(all.users).sort(), [a.id, b.id].sort());
  for (const u of all.users) assert.ok(!("email" in u) && !("credit" in u) && !("socialAccounts" in u), "auteur : profil public");

  // Page 2 (la dernière) : les 12 plus anciens ; le TikTok de l'envoi, sur la page 1, dans related. Au-delà : la dernière.
  const last = await agencyClipPage(agency.id, { page: 1 });
  assert.deepEqual([last.page, idsOf(last.items), idsOf(last.related)], [1, [...idsOf(made.slice(49)), ig.id], [tk.id]]);
  assert.equal((await agencyClipPage(agency.id, { page: 99 })).page, 1);

  // Statut, campagne (compteurs de la campagne) ; campagne d'une autre agence : rien.
  const refused = await agencyClipPage(agency.id, { status: "Refusée" });
  assert.deepEqual([refused.total, idsOf(refused.items)], [10, idsOf(made.slice(50))]);
  const ofMine2 = await agencyClipPage(agency.id, { campaign: mine2.id });
  assert.deepEqual([ofMine2.total, idsOf(ofMine2.items), ofMine2.related], [2, [tk.id, ig.id], []]);
  assert.deepEqual(ofMine2.counts, { pending: 1, validated: 1, refused: 0, total: 2, views: 9_000 });
  const foreign = await agencyClipPage(agency.id, { campaign: theirs.id });
  assert.deepEqual([foreign.total, foreign.items, foreign.related, foreign.users], [0, [], [], []]);

  // Par identifiant : ses clips seulement, celui de rival ignoré.
  const byId = await agencyClipPage(agency.id, { ids: [elsewhere.id, made[59].id, ig.id] });
  assert.deepEqual([byId.total, idsOf(byId.items), idsOf(byId.related)], [2, [made[59].id, ig.id], [tk.id]]);
  // Rival : ses deux clips, sans les autres plateformes de l'envoi rangées chez l'agence.
  const theirsPage = await agencyClipPage(rival.id, {});
  assert.deepEqual([theirsPage.total, idsOf(theirsPage.items), theirsPage.related], [2, [elsewhere.id, leak.id], []]);

  // État de l'agence : aucun clip ; les compteurs de chacune de ses campagnes ; aucun auteur de clip parmi les comptes ;
  // budget consommé du jour : le gain de son clip seulement.
  const s = await stateFor(agency);
  assert.deepEqual(s.publications, []);
  const stats = Object.fromEntries(s.campaigns.map((c) => [c.id, "clipStats" in c ? c.clipStats : null]));
  assert.deepEqual(stats, {
    [mine.id]: { total: 60, pending: 30, validated: 20, refused: 10, views: made.slice(30, 50).reduce((s, p) => s + p.views, 0) },
    [mine2.id]: { total: 2, pending: 1, validated: 1, refused: 0, views: 9_000 },
  });
  assert.deepEqual(idsOf(s.users), [agency.id]);
  assert.ok(!("clipCounts" in s));
  assert.equal(s.series.daily.at(-1), 900);
});
