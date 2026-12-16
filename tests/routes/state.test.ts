// Données envoyées par GET /api/state à chaque rôle : ses données seulement, sans champ réservé à un autre rôle (un
// clipper ne voit ni la commission ni le montant réservé d'une campagne, une agence ne voit des clippers que leur profil
// public, les champs de contrôle des clips restent à l'équipe). Opérations : les plus récentes d'un compte, et toutes
// celles en cours quel que soit leur âge (l'agence voit son crédit en attente) ; l'équipe reçoit celles en cours (sa file à
// traiter), son historique arrive page par page (GET /api/admin/transactions). Historique d'un clip :
// envoyé à part, à l'équipe seulement (GET /api/clips/[id]/history), le même que celui que l'état envoyait. Clips de
// l'équipe : l'état n'en envoie que les compteurs et ceux des recours et des retraits à risque ; ses listes arrivent page par
// page (GET /api/admin/clips ; requêtes et pages : tests/clip-pages-db.test.ts). Comptes de l'équipe : leurs compteurs, les
// agences, l'équipe et les comptes que ses autres données nomment ; les autres arrivent page par page (GET /api/admin/users)
// ou avec les pages de clips (leurs auteurs). Clips reçus par une agence : l'état n'en envoie que les compteurs de chaque
// campagne ; ils arrivent page par page (GET /api/agency/clips), ceux de ses campagnes seulement.
import assert from "node:assert/strict";
import { test } from "node:test";
import { and, eq, ne, sql } from "drizzle-orm";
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

  // Agence : ses campagnes, avec les compteurs de leurs clips (clipStats) ; aucun clip dans l'état : les clips reçus sur
  // ses campagnes arrivent page par page (GET /api/agency/clips), sans champ de contrôle, l'auteur par son profil public,
  // jamais ceux d'une autre agence (par leur identifiant ou leur campagne) ; ses opérations ; aucun recours, aucun
  // classement ni parrainage.
  const a = await state(agency);
  assert.ok(a.campaigns.length > 0 && a.campaigns.every((x: Row) => x.ownerId === agency.id));
  assert.deepEqual(a.publications, []);
  assert.deepEqual(a.campaigns.find((x: Row) => x.id === live).clipStats, { total: 1, pending: 1, validated: 0, refused: 0, views: 0 });
  assert.deepEqual(ids(a.users), [agency.id]);
  const received = ok(await agency("GET", "/api/agency/clips"), "clips reçus").data;
  assert.deepEqual([received.total, ids(received.items)], [1, [mine]]);
  for (const p of received.items) assert.ok(ADMIN_CLIP.every((k) => !(k in p)) && !("history" in p), "clip sans champ de contrôle");
  assert.deepEqual(ids(received.users), [clipper.id]);
  assert.deepEqual(keys(received.users[0]), PUBLIC_USER, "auteur du clip : profil public");
  assert.deepEqual(ok(await agency("GET", `/api/agency/clips?ids=${theirs},${mine}`), "clips par identifiant").data.items.map((p: Row) => p.id), [mine]);
  assert.equal(ok(await agency("GET", `/api/agency/clips?campaign=${rivalLive}`), "campagne d'une autre agence").data.total, 0);
  fails(await agency("GET", "/api/agency/clips?status=Toutes"), 400, "Statut invalide");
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
  assert.deepEqual(t.campaigns.find((x: Row) => x.id === live).clipStats, { total: 1, pending: 1, validated: 0, refused: 0, views: 0 });
  assert.ok(t.campaigns.every((x: { clipStats?: object }) => x.clipStats), "compteurs de chaque campagne");
  // Compteurs de tous les clips : à l'équipe seulement ; ceux de chaque campagne : à l'équipe et à l'agence (les siennes).
  assert.ok(!("clipCounts" in c) && !("clipCounts" in a) && !c.campaigns.some((x: object) => "clipStats" in x), "compteurs réservés à l'équipe");
  assert.ok(a.campaigns.every((x: { clipStats?: object }) => x.clipStats), "compteurs de chaque campagne de l'agence");
  assert.ok(ADMIN_ONLY.every((k) => k in t));
  assert.ok(t.users.every((u: { email?: string }) => typeof u.email === "string"));
  // Ses comptes : toutes les agences et l'équipe, et ceux que ses données nomment (opérations, recours, clips) ; pas les
  // clippers sans opération ni recours, dont la liste arrive page par page et que les pages de clips apportent (auteurs,
  // profil complet et comptes sociaux).
  const teamIds = new Set(t.users.map((u: Row) => u.id));
  assert.ok([team.id, agency.id, rival.id].every((id) => teamIds.has(id)), "agences et équipe");
  assert.ok(![clipper.id, other.id].some((id) => teamIds.has(id)), "clippers sans opération : page par page");
  const named = [...t.transactions.map((x: Row) => x.userId), ...t.appeals.map((x: Row) => x.userId), ...t.publications.map((x: Row) => x.userId)];
  assert.ok(named.every((id) => teamIds.has(id)), "comptes nommés par l'état");
  for (const who of [clipper, other]) {
    const u = page.users.find((x: Row) => x.id === who.id);
    assert.ok(u && typeof u.email === "string" && u.socialAccounts.length === 1, `auteur d'un clip de la page : ${who.id}`);
  }
  // Compteurs des comptes : les totaux de leurs pages ; aucune suppression demandée ici (voir deletion.test.ts). Examen
  // des clippers : tous viennent de s'inscrire, en attente d'examen (voir clipper-verification.test.ts).
  const total = async (query: string) => ok(await team("GET", `/api/admin/users?${query}`), `comptes ${query}`).data.total as number;
  const review = async (status: string) => total(`verification=${status}`);
  assert.deepEqual(t.userCounts, {
    total: await total(""), clippers: await total("role=clipper"), agencies: await total("role=agence"), admins: await total("role=admin"),
    suspendedClippers: await total("role=clipper&status=Suspendu"), deletionRequests: 0,
    clipperReviews: { pending: await review("pending"), reviewing: await review("reviewing"), info: await review("info"), verified: await review("verified"), rejected: await review("rejected") },
  });
  assert.ok(t.userCounts.clippers >= 2 && t.userCounts.agencies >= 2);
  assert.equal(t.userCounts.clipperReviews.pending, t.userCounts.clippers, "nouveaux clippers en attente d'examen");
  assert.ok(!("userCounts" in c) && !("userCounts" in a), "compteurs réservés à l'équipe");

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

type Account = Row & { role: string; name: string; email: string; referredBy: string | null; referrals?: number; socialAccounts?: { platform: string }[] };

test("comptes de l'équipe page par page : équipe seulement, filtres, recherche, comptes demandés par leur identifiant", async () => {
  const team = await admin(), agency = await signup("agence"), sponsor = await signup("clipper");
  const referee = await verifiedClipper(["TikTok"], { ref: (await state(sponsor)).referral.code });
  const banned = await signup("clipper");
  ok(await team("PATCH", `/api/admin/users/${banned.id}`, { status: "Suspendu", reason: "Fraude aux vues" }), "clipper suspendu");
  for (const who of [client({ ip: "203.0.113.97" }), sponsor, agency]) {
    const r = await who("GET", "/api/admin/users");
    assert.ok(r.status === 401 || r.status === 403, `accès refusé : ${r.status}`);
  }
  fails(await team("GET", "/api/admin/users?role=chef"), 400, "Rôle invalide");
  fails(await team("GET", "/api/admin/users?status=Banni"), 400, "Statut invalide");
  fails(await team("GET", "/api/admin/users?page=-1"), 400, "Page invalide");
  fails(await team("GET", "/api/admin/users?ids=,,"), 400, "Comptes invalides");
  fails(await team("GET", `/api/admin/users?ids=${Array.from({ length: 51 }, (_, i) => `u${i}`).join(",")}`), 400, "Trop de comptes demandés (50 au plus)");
  fails(await team("GET", `/api/admin/users?q=${"a".repeat(101)}`), 400, "Recherche trop longue (100 caractères maximum)");
  fails(await team("GET", `/api/admin/users?countries=${Array.from({ length: 31 }, (_, i) => `Pays${i}`).join(",")}`), 400, "Pays invalides");

  const list = async (query: string) => ok(await team("GET", `/api/admin/users?${query}`), `comptes ${query}`).data;
  // Recherche dans le nom, l'email et le pays, sans tenir compte des majuscules ; % et _ cherchés tels quels (pas des jokers).
  const found = await list(`q=${encodeURIComponent(banned.email.toUpperCase())}`);
  assert.deepEqual([ids(found.items), found.total, found.page, found.pageSize], [[banned.id], 1, 0, 50]);
  for (const q of ["%", "_"]) assert.equal((await list(`q=${encodeURIComponent(q)}`)).total, 0, `« ${q} » cherché tel quel`);
  // Rôle et statut.
  const suspended = await list("role=clipper&status=Suspendu");
  assert.ok(suspended.items.some((u: Account) => u.id === banned.id));
  assert.ok(suspended.items.every((u: Account) => u.role === "clipper" && u.status === "Suspendu"));
  // Pays : « algeria » (nom anglais) ne figure dans aucun compte ; countries ajoute les pays dont le nom traduit dans la
  // langue de l'interface contient la recherche.
  assert.equal((await list("q=algeria&role=agence")).total, 0);
  assert.ok((await list(`q=algeria&role=agence&countries=${encodeURIComponent("Algérie")}`)).items.some((u: Account) => u.id === agency.id));

  // Par identifiant : le filleul, son parrain dans related ; le parrain compte un filleul ; profil complet, comptes sociaux
  // et filleuls pour un clipper seulement.
  const one = await list(`ids=${referee.id},inconnu`);
  assert.deepEqual([ids(one.items), ids(one.related), one.total], [[referee.id], [sponsor.id], 1]);
  assert.equal(one.items[0].referredBy, sponsor.id);
  assert.deepEqual(one.items[0].socialAccounts.map((s: { platform: string }) => s.platform), ["TikTok"]);
  const byId = new Map<string, Account>((await list(`ids=${sponsor.id},${agency.id}`)).items.map((u: Account) => [u.id, u]));
  assert.deepEqual([byId.get(sponsor.id)?.referrals, byId.get(sponsor.id)?.email], [1, sponsor.email]);
  assert.ok(byId.get(agency.id) && !("referrals" in byId.get(agency.id)!) && !("socialAccounts" in byId.get(agency.id)!));

  // Pages de 50, du plus récent au plus ancien ; une page au-delà de la dernière donne la dernière.
  await (await getDb()).insert(schema.users).values(Array.from({ length: 55 }, (_, i) => ({
    id: newId(), role: "clipper" as const, email: `lot${i}-${newId(6)}@test.dz`, name: `Lot pagination ${i}`, passwordHash: "x",
    createdAt: new Date(Date.now() - (55 - i) * 60_000),
  })));
  const first = await list("q=Lot%20pagination"), last = await list("q=Lot%20pagination&page=9");
  assert.deepEqual([first.items.length, first.total, first.page, first.items[0].name], [50, 55, 0, "Lot pagination 54"]);
  assert.deepEqual([last.page, last.items.map((u: Account) => u.name)], [1, [4, 3, 2, 1, 0].map((i) => `Lot pagination ${i}`)]);
});

test("opérations : les plus récentes et toutes celles en cours d'un compte ; l'équipe : celles en cours, et son historique page par page", async () => {
  const team = await admin(), agency = await signup("agence");
  // Deux recharges annoncées par virement, restées en cours (il y a 90 et 60 jours), puis 600 opérations plus récentes
  // (insérées en base) : elles sont plus anciennes que les 200 dernières de l'agence.
  const older = ok(await agency("POST", "/api/credit", { amount: 20_000, method: "virement bancaire" }), "recharge annoncée").data.ref as string;
  const old = ok(await agency("POST", "/api/credit", { amount: 30_000, method: "virement bancaire" }), "recharge annoncée").data.ref as string;
  const db = await getDb(), T = schema.transactions;
  await db.update(T).set({ createdAt: new Date(Date.now() - 90 * 86_400_000) }).where(eq(T.ref, older));
  await db.update(T).set({ createdAt: new Date(Date.now() - 60 * 86_400_000) }).where(eq(T.ref, old));
  await db.insert(T).values(Array.from({ length: 600 }, (_, i) => ({
    id: newId(), ref: `T-ESSAI-${i}`, userId: agency.id, type: "recharge" as const, label: "Recharge par virement", amount: 10_000, status: "Validé" as const,
    method: "virement bancaire", createdAt: new Date(Date.now() - (600 - i) * 60_000),
  })));

  type Op = { id: string; ref: string; status: string; type: string; userId: string; document: string | null };
  const a = await state(agency);
  assert.equal(a.transactions.length, 202, "200 plus récentes et les deux recharges en cours");
  // Plus récentes d'abord : les recharges en cours, les plus anciennes, en dernier.
  assert.deepEqual(a.transactions.slice(-2).map((t: Op) => [t.ref, t.status]), [[old, "En cours"], [older, "En cours"]]);
  // Équipe : toutes les opérations en cours (sa file à traiter, quel que soit leur âge), et elles seules.
  const s = await state(team);
  const [queued] = await db.select({ n: sql<string>`count(*)` }).from(T).where(and(ne(T.type, "gain"), eq(T.status, "En cours")));
  assert.equal(s.transactions.length, Number(queued.n));
  assert.ok(s.transactions.every((t: Op) => t.status === "En cours" && t.type !== "gain"));
  assert.deepEqual(s.transactions.filter((t: Op) => t.userId === agency.id).map((t: Op) => t.ref), [old, older]);

  // Son historique page par page : les opérations en cours d'abord, puis les plus récentes ; 50 par page, avec leurs titulaires.
  const list = async (query: string) => ok(await team("GET", `/api/admin/transactions?${query}`), `opérations ${query}`).data;
  const first = await list(`type=recharge&user=${agency.id}`);
  assert.deepEqual([first.total, first.page, first.pageSize, first.items.length, first.type, first.at], [602, 0, 50, 50, "recharge", null]);
  assert.deepEqual(first.items.slice(0, 3).map((t: Op) => t.ref), [old, older, "T-ESSAI-599"]);
  assert.deepEqual(first.users.map((u: { id: string; email: string }) => [u.id, u.email]), [[agency.id, agency.email]]);
  const last = await list(`type=recharge&user=${agency.id}&page=99`);
  assert.deepEqual([last.page, last.items.map((t: Op) => t.ref)], [12, ["T-ESSAI-1", "T-ESSAI-0"]]);
  // Opération visée par un lien (at) : la page de sa liste qui la contient, et son type quand il n'est pas donné.
  const [essay] = await db.select({ id: T.id }).from(T).where(eq(T.ref, "T-ESSAI-0"));
  const at = await list(`user=${agency.id}&at=${essay.id}`);
  assert.deepEqual([at.type, at.page, at.at, at.items.at(-1).ref], ["recharge", 12, essay.id, "T-ESSAI-0"]);
  const elsewhere = await list(`type=retrait&user=${agency.id}&at=${essay.id}`);
  assert.deepEqual([elsewhere.at, elsewhere.page, elsewhere.total], [null, 0, 0]);
  fails(await team("GET", "/api/admin/transactions?type=gain"), 400, "Type de transaction invalide");
  fails(await team("GET", "/api/admin/transactions?page=-1"), 400, "Page invalide");
  fails(await team("GET", `/api/admin/transactions?ids=${Array.from({ length: 51 }, (_, i) => `t${i}`).join(",")}`), 400, "Trop de transactions demandées (50 au plus)");
  fails(await agency("GET", "/api/admin/transactions"), 403);
  fails(await client({ ip: "203.0.113.96" })("GET", "/api/admin/transactions"), 401);

  // L'équipe confirme la plus ancienne comme toute recharge en attente ; réglée, elle quitte la file de l'équipe et
  // n'est plus qu'une ancienne opération, la dernière de l'historique, avec sa facture.
  const pending = await txOf(team, agency.id, "recharge", older);
  ok(await team("POST", `/api/transactions/${pending.id}/review`, { approve: true, expectedAmount: 20_000 }), "recharge confirmée");
  const after = await state(agency);
  assert.equal(after.transactions.length, 201);
  assert.deepEqual(after.transactions.at(-1).ref, old);
  assert.deepEqual((await state(team)).transactions.filter((t: Op) => t.userId === agency.id).map((t: Op) => t.ref), [old]);
  const byId = (await list(`ids=${pending.id}`)).items;
  assert.deepEqual(byId.map((t: Op) => [t.ref, t.status]), [[older, "Validé"]]);
  assert.match(byId[0].document ?? "", /^[A-Z]{3}-\d{4}-\d{5}$/);
  const moved = await list(`user=${agency.id}&at=${pending.id}`);
  assert.deepEqual([moved.page, moved.at, moved.items.at(-1).ref], [12, pending.id, older]);

  // Notification de l'équipe antérieure aux liens (sans lien enregistré) : la recharge qu'elle cite, traitée, est lue en
  // base pour son lien vers sa ligne de Paiements.
  const N = schema.notifications;
  await db.update(N).set({ link: null }).where(and(eq(N.userId, team.id), sql`${N.text} like ${`% (réf. ${older}).`}`));
  const note = (await state(team)).notifications.find((n: { text: string }) => n.text.endsWith(`(réf. ${older}).`));
  assert.equal(note?.link, `#/admin/retraits/${pending.id}`);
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
