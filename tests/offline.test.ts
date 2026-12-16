import assert from "node:assert/strict";
import { test } from "node:test";
import { offlineApi } from "../web/offline/server";
import { insertPublication, insertTransaction, insertUser, load, newId, newRef, save, STORAGE_FULL, STORAGE_KEY } from "../web/offline/db";
import { closeWeek } from "../web/offline/leaderboard";
import { OWNERSHIP_LEGACY_NOTE, OWNERSHIP_UNCONFIRMED, RISK_UNCONFIRMED, riskAcceptedText, utcDay, weekClosedText, weekKey, weekNumber, weekStart, WITHDRAWAL_FEE_TOO_HIGH, WITHDRAWAL_RISK_UNCONFIRMED } from "../lib/server/rules";
import { lessonBodyHtml, lessonText, movedOrder } from "../lib/server/academy";
import { BRAND_NAME, BRAND_SLUG } from "../lib/brand";
import { CLIPPER_ANSWER_CLOSED, CLIPPER_ONLY, CLIPPER_REASON_REQUIRED, CLIPPER_SAME_STATUS } from "../lib/server/clipper-review";
import { DEMO_CLIPPER_INFO } from "../lib/server/demo-clipper-review";
import { avoidWeekStart } from "./clock";

// Classement de la semaine en cours examiné sur les données d'exemple : jamais pendant ses premières heures (tests/clock.ts).
avoidWeekStart();

// API simulée de la version autonome (web/offline/), exécutée dans Node avec un localStorage en mémoire.
// quota : taille maximale d'une valeur enregistrée (simule un stockage plein), sans limite par défaut.
const storage = new Map<string, string>();
let quota = Infinity;
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (v.length > quota) throw new DOMException("Quota dépassé", "QuotaExceededError");
      storage.set(k, v);
    },
    removeItem: (k: string) => void storage.delete(k),
  },
});

async function call(method: string, path: string, body?: unknown) {
  const res = await offlineApi.fetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
}
const login = (email: string, password = "Loop2026") => call("POST", "/api/auth/login", { email, password });
const state = async () => (await call("GET", "/api/state")).data;
// Clips vus par l'équipe : l'état ne les envoie plus tous (audit final, constat C3 : leurs compteurs, et seuls les clips des
// recours et des retraits à risque) ; ses listes passent par GET /api/admin/clips, page par page. Tous les clips, du plus
// récent au plus ancien, ou un clip par son identifiant.
async function adminClips() {
  const first = await call("GET", "/api/admin/clips");
  assert.equal(first.status, 200);
  const all = [...first.data.items];
  for (let page = 1; all.length < first.data.total; page++) {
    const { items } = (await call("GET", `/api/admin/clips?page=${page}`)).data;
    if (!items.length) break;
    all.push(...items);
  }
  return all;
}
const adminClip = async (id: string) => (await call("GET", `/api/admin/clips?ids=${encodeURIComponent(id)}`)).data.items[0];
// Primes du classement versées à un clipper (gains sans clip) : en rétention ou déjà retirables selon le jour de la semaine
// (la semaine écoulée des données d'exemple est clôturée le lundi, la rétention dure 3 jours).
type Gain = { type: string; label: string; amount: number; availableAt: string | null };
const prizeSplit = (s: { transactions: Gain[] }) => {
  const prizes = s.transactions.filter((t) => t.type === "gain" && /^Prime classement · semaine \d+ \(\d+(er|e)\)$/.test(t.label));
  const held = prizes.filter((t) => Date.parse(t.availableAt!) > Date.now()).reduce((n, t) => n + t.amount, 0);
  return { held, free: prizes.reduce((n, t) => n + t.amount, 0) - held };
};
// Image PNG de 1 × 1 pixel (data URL valide, signature PNG).
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

test("données d'exemple, connexion et contrôle d'accès", async () => {
  const anon = await call("GET", "/api/state");
  assert.equal(anon.data.user, null);
  assert.equal(anon.data.public.campaigns.length, 4);
  assert.deepEqual(anon.data.public.oauth, ["google", "apple", "discord"]);
  assert.equal((await call("POST", "/api/withdrawals", { amount: 2000 })).status, 401);
  assert.deepEqual(await login("yacine@loop.demo", "faux"), { status: 400, data: { error: "Email ou mot de passe incorrect" } });
  assert.equal((await login("yacine@loop.demo")).status, 200);
  const s = (await call("GET", "/api/state")).data;
  const prize = prizeSplit(s);
  // Prime de parrainage de 1 000 DA (premier retrait de Karim, il y a 2 jours) : encore en rétention.
  assert.deepEqual([s.me.available, s.me.pending, s.me.earned], [3078 + prize.free, 7230 + 1000 + prize.held, 14308 + 1000 + prize.free + prize.held]);
  // Portefeuille : retraits versés et en cours (montants demandés) ; chaque dinar validé est quelque part.
  assert.equal(s.me.withdrawn + s.me.withdrawing, 14308 - 7230 - 3078);
  assert.equal(s.me.earned, s.me.pending + s.me.available + s.me.withdrawing + s.me.withdrawn);
  // Notifications d'exemple : chacune mène à un élément de l'espace Clipper qui existe.
  type Note = { text: string; link: string | null };
  const ids = new Set([...s.campaigns, ...s.publications, ...s.transactions].map((x: { id: string }) => x.id));
  assert.ok(s.notifications.length > 0);
  for (const n of s.notifications as Note[]) {
    const m = n.link?.match(/^#\/clipper\/(decouvrir|publications|portefeuille|messages)\/([0-9a-z]+)$/);
    assert.ok(m && ids.has(m[2]), `lien de « ${n.text} » : ${n.link}`);
  }
  // Nouveaux champs : badge, photos, langue, lot de publications.
  assert.equal(s.me.emailVerified, true);
  // Yacine : profil vérifié par l'équipe (lib/server/demo-clipper-review.ts), badge « Vérifié ».
  assert.deepEqual([s.me.verified, s.me.verification, s.me.avatar, s.me.locale, s.me.hasPassword, s.me.providers], [true, "verified", null, "fr", true, []]);
  const goal = s.publications.filter((p: { title: string }) => p.title === "But de la 89e en slow-motion");
  assert.deepEqual(goal.map((p: { platform: string }) => p.platform).sort(), ["Instagram", "TikTok"]);
  assert.ok(goal[0].batch && goal[0].batch === goal[1].batch);
  assert.match(s.campaigns[0].updatedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal((await call("PATCH", "/api/admin/settings", { maintenance: true })).status, 403);
  assert.ok(!JSON.stringify([...storage.values()]).includes("Loop2026"), "mot de passe en clair");
});

test("agences des campagnes : profil public pour les clippers, présentation modifiable par l'agence", async () => {
  type Agency = { id: string; name: string; bio: string };
  assert.equal((await login("yacine@loop.demo")).status, 200);
  let s = (await call("GET", "/api/state")).data;
  // Seules les agences des campagnes visibles (Hoggar Boissons n'a qu'une campagne en attente) ; aucune donnée privée.
  assert.deepEqual(s.agencies.map((a: Agency) => a.name), ["Djurdjura Médias", "Tassili Sport"]);
  for (const a of s.agencies) assert.deepEqual(Object.keys(a).sort(), ["avatar", "bio", "country", "cover", "id", "joined", "name", "verified"]);
  assert.deepEqual(s.agencies.map((a: { verified: boolean }) => a.verified), [true, false]);
  const tassili = s.agencies.find((a: Agency) => a.name === "Tassili Sport");
  assert.match(tassili.bio, /^Équipementier sportif algérien/);
  assert.ok(s.campaigns.filter((c: { ownerId: string | null }) => c.ownerId === tassili.id).length >= 2);
  assert.ok(s.campaigns.some((c: { ownerId: string | null }) => c.ownerId === null), "campagnes gérées par LOOP (organisateur : la marque)");
  assert.ok(!/agence@clipboost\.dz|Nassim|400000/.test(JSON.stringify(s.agencies)));

  const bio = "Équipementier sportif algérien. Nouveaux défis chaque semaine !";
  assert.equal((await login("agence@loop.demo")).status, 200);
  assert.equal((await call("PATCH", "/api/me", { bio: "x".repeat(301) })).status, 400);
  assert.equal((await call("PATCH", "/api/me", { bio: `  ${bio}  ` })).status, 200);
  const agency = (await call("GET", "/api/state")).data;
  assert.equal(agency.me.bio, bio);
  assert.deepEqual(agency.agencies, []);
  assert.equal((await login("yacine@loop.demo")).status, 200);
  s = (await call("GET", "/api/state")).data;
  assert.equal(s.agencies.find((a: Agency) => a.id === tassili.id).bio, bio);
});

test("inscription avec code, campagne financée, clip payé et retrait instantané", async () => {
  await call("POST", "/api/auth/logout");
  const signup = await call("POST", "/api/auth/signup", { role: "agence", name: "Atlas Média", contact: "Sara", email: "atlas@test.dz", country: "Algérie", password: "Atlas2026x", terms: true, adult: true });
  assert.match(signup.data.devCode, /^\d{6}$/);
  assert.deepEqual(await call("POST", "/api/auth/verify", { email: "atlas@test.dz", code: signup.data.devCode === "000000" ? "111111" : "000000" }), { status: 400, data: { error: "Code incorrect" } });
  assert.equal((await call("POST", "/api/auth/verify", { email: "atlas@test.dz", code: signup.data.devCode })).status, 200);
  const campaign = { title: "Défi Sahara", category: "Sport", rate: 150, budget: 200000, minPayout: 300, maxPayout: 20000, platforms: ["TikTok"], rules: [] };
  const { data: { id: campaignId } } = await call("POST", "/api/campaigns", campaign);
  const { data: { ref } } = await call("POST", "/api/credit", { amount: 250000, method: "virement bancaire" });
  assert.match(ref, /^T-[0-9A-Z]{8}$/);

  await login("admin@loop.demo", "AdminLoop2026");
  const recharge = (await call("GET", "/api/state")).data.transactions.find((t: { ref: string }) => t.ref === ref);
  // Confirmations de l'équipe contrôlées par le serveur : montant affiché obligatoire et égal à celui de l'opération…
  assert.deepEqual(await call("POST", `/api/transactions/${recharge.id}/review`, { approve: true }), { status: 400, data: { error: "Confirmez le montant de l'opération" } });
  assert.deepEqual(await call("POST", `/api/transactions/${recharge.id}/review`, { approve: true, expectedAmount: 25000 }),
    { status: 409, data: { error: "Le montant de cette opération est de 250 000 DA, et non 25 000 DA : vérifiez-la de nouveau" } });
  assert.equal((await call("POST", `/api/transactions/${recharge.id}/review`, { approve: true, expectedAmount: 250000 })).status, 200);
  // … et montant débité à l'agence à l'approbation (budget + commission), refusé s'il a changé depuis l'affichage.
  assert.deepEqual(await call("PATCH", `/api/campaigns/${campaignId}`, { status: "Active" }), { status: 400, data: { error: "Confirmez le montant débité à l'agence" } });
  assert.deepEqual(await call("PATCH", `/api/campaigns/${campaignId}`, { status: "Active", expectedCost: 200000 }),
    { status: 409, data: { error: "Le budget de cette campagne a changé pendant votre examen : 230 000 DA seront débités à l'agence, et non 200 000 DA. Vérifiez-la de nouveau" } });
  assert.equal((await call("PATCH", `/api/campaigns/${campaignId}`, { status: "Active", expectedCost: 230000 })).status, 200);
  const atlas = (await call("GET", "/api/state")).data.users.find((u: { email: string }) => u.email === "atlas@test.dz");
  assert.equal(atlas.credit, 250000 - 230000);

  await login("yacine@loop.demo");
  await call("POST", `/api/campaigns/${campaignId}/membership`, { joined: true });
  // Un lien TikTok qui nomme un autre compte que le compte vérifié du clipper est refusé.
  assert.deepEqual(await call("POST", "/api/clips", { campaignId, title: "Course dans les dunes", links: [{ platform: "TikTok", url: "https://www.tiktok.com/@x/video/7300000000000000001" }] }), { status: 400, data: { error: "Ce lien ne vient pas de votre compte TikTok vérifié (@yacine.clips)" } });
  const { data: { id: clipId } } = await call("POST", "/api/clips", { campaignId, title: "Course dans les dunes", links: [{ platform: "TikTok", url: "https://www.tiktok.com/@yacine.clips/video/7300000000000000001" }] });
  assert.equal((await call("POST", "/api/withdrawals", { amount: 2000, instant: true })).status, 201);

  await login("admin@loop.demo", "AdminLoop2026");
  await call("POST", `/api/clips/${clipId}/views`, { views: 45000 });
  await call("POST", `/api/clips/${clipId}/review`, { approve: true });
  const withdrawal = (await call("GET", "/api/state")).data.transactions.find((t: { type: string; fee: number }) => t.type === "retrait" && t.fee === 100);
  assert.equal((await call("POST", `/api/transactions/${withdrawal.id}/review`, { approve: true, expectedAmount: 2000 })).status, 200);

  await login("yacine@loop.demo");
  const s = (await call("GET", "/api/state")).data;
  assert.equal(s.publications.find((p: { id: string }) => p.id === clipId).paid, 6750);
  const prize = prizeSplit(s);
  assert.deepEqual([s.me.available, s.me.pending, s.me.earned], [3078 - 2000 + prize.free, 7230 + 1000 + 6750 + prize.held, 14308 + 1000 + 6750 + prize.free + prize.held]);
  assert.equal(s.me.withdrawn + s.me.withdrawing, 14308 - 7230 - 3078 + 2000, "retrait instantané versé : 2 000 DA, frais compris");
  assert.equal(s.me.earned, s.me.pending + s.me.available + s.me.withdrawing + s.me.withdrawn);
  assert.equal(s.notifications[0].text, "Votre retrait de 2 000 DA a été validé (1 900 DA versés après 100 DA de frais).");

  // Liens des notifications : chaque événement mène à l'élément concerné.
  const gain = s.transactions.find((t: { type: string; amount: number }) => t.type === "gain" && t.amount === 6750);
  assert.deepEqual(s.notifications.slice(0, 3).map((n: { link: string }) => n.link), [`#/clipper/portefeuille/${withdrawal.id}`, `#/clipper/portefeuille/${gain.id}`, `#/clipper/decouvrir/${campaignId}`]);
  const linkOf = (list: { text: string; link: string }[], text: RegExp) => list.find((n) => text.test(n.text))?.link;

  await login("admin@loop.demo", "AdminLoop2026");
  let notes = (await call("GET", "/api/state")).data.notifications;
  assert.equal(linkOf(notes, /^Atlas Média a soumis la campagne/), `#/admin/campagnes/${campaignId}`);
  assert.equal(linkOf(notes, /^Atlas Média annonce une recharge/), `#/admin/retraits/${recharge.id}`);
  assert.equal(linkOf(notes, /^Yacine Benali demande un retrait/), `#/admin/retraits/${withdrawal.id}`);
  // Clip refusé, compte réactivé, fin de campagne (budget rendu).
  await login("yacine@loop.demo");
  const { data: { id: refusedId } } = await call("POST", "/api/clips", { campaignId, title: "Hors sujet", links: [{ platform: "TikTok", url: "https://www.tiktok.com/@yacine.clips/video/7300000000000000002" }] });
  await login("admin@loop.demo", "AdminLoop2026");
  await call("POST", `/api/clips/${refusedId}/review`, { approve: false, reason: "Hors sujet" });
  const yacine = (await call("GET", "/api/state")).data.users.find((u: { email: string }) => u.email === "yacine@loop.demo");
  assert.equal((await call("PATCH", `/api/admin/users/${yacine.id}`, { status: "Actif" })).status, 200);
  await login("yacine@loop.demo");
  const { data: { id: lateId } } = await call("POST", "/api/clips", { campaignId, title: "Dernier clip", links: [{ platform: "TikTok", url: "https://www.tiktok.com/@yacine.clips/video/7300000000000000003" }] });
  await login("admin@loop.demo", "AdminLoop2026");
  assert.equal((await call("PATCH", `/api/campaigns/${campaignId}`, { status: "Terminée" })).status, 200);
  // Campagne terminée : budget restant rendu à l'agence, plus aucun clip ne peut être validé ni payé.
  await call("POST", `/api/clips/${lateId}/views`, { views: 90000 });
  assert.deepEqual(await call("POST", `/api/clips/${lateId}/review`, { approve: true }), { status: 400, data: { error: "Cette campagne est terminée : ce clip ne peut plus être validé" } });
  await call("POST", `/api/clips/${clipId}/views`, { views: 200000 });
  await login("yacine@loop.demo");
  assert.equal((await state()).publications.find((p: { id: string }) => p.id === clipId).paid, 6750);
  notes = (await call("GET", "/api/state")).data.notifications;
  assert.deepEqual(notes.slice(0, 2).map((n: { link: string }) => n.link), ["#/clipper/accueil", `#/clipper/publications/${refusedId}`]);

  await login("atlas@test.dz", "Atlas2026x");
  notes = (await call("GET", "/api/state")).data.notifications;
  assert.equal(linkOf(notes, /en cours de vérification/), `#/agence/campagnes/${campaignId}`);
  assert.equal(linkOf(notes, /^Votre recharge de 250 000 DA a été validée\.$/), `#/agence/budget/${recharge.id}`);
  assert.equal(linkOf(notes, /a été approuvée et est en ligne/), `#/agence/campagnes/${campaignId}`);
  assert.equal(linkOf(notes, /est terminée\.$/), `#/agence/campagnes/${campaignId}`);
  assert.equal(linkOf(notes, /non consommés sur/), `#/agence/budget/${campaignId}`);
});

test("écran de connexion de la version autonome : chaque compte d'exemple proposé se connecte avec son mot de passe", async () => {
  const accounts = offlineApi.demoAccounts;
  assert.equal(accounts.length, 5);
  for (const d of accounts) {
    const r = await login(d.email, d.password);
    assert.equal(r.status, 200, d.email);
    const s = await state(), me = s.users.find((u: { id: string }) => u.id === s.me.id);
    assert.equal(me.role, "admin" in d && d.admin ? "admin" : d.label.startsWith("Agence") ? "agence" : "clipper", d.email);
    assert.equal(me.name, d.name);
    if ("verified" in d) assert.equal(me.verified, true, d.email);
  }
});

test("anciennes notifications sans lien : lien déduit du texte", async () => {
  // Copie du navigateur antérieure aux liens : la propriété link n'existe pas dans les notifications enregistrées.
  const accounts: [string, string?][] = [["yacine@loop.demo"], ["lina@loop.demo"], ["agence@loop.demo"], ["atlas@test.dz", "Atlas2026x"], ["admin@loop.demo", "AdminLoop2026"]];
  const linksOf = async () => {
    const out: Record<string, string | null>[] = [];
    for (const [email, pwd] of accounts) {
      assert.equal((await login(email, pwd)).status, 200, email);
      out.push(Object.fromEntries((await call("GET", "/api/state")).data.notifications.map((n: { id: string; link: string | null }) => [n.id, n.link])));
    }
    return out;
  };
  const before = await linksOf();
  const store = JSON.parse(storage.get(STORAGE_KEY)!);
  // Les demandes de badge, les recours, les paiements en ligne, les messages, les primes du classement et du parrainage, et
  // l'examen des profils des clippers sont postérieurs aux liens : une ancienne copie n'en contient pas.
  for (const n of store.notifications) if (!/badge de vérification| conteste le refus du clip | a payé en ligne une recharge |^(Nouvelle question|Nouveau message|Réponse) de |^L'équipe .+ a répondu |^Vous êtes \d+(er|e) du classement | a fait son premier retrait : |[Vv]otre profil|sur son profil\.$/.test(n.text)) delete n.link;
  storage.set(STORAGE_KEY, JSON.stringify(store));
  const after = await linksOf();
  let exact = 0, total = 0;
  for (const [i, links] of after.entries()) {
    for (const [id, inferred] of Object.entries(links)) {
      const original = before[i][id]!;
      total++;
      if (inferred === original) exact++;
      // Sinon la page de l'élément (demande de retrait, retrait ou recharge traités).
      else assert.ok(inferred && original.startsWith(`${inferred}/`), `${accounts[i][0]} : ${original} -> ${inferred}`);
    }
  }
  assert.ok(total > 20 && exact / total > 0.7, `${exact}/${total} liens exacts`);
});

test("campagne refusée : modification, relance, refus motivé, annulation et suppression", async () => {
  type Campaign = { id: string; title: string; status: string; reviewNote: string | null; updatedAt: string; image: string | null };
  await offlineApi.reset();
  assert.equal((await login("agence@loop.demo")).status, 200);
  let s = await state();
  const refused = s.campaigns.find((c: Campaign) => c.status === "Refusée");
  assert.match(refused.reviewNote, /^Les règles doivent préciser/);
  const derby = s.campaigns.find((c: Campaign) => c.title === "Derby Algérois");
  const input = { title: "Coupe d'Algérie 2027", category: "Football de quartier", rate: 130, budget: 250000, minPayout: 260, maxPayout: 26000, emoji: "🏆", platforms: ["TikTok", "Facebook"], rules: ["Finale du 1er mai", "Logo officiel visible"], image: PNG };
  assert.deepEqual(await call("PUT", `/api/campaigns/${derby.id}`, input), { status: 400, data: { error: "Cette campagne ne peut plus être modifiée" } });
  assert.equal((await call("PUT", `/api/campaigns/${refused.id}`, { ...input, category: "Autre" })).status, 400);
  assert.deepEqual(await call("PUT", `/api/campaigns/${refused.id}`, { ...input, image: "/api/media/abcdefghij123456" }), { status: 400, data: { error: "Image invalide" } });
  assert.equal((await call("PUT", `/api/campaigns/${refused.id}`, input)).status, 200);
  s = await state();
  const relaunched = s.campaigns.find((c: Campaign) => c.id === refused.id);
  assert.deepEqual([relaunched.status, relaunched.reviewNote, relaunched.title, relaunched.image], ["En attente", null, "Coupe d'Algérie 2027", PNG]);
  assert.equal(s.notifications[0].text, "Votre campagne « Coupe d'Algérie 2027 » a été relancée : elle est en cours de vérification.");
  // Modification d'une campagne en attente : l'image actuelle est gardée telle quelle.
  assert.equal((await call("PUT", `/api/campaigns/${refused.id}`, { ...input, budget: 260000 })).status, 200);

  await login("admin@loop.demo", "AdminLoop2026");
  let notes = (await state()).notifications;
  assert.equal(notes[0].text, "Tassili Sport a modifié la campagne « Coupe d'Algérie 2027 ».");
  assert.equal(notes[1].link, `#/admin/campagnes/${refused.id}`);
  assert.equal((await call("PUT", `/api/campaigns/${refused.id}`, input)).status, 403);
  assert.deepEqual(await call("PATCH", `/api/campaigns/${refused.id}`, { status: "Refusée" }), { status: 400, data: { error: "Indiquez le motif du refus" } });
  // Une campagne en attente est approuvée (et financée) ou refusée, jamais mise en pause : une reprise la mettrait en ligne sans financement.
  assert.deepEqual(await call("PATCH", `/api/campaigns/${refused.id}`, { status: "En pause" }), { status: 400, data: { error: "Action impossible sur cette campagne" } });
  assert.deepEqual(await call("PATCH", `/api/campaigns/${derby.id}`, { status: "Refusée", reason: "Hors charte" }), { status: 400, data: { error: "Seule une campagne en attente peut être refusée" } });
  assert.equal((await call("PATCH", `/api/campaigns/${refused.id}`, { status: "Refusée", reason: "Logo officiel manquant." })).status, 200);

  await login("agence@loop.demo");
  s = await state();
  assert.equal(s.campaigns.find((c: Campaign) => c.id === refused.id).reviewNote, "Logo officiel manquant.");
  assert.equal(s.notifications[0].text, "Votre campagne « Coupe d'Algérie 2027 » a été refusée : Logo officiel manquant.");
  assert.deepEqual(await call("DELETE", `/api/campaigns/${derby.id}`), { status: 400, data: { error: "Cette campagne ne peut pas être supprimée" } });
  assert.equal((await call("DELETE", `/api/campaigns/${refused.id}`)).status, 200);
  assert.ok(!(await state()).campaigns.some((c: Campaign) => c.id === refused.id));

  // Annulation d'une campagne en attente, avant sa vérification.
  assert.equal((await login("hoggar@loop.demo")).status, 200);
  const pending = (await state()).campaigns.find((c: Campaign) => c.status === "En attente");
  assert.equal((await call("DELETE", `/api/campaigns/${pending.id}`)).status, 200);
  await login("admin@loop.demo", "AdminLoop2026");
  notes = (await state()).notifications;
  assert.deepEqual([notes[0].text, notes[0].link], ["Hoggar Boissons a annulé la campagne « Spécial Soirées d'Été » avant sa vérification.", "#/admin/campagnes"]);
});

test("clip publié sur plusieurs plateformes : un lien par plateforme, un seul lot", async () => {
  type Pub = { id: string; batch: string | null; platform: string };
  await login("yacine@loop.demo");
  const festival = (await state()).campaigns.find((c: { title: string }) => c.title === "Festival du court-métrage");
  const links = [{ platform: "YouTube", url: "https://youtube.com/shorts/festival001" }, { platform: "Facebook", url: "https://www.facebook.com/reel/1000000000001" }];
  assert.deepEqual(await call("POST", "/api/clips", { campaignId: festival.id, title: "Le court de clôture", links }), { status: 400, data: { error: "Rejoignez la campagne avant de soumettre un clip" } });
  await call("POST", `/api/campaigns/${festival.id}/membership`, { joined: true });
  assert.deepEqual(await call("POST", "/api/clips", { campaignId: festival.id, title: "Le court", links: [{ platform: "TikTok", url: "https://www.tiktok.com/@x/video/7300000000000000009" }] }), { status: 400, data: { error: "Cette campagne n'accepte pas TikTok" } });
  assert.deepEqual(await call("POST", "/api/clips", { campaignId: festival.id, title: "Le court", links: [{ platform: "Facebook", url: "https://www.instagram.com/reel/9" }] }), { status: 400, data: { error: "Le lien doit être un lien Facebook (https://…)" } });
  // Yacine n'a pas de compte Facebook vérifié : il l'ajoute, puis le vérifie (code dans la bio, vérification simulée hors ligne).
  assert.deepEqual(await call("POST", "/api/clips", { campaignId: festival.id, title: "Le court de clôture", links }), { status: 400, data: { error: "Vérifiez d'abord votre compte Facebook (Profil → Comptes sociaux)" } });
  const fb = await call("POST", "/api/social", { platform: "Facebook", handle: "@Yacine.Clips" });
  assert.equal(fb.status, 201);
  assert.equal((await call("POST", `/api/social/${fb.data.id}/verify`)).status, 200);
  const res = await call("POST", "/api/clips", { campaignId: festival.id, title: "Le court de clôture", links });
  assert.equal(res.status, 201);
  assert.equal(res.data.ids.length, 2);
  assert.equal(res.data.id, res.data.ids[0]);
  const pubs = (await state()).publications.filter((p: Pub) => res.data.ids.includes(p.id));
  assert.deepEqual(pubs.map((p: Pub) => p.platform).sort(), ["Facebook", "YouTube"]);
  assert.ok(pubs[0].batch && pubs[0].batch === pubs[1].batch);
  const again = await call("POST", "/api/clips", { campaignId: festival.id, title: "Doublon", links: [links[1]] });
  assert.deepEqual(again, { status: 400, data: { error: "Ce lien a déjà été soumis : https://www.facebook.com/reel/1000000000001" } });
  // La même vidéo sous une autre forme de lien : refusée (clé de la vidéo, comme sur le serveur).
  const post = (title: string, l: { platform: string; url: string }[]) => call("POST", "/api/clips", { campaignId: festival.id, title, links: l });
  for (const url of ["https://www.youtube.com/watch?v=festival001", "https://youtu.be/festival001?si=partage", "https://m.youtube.com/shorts/festival001"]) {
    assert.deepEqual(await post("Doublon", [{ platform: "YouTube", url }]), { status: 400, data: { error: `Cette vidéo a déjà été soumise : ${new URL(url).toString()}` } });
  }
  assert.deepEqual(await post("Doublon", [{ platform: "Facebook", url: "https://www.facebook.com/watch/?v=1000000000001" }]), { status: 400, data: { error: "Cette vidéo a déjà été soumise : https://www.facebook.com/watch/?v=1000000000001" } });
  // Lien sans identifiant de vidéo (lien court, de partage) : refusé ; deux liens de la même vidéo dans un envoi : refusés
  // (un seul lien par plateforme, et la clé de la vidéo comprend sa plateforme).
  assert.deepEqual(await post("Court", [{ platform: "Facebook", url: "https://fb.watch/abcDEF123/" }]), { status: 400, data: { error: "Lien Facebook incomplet : collez le lien complet de la vidéo (pas un lien court, de partage ou de profil)" } });
  assert.deepEqual(await post("Deux fois", [{ platform: "YouTube", url: "https://youtu.be/newvideo01" }, { platform: "YouTube", url: "https://www.youtube.com/watch?v=newvideo01" }]), { status: 400, data: { error: "Un seul lien par plateforme" } });
  assert.equal((await state()).publications.filter((p: Pub) => p.platform === "YouTube" && p.batch === pubs[0].batch).length, 1);
});

test("badge de vérification : demande de l'agence, décision de l'équipe", async () => {
  await login("agence@loop.demo");
  assert.equal((await call("POST", "/api/verification", { message: "Marque déposée." })).status, 200);
  assert.deepEqual(await call("POST", "/api/verification", {}), { status: 400, data: { error: "Votre demande est déjà en cours d'examen" } });
  const tassili = (await state()).me;
  assert.deepEqual([tassili.verification, tassili.verificationNote, tassili.verified], ["pending", "Marque déposée.", false]);

  await login("admin@loop.demo", "AdminLoop2026");
  const s = await state();
  assert.deepEqual([s.notifications[0].text, s.notifications[0].link], ["Tassili Sport demande le badge de vérification.", `#/admin/utilisateur/${tassili.id}`]);
  const yacine = s.users.find((u: { email: string }) => u.email === "yacine@loop.demo");
  assert.deepEqual(await call("POST", `/api/admin/users/${yacine.id}/verification`, { decision: "approve" }), { status: 400, data: { error: "Seules les agences peuvent être vérifiées" } });
  assert.deepEqual(await call("POST", `/api/admin/users/${tassili.id}/verification`, { decision: "reject" }), { status: 400, data: { error: "Indiquez le motif du refus" } });
  assert.deepEqual(await call("POST", `/api/admin/users/${tassili.id}/verification`, { decision: "revoke" }), { status: 400, data: { error: "Action impossible pour ce compte" } });
  assert.equal((await call("POST", `/api/admin/users/${tassili.id}/verification`, { decision: "approve" })).status, 200);

  await login("yacine@loop.demo");
  assert.equal((await state()).agencies.find((a: { id: string }) => a.id === tassili.id).verified, true);
  await login("agence@loop.demo");
  assert.deepEqual(await call("POST", "/api/verification", {}), { status: 400, data: { error: "Votre agence est déjà vérifiée" } });
  assert.equal((await state()).notifications[0].link, "#/agence/profil");
});

test("vérification des clippers : « en attente d'examen » dès l'inscription, décisions de l'équipe, réponse avec justificatif ; rien ne bloque le clipper", async () => {
  type Step = { kind: string; status: string; message: string | null; files: string[]; authorName?: string | null };
  type Note = { icon: string; text: string; link: string | null };
  await offlineApi.reset();
  await login("admin@loop.demo", "AdminLoop2026");
  const listed = async (status: string) => ((await call("GET", `/api/admin/users?verification=${status}`)).data.items as { email: string }[]).map((u) => u.email);
  // Données d'exemple : Yacine vérifié, Amira en cours d'examen, informations demandées à Lina, les autres en attente.
  assert.deepEqual([await listed("verified"), await listed("reviewing"), await listed("info"), await listed("rejected")], [["yacine@loop.demo"], ["amira@loop.demo"], ["lina@loop.demo"], []]);
  assert.ok((await listed("pending")).length >= 3);
  assert.deepEqual(await call("GET", "/api/admin/users?verification=valide"), { status: 400, data: { error: "Statut de vérification invalide" } });
  const users = (await load()).users, lina = users.find((u) => u.email === "lina@loop.demo")!, agency = users.find((u) => u.email === "agence@loop.demo")!;
  const review = (await call("GET", `/api/admin/clippers/${lina.id}/verification`)).data;
  assert.deepEqual([review.status, review.note, review.history.map((h: Step) => [h.kind, h.status, h.authorName])], ["info", DEMO_CLIPPER_INFO, [["decision", "info", `Équipe ${BRAND_NAME}`]]]);
  assert.deepEqual(await call("POST", `/api/admin/clippers/${agency.id}/verification`, { status: "verified" }), { status: 400, data: { error: CLIPPER_ONLY } });
  assert.deepEqual(await call("POST", `/api/admin/clippers/${lina.id}/verification`, { status: "rejected" }), { status: 400, data: { error: CLIPPER_REASON_REQUIRED } });
  assert.deepEqual(await call("POST", `/api/admin/clippers/${lina.id}/verification`, { status: "approve" }), { status: 400, data: { error: "Décision invalide" } });

  // Lina répond : texte et capture ; son profil repasse « en attente d'examen ».
  await login("lina@loop.demo");
  let me = (await state()).me;
  assert.deepEqual([me.verification, me.verificationNote, me.verificationHistory.length, "authorName" in me.verificationHistory[0]], ["info", DEMO_CLIPPER_INFO, 1, false]);
  assert.ok(((await state()).notifications as Note[]).some((n) => n.link === "#/clipper/profil/verification" && n.text.startsWith("L'équipe demande des informations pour vérifier votre profil : ")));
  assert.deepEqual(await call("POST", "/api/me/verification", { message: "Trop bref" }), { status: 400, data: { error: "Répondez en 10 caractères au moins" } });
  assert.equal((await call("POST", "/api/me/verification", { message: "Voici la capture de mes statistiques TikTok.", files: [PNG] })).status, 200);
  assert.deepEqual(await call("POST", "/api/me/verification", { message: "Voici la capture de mes statistiques TikTok." }), { status: 400, data: { error: CLIPPER_ANSWER_CLOSED } });
  me = (await state()).me;
  assert.deepEqual([me.verification, me.verificationNote, me.verificationHistory.at(-1).kind, me.verificationHistory.at(-1).files], ["pending", null, "reponse", [PNG]]);

  // L'équipe est prévenue, vérifie le profil ; Lina reçoit le badge.
  await login("admin@loop.demo", "AdminLoop2026");
  const note = ((await state()).notifications as Note[]).find((n) => n.text === "Lina Mansouri a répondu à la demande d'informations sur son profil.");
  assert.deepEqual([note?.icon, note?.link], ["🪪", `#/admin/verification/${lina.id}`]);
  assert.match((await call("GET", `/api/admin/users?ids=${lina.id}`)).data.items[0].verificationAnsweredAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal((await call("POST", `/api/admin/clippers/${lina.id}/verification`, { status: "verified" })).status, 200);
  assert.deepEqual(await call("POST", `/api/admin/clippers/${lina.id}/verification`, { status: "verified" }), { status: 400, data: { error: CLIPPER_SAME_STATUS } });
  assert.equal((await call("GET", `/api/admin/users?ids=${lina.id}`)).data.items[0].verificationAnsweredAt, null);
  await login("lina@loop.demo");
  me = (await state()).me;
  assert.deepEqual([me.verification, me.verified], ["verified", true]);

  // Nouveau clipper (inscription par code ou Google simulé) : « en attente d'examen », et il travaille tout de suite.
  await call("POST", "/api/auth/logout");
  const signup = await call("POST", "/api/auth/signup", { role: "clipper", name: "Nadia Clips", email: "nadia@test.dz", country: "Algérie", password: "Nadia2026x", terms: true, adult: true });
  assert.equal((await call("POST", "/api/auth/verify", { email: "nadia@test.dz", code: signup.data.devCode })).status, 200);
  assert.deepEqual([(await state()).me.verification, (await state()).me.verificationHistory], ["pending", []]);
  const { data: { id: social } } = await call("POST", "/api/social", { platform: "TikTok", handle: "nadia.clips" });
  assert.equal((await call("POST", `/api/social/${social}/verify`)).status, 200);
  const live = (await state()).campaigns.find((c: { status: string; platforms: string[] }) => c.status === "Active" && c.platforms.includes("TikTok"));
  assert.equal((await call("POST", `/api/campaigns/${live.id}/membership`, { joined: true })).status, 200);
  assert.equal((await call("POST", "/api/clips", { campaignId: live.id, title: "Premier clip", links: [{ platform: "TikTok", url: "https://www.tiktok.com/@nadia.clips/video/7351000000000000123" }] })).status, 201, "clip envoyé avant tout examen");
  await call("POST", "/api/auth/logout");
  assert.deepEqual(await call("POST", "/api/auth/oauth/demo", { provider: "google", name: "Walid Google", email: "walid@gmail.com", role: "clipper", mode: "signup" }), { status: 200, data: { ok: true, role: "clipper" } });
  assert.equal((await state()).me.verification, "pending");
  assert.deepEqual(await call("POST", `/api/admin/clippers/${lina.id}/verification`, { status: "rejected", message: "Non" }), { status: 403, data: { error: "Accès refusé" } });
});

test("profil : photo, couverture, langue ; recharge par virement, carte Visa / Mastercard refusée", async () => {
  await login("agence@loop.demo");
  assert.equal((await call("PATCH", "/api/me", { avatar: PNG, cover: PNG, locale: "ar" })).status, 200);
  let me = (await state()).me;
  assert.deepEqual([me.avatar, me.cover, me.locale], [PNG, PNG, "ar"]);
  assert.deepEqual(await call("PATCH", "/api/me", { avatar: PNG.replace("iVBORw0KGgo", "AAAAAAAAAAA") }), { status: 400, data: { error: "Image invalide (JPEG, PNG ou WebP)" } });
  assert.equal((await call("PATCH", "/api/me", { avatar: "", cover: null })).status, 200);
  me = (await state()).me;
  assert.deepEqual([me.avatar, me.cover], [null, null]);
  // Couverture réservée aux agences : ignorée pour un clipper.
  await login("lina@loop.demo");
  assert.equal((await call("PATCH", "/api/me", { avatar: PNG, cover: PNG })).status, 200);
  me = (await state()).me;
  assert.deepEqual([me.avatar, me.cover], [PNG, null]);

  await login("djurdjura@loop.demo");
  // Carte Visa / Mastercard : moyen retiré, comme sur le serveur (même schéma de validation).
  assert.deepEqual(await call("POST", "/api/credit", { amount: 50000, method: "carte Visa / Mastercard", card: { brand: "Visa", last4: "4242" } }), { status: 400, data: { error: "Moyen de paiement inconnu" } });
  const { data: { ref } } = await call("POST", "/api/credit", { amount: 50000, method: "virement bancaire" });
  const tx = (await state()).transactions.find((t: { ref: string }) => t.ref === ref);
  assert.deepEqual([tx.label, tx.method, tx.status], ["Recharge par virement bancaire", "virement bancaire", "En cours"]);
});

test("connexion Google, Apple ou Discord simulée et mot de passe défini ensuite", async () => {
  await call("POST", "/api/auth/logout");
  const google = { provider: "google", name: "Sofiane Haddad", email: "Sofiane@Gmail.com" };
  assert.deepEqual(await call("POST", "/api/auth/oauth/demo", { ...google, mode: "login" }), { status: 400, data: { error: `Aucun compte ${BRAND_NAME} n'est associé à cette adresse. Inscrivez-vous d'abord.` } });
  assert.deepEqual(await call("POST", "/api/auth/oauth/demo", { ...google, email: "admin@loop.demo" }), { status: 403, data: { error: "Les comptes administrateurs se connectent avec leur mot de passe." } });
  assert.deepEqual(await call("POST", "/api/auth/oauth/demo", { ...google, role: "agence" }), { status: 200, data: { ok: true, role: "agence" } });
  let me = (await state()).me;
  assert.deepEqual([me.email, me.name, me.hasPassword, me.providers, me.country], ["sofiane@gmail.com", "Sofiane Haddad", false, ["google"], "Algérie"]);
  // Sans mot de passe : la connexion par mot de passe échoue proprement, puis il en définit un sans l'ancien.
  assert.deepEqual(await login("sofiane@gmail.com", ""), { status: 400, data: { error: "Mot de passe obligatoire" } });
  assert.deepEqual(await login("sofiane@gmail.com", "Nimporte1"), { status: 400, data: { error: "Email ou mot de passe incorrect" } });
  await call("POST", "/api/auth/oauth/demo", { ...google, mode: "login" });
  assert.equal((await call("POST", "/api/auth/password", { next: "Sofiane2026" })).status, 200);
  assert.equal((await state()).me.hasPassword, true);
  assert.deepEqual(await call("POST", "/api/auth/password", { next: "Sofiane2027" }), { status: 400, data: { error: "Mot de passe actuel incorrect" } });
  assert.equal((await login("sofiane@gmail.com", "Sofiane2026")).status, 200);
  // Un compte existant avec cet email est relié au fournisseur, quel que soit le mode.
  assert.deepEqual(await call("POST", "/api/auth/oauth/demo", { provider: "discord", name: "Yacine", email: "yacine@loop.demo", mode: "login" }), { status: 200, data: { ok: true, role: "clipper" } });
  me = (await state()).me;
  assert.deepEqual([me.name, me.providers, me.hasPassword], ["Yacine Benali", ["discord"], true]);
});

test("ancienne copie du navigateur sans clé de vidéo : clés tirées des liens, doublons historiques ni validés ni payés", async () => {
  type Pub = { id: string; title: string; status: string; paid: number; views: number; riskScore: number; riskFlags: string[]; duplicateOf: string | null };
  await offlineApi.reset();
  await login("admin@loop.demo", "AdminLoop2026");
  // Copie d'avant la clé de vidéo (comme une base d'avant la migration 0012), avec la même vidéo YouTube sous trois liens :
  // la première validée et payée, une deuxième validée (gains en cours), une troisième en attente.
  const store = JSON.parse(storage.get(STORAGE_KEY)!);
  const model = store.publications.find((p: { status: string }) => p.status === "En attente");
  const at = Date.now() - 3 * 86_400_000;
  const legacy = (id: string, url: string, i: number, extra: object) => ({ ...model, id, title: `Vidéo ${i}`, platform: "YouTube", url, batch: null, createdAt: at + i * 60_000, ...extra });
  store.publications.push(
    legacy("legacy1", "https://youtu.be/legacyvid01", 1, { status: "Validée", views: 20_000, paid: 1_000, approvedAt: at + 3_600_000 }),
    legacy("legacy2", "https://www.youtube.com/watch?v=legacyvid01", 2, { status: "Validée", views: 20_000, paid: 1_000, approvedAt: Date.now() - 3_600_000 }),
    legacy("legacy3", "https://www.youtube.com/shorts/legacyvid01", 3, { status: "En attente", views: 20_000, paid: 0, approvedAt: null }),
  );
  for (const p of store.publications) for (const k of ["videoKey", "duplicateOf"]) delete p[k];
  storage.set(STORAGE_KEY, JSON.stringify(store));
  const pubs = (): Promise<Pub[]> => adminClips();
  const byId = async (id: string) => (await pubs()).find((p) => p.id === id)!;
  const [p1, p2, p3] = [await byId("legacy1"), await byId("legacy2"), await byId("legacy3")];
  assert.deepEqual([p1.duplicateOf, p2.duplicateOf, p3.duplicateOf], [null, "legacy1", "legacy1"]);
  assert.deepEqual([p2.riskScore, p2.riskFlags[0], p3.riskScore, p3.riskFlags[0]], [100, "Vidéo déjà soumise", 100, "Vidéo déjà soumise"]);
  assert.deepEqual([p1.paid, p2.paid, p2.status, p3.status], [1_000, 1_000, "Validée", "En attente"]);
  // Un doublon en attente ne peut pas être validé (il peut être refusé) ; un doublon validé ne gagne plus rien.
  assert.deepEqual(await call("POST", "/api/clips/legacy3/review", { approve: true }), { status: 400, data: { error: "Ce clip est un doublon : la même vidéo a déjà été soumise sous un autre lien. Il ne peut pas être validé." } });
  assert.equal((await call("POST", "/api/clips/legacy2/views", { views: 90_000 })).status, 200);
  const after = await byId("legacy2");
  assert.deepEqual([after.views, after.paid, after.riskFlags[0]], [90_000, 1_000, "Vidéo déjà soumise"]);
  assert.equal((await call("POST", "/api/clips/legacy3/review", { approve: false, reason: "Doublon d'une vidéo déjà soumise" })).status, 200);
  // Enregistrée à la première écriture (une lecture n'enregistre rien) : la clé de la vidéo et le doublon sont gardés.
  const saved = JSON.parse(storage.get(STORAGE_KEY)!).publications.filter((p: { id: string }) => p.id.startsWith("legacy"));
  assert.deepEqual(saved.map((p: { videoKey: string; duplicateOf: string | null }) => [p.videoKey, p.duplicateOf]), [["YouTube:legacyvid01", null], ["YouTube:legacyvid01", "legacy1"], ["YouTube:legacyvid01", "legacy1"]]);
  // Nouvel envoi de la même vidéo sous une quatrième forme de lien : refusé.
  await login("yacine@loop.demo");
  const derby = (await state()).campaigns.find((c: { title: string }) => c.title === "Derby Algérois");
  assert.deepEqual(await call("POST", "/api/clips", { campaignId: derby.id, title: "Encore", links: [{ platform: "YouTube", url: "https://m.youtube.com/watch?v=legacyvid01&feature=share" }] }),
    { status: 400, data: { error: "Cette vidéo a déjà été soumise : https://m.youtube.com/watch?v=legacyvid01&feature=share" } });
});

test("ancienne copie du navigateur sans contrôle de propriété : clips à vérifier par l'équipe, ni validés, ni payés, ni classés avant confirmation", async () => {
  type Pub = { id: string; title: string; status: string; views: number; paid: number; ownership?: string; ownershipNote?: string | null; ownershipCheckedAt?: string | null; ownershipToConfirm?: boolean };
  await offlineApi.reset();
  await login("admin@loop.demo", "AdminLoop2026");
  const top = async () => (await state()).leaderboard.top.map((r: { userId: string }) => r.userId);
  assert.ok((await top()).length >= 3);
  // Copie d'avant le contrôle de propriété (comme une base d'avant la migration 0013) : ni mise en ligne des campagnes, ni
  // propriété des clips, ni identifiant des comptes sociaux ; deux anciens clips de Yacine, l'un validé (gains en cours).
  const store = JSON.parse(storage.get(STORAGE_KEY)!);
  const model = store.publications.find((p: { status: string }) => p.status === "En attente");
  const derby = store.campaigns.find((c: { title: string }) => c.title === "Derby Algérois");
  const yacine = store.users.find((u: { email: string }) => u.email === "yacine@loop.demo");
  const legacy = (id: string, title: string, key: string, extra: object) => ({
    ...model, id, userId: yacine.id, campaignId: derby.id, title, platform: "YouTube", url: `https://youtu.be/${key}`, videoKey: `YouTube:${key}`, duplicateOf: null, batch: null, createdAt: Date.now() - 86_400_000, ...extra,
  });
  store.publications.push(
    legacy("ancien1", "Ancien clip validé", "ancienvid01", { status: "Validée", views: 20_000, paid: 1_000, approvedAt: Date.now() - 3_600_000 }),
    legacy("ancien2", "Ancien clip en attente", "ancienvid02", { status: "En attente", views: 20_000, paid: 0, approvedAt: null }),
  );
  // Copie d'avant la migration 0014 aussi : sans vues au premier relevé ; « Ancien clip validé » a été relevé à 20 000 vues.
  for (const p of store.publications) for (const k of ["ownership", "ownershipNote", "ownershipCheckedAt", "firstViews"]) delete p[k];
  const readAt = Date.now() - 2 * 3_600_000;
  store.snapshots.push({ publicationId: "ancien1", day: utcDay(readAt), views: 20_000, likes: null, recordedAt: readAt });
  for (const c of store.campaigns) delete c.startedAt;
  for (const a of store.social) delete a.externalId;
  storage.set(STORAGE_KEY, JSON.stringify(store));
  let s = await state();
  const adminName = s.me.name;
  // Campagnes déjà en ligne (active, en pause, terminée) : mise en ligne à leur création ; jamais en ligne : aucune.
  const created = new Map<string, number>(store.campaigns.map((c: { id: string; createdAt: number }) => [c.id, c.createdAt]));
  assert.equal(s.campaigns.length, store.campaigns.length);
  assert.ok(s.campaigns.some((c: { startedAt: string | null }) => c.startedAt === null) && s.campaigns.some((c: { startedAt: string | null }) => c.startedAt !== null));
  for (const c of s.campaigns) assert.equal(c.startedAt, ["Active", "En pause", "Terminée"].includes(c.status) ? new Date(created.get(c.id)!).toISOString() : null, c.title);
  // Tous les clips déjà enregistrés : vérification manuelle avec la note, validés compris ; plus aucun clipper classé.
  const clips: Pub[] = await adminClips();
  assert.equal(clips.length, store.publications.length);
  for (const p of clips) assert.deepEqual([p.ownership, p.ownershipNote, p.ownershipCheckedAt, p.ownershipToConfirm], ["manual", OWNERSHIP_LEGACY_NOTE, null, true], p.title);
  assert.deepEqual(await top(), []);
  const pub = (id: string): Promise<Pub> => adminClip(id);

  // Clip en attente : validation refusée sans confirmation de l'équipe, acceptée avec ; la confirmation est enregistrée.
  assert.deepEqual(await call("POST", "/api/clips/ancien2/review", { approve: true }), { status: 400, data: { error: OWNERSHIP_UNCONFIRMED } });
  assert.equal((await pub("ancien2")).status, "En attente");
  assert.equal((await call("POST", "/api/clips/ancien2/review", { approve: true, confirmOwnership: true })).status, 200);
  // Vues au premier relevé (comme la migration 0014) : le plus ancien relevé gardé, aucune pour un clip jamais relevé.
  const firstViews = (id: string) => JSON.parse(storage.get(STORAGE_KEY)!).publications.find((x: { id: string }) => x.id === id).firstViews;
  assert.deepEqual([firstViews("ancien1"), firstViews("ancien2")], [20_000, null]);
  let p = await pub("ancien2");
  assert.deepEqual([p.status, p.ownership, p.ownershipToConfirm, p.ownershipNote], ["Validée", "confirmed", false, `Confirmée par ${adminName} après vérification manuelle (${OWNERSHIP_LEGACY_NOTE})`]);
  assert.ok(p.paid > 0 && p.ownershipCheckedAt);
  // Clip validé avant le contrôle : nouvelles vues enregistrées, sans gain ni classement…
  assert.equal((await call("POST", "/api/clips/ancien1/views", { views: 40_000 })).status, 200);
  p = await pub("ancien1");
  assert.deepEqual([p.views, p.paid], [40_000, 1_000]);
  assert.deepEqual(await top(), []);
  // … jusqu'à la confirmation : réservée à l'équipe, case cochée exigée, une seule fois ; ses vues sont ensuite payées.
  await login("yacine@loop.demo");
  assert.equal((await call("POST", "/api/clips/ancien1/ownership", { confirm: true })).status, 403);
  await login("admin@loop.demo", "AdminLoop2026");
  assert.deepEqual(await call("POST", "/api/clips/ancien1/ownership", {}), { status: 400, data: { error: "Confirmez avoir vérifié la propriété de la vidéo" } });
  assert.deepEqual(await call("POST", "/api/clips/inconnu/ownership", { confirm: true }), { status: 404, data: { error: "Clip introuvable" } });
  assert.equal((await call("POST", "/api/clips/ancien1/ownership", { confirm: true })).status, 200);
  s = await state();
  assert.equal(s.activity[0].text, `Propriété de la vidéo « Ancien clip validé » confirmée par ${adminName} (vérification manuelle).`);
  assert.deepEqual(await call("POST", "/api/clips/ancien1/ownership", { confirm: true }), { status: 400, data: { error: "La propriété de cette vidéo est déjà vérifiée" } });
  assert.deepEqual(await top(), [yacine.id]);
  // Seules les vues gagnées depuis le premier relevé (20 000) comptent, et il reste la référence.
  assert.deepEqual([(await state()).leaderboard.top[0].views, firstViews("ancien1")], [20_000, 20_000]);
  assert.equal((await call("POST", "/api/clips/ancien1/views", { views: 60_000 })).status, 200);
  assert.ok((await pub("ancien1")).paid > 1_000);

  // Nouveau clip : propriété simulée (version de démonstration, sans API), avec sa note ; contrôle invisible pour le clipper.
  await login("yacine@loop.demo");
  const sent = await call("POST", "/api/clips", { campaignId: derby.id, title: "Nouveau clip", links: [{ platform: "YouTube", url: "https://youtu.be/nouveauvid1" }] });
  assert.equal(sent.status, 201);
  const mine = (await state()).publications.find((x: Pub) => x.title === "Nouveau clip");
  assert.deepEqual([mine.ownership, mine.ownershipNote, mine.ownershipToConfirm], [undefined, undefined, undefined]);
  await login("admin@loop.demo", "AdminLoop2026");
  p = await pub(mine.id);
  assert.deepEqual([p.ownership, p.ownershipNote, p.ownershipToConfirm], ["simulated", "Mode simulé (sans clés d'API YouTube) : propriété non vérifiée", false]);
  assert.ok(p.ownershipCheckedAt);
});

test("ancienne copie du navigateur : colonnes ajoutées complétées ; stockage plein : requête annulée", async () => {
  // Copie enregistrée par la version précédente du fichier : sans les nouvelles colonnes ni la table oauth.
  const store = JSON.parse(storage.get(STORAGE_KEY)!);
  delete store.oauth;
  delete store.social;
  for (const u of store.users) for (const k of ["avatar", "cover", "verification", "verificationNote", "locale"]) delete u[k];
  for (const c of store.campaigns) for (const k of ["image", "reviewNote", "updatedAt", "capScope"]) delete c[k];
  for (const p of store.publications) for (const k of ["batch", "likes", "checkedAt", "riskScore", "riskFlags"]) delete p[k];
  for (const t of store.transactions) for (const k of ["provider", "providerRef"]) delete t[k];
  delete store.snapshots;
  delete store.jobRuns;
  delete store.appeals;
  delete store.messages;
  storage.set(STORAGE_KEY, JSON.stringify(store));
  await login("agence@loop.demo");
  const s = await state();
  assert.deepEqual([s.me.avatar, s.me.verification, s.me.locale, s.me.providers], [null, "none", "fr", []]);
  assert.ok(s.transactions.every((t: { provider: string | null }) => t.provider === null));
  await login("yacine@loop.demo");
  assert.deepEqual([(await state()).me.socialAccounts, (await state()).appeals], [[], []]);
  await login("agence@loop.demo");
  assert.ok(s.campaigns.every((c: { updatedAt: string; createdAt: string }) => c.updatedAt.startsWith(c.createdAt)));
  // Base d'avant le choix du plafond (comme la migration 0016) : plafond par clip.
  assert.ok(s.campaigns.length > 0 && s.campaigns.every((c: { capScope: string }) => c.capScope === "clip"));
  // Sans historique ni dernier relevé : le relevé des vues a été lancé au premier chargement, l'historique commence.
  await login("admin@loop.demo", "AdminLoop2026");
  const adm = await state();
  assert.equal(adm.tracking.summary.by, "auto");
  const clips = await adminClips();
  assert.ok(clips.every((p: { riskScore: number; riskFlags: string[]; history: unknown[] }) => typeof p.riskScore === "number" && Array.isArray(p.riskFlags) && Array.isArray(p.history)));
  assert.ok(clips.some((p: { history: unknown[] }) => p.history.length === 1));
  await login("agence@loop.demo");

  const saved = storage.get(STORAGE_KEY)!;
  quota = saved.length + 100;
  // Image valide (signature PNG) mais trop lourde pour la place restante.
  assert.deepEqual(await call("PATCH", "/api/me", { avatar: PNG.slice(0, -2) + "A".repeat(400) }), { status: 413, data: { error: STORAGE_FULL } });
  assert.equal(storage.get(STORAGE_KEY), saved);
  quota = Infinity;
  assert.equal((await state()).me.avatar, null);
});

test("comptes sociaux : code dans la bio, vérification, un compte par clipper ; clips seulement depuis un compte vérifié", async () => {
  type Social = { id: string; platform: string; handle: string; code: string; status: string; verifiedAt: string | null };
  await offlineApi.reset();
  // Données d'exemple : comptes vérifiés sur les plateformes des clips ; Amira a un compte TikTok en attente.
  await login("amira@loop.demo");
  let s = await state();
  assert.deepEqual(s.me.socialAccounts.map((a: Social) => [a.platform, a.handle, a.status]), [["TikTok", "amira.style", "pending"], ["Instagram", "amira.style", "verified"]]);
  const pending: Social = s.me.socialAccounts[0];
  assert.match(pending.code, /^LOOP-[A-HJ-NP-Z2-9]{4}$/);
  assert.deepEqual(s.me.handles, { instagram: "@amira.style" });
  const derby = s.campaigns.find((c: { title: string }) => c.title === "Derby Algérois");
  const clip = (url: string) => call("POST", "/api/clips", { campaignId: derby.id, title: "Tribunes en folie", links: [{ platform: "TikTok", url }] });
  assert.deepEqual(await clip("https://www.tiktok.com/@amira.style/video/7300000000000000077"), { status: 400, data: { error: "Vérifiez d'abord votre compte TikTok (Profil → Comptes sociaux)" } });

  // Ajout : identifiant ou adresse du profil ; un compte en attente change d'identifiant et garde son code.
  assert.deepEqual(await call("POST", "/api/social", { platform: "TikTok", handle: "amira style" }), { status: 400, data: { error: "Identifiant invalide : lettres, chiffres, points, tirets ou tirets bas (60 signes au plus)" } });
  assert.deepEqual(await call("POST", "/api/social", { platform: "Snapchat", handle: "amira" }), { status: 400, data: { error: "Plateforme inconnue" } });
  assert.deepEqual(await call("POST", "/api/social", { platform: "TikTok", handle: " " }), { status: 400, data: { error: "Identifiant obligatoire" } });
  assert.deepEqual(await call("POST", "/api/social", { platform: "TikTok", handle: "https://www.tiktok.com/@Amira.Oran" }), { status: 201, data: { ok: true, id: pending.id, code: pending.code } });
  assert.deepEqual(await call("POST", "/api/social", { platform: "Instagram", handle: "amira2" }), { status: 400, data: { error: "Vous avez déjà un compte Instagram vérifié : retirez-le d'abord pour en changer" } });

  // Vérification (simulée hors ligne) : compte vérifié, « @compte » dans le profil, ligne d'activité pour l'équipe.
  assert.deepEqual(await call("POST", `/api/social/${pending.id}/verify`), { status: 200, data: { ok: true, simulated: true } });
  assert.deepEqual(await call("POST", `/api/social/${pending.id}/verify`), { status: 400, data: { error: "Ce compte est déjà vérifié" } });
  s = await state();
  assert.deepEqual([s.me.socialAccounts[0].handle, s.me.socialAccounts[0].status, s.me.handles], ["amira.oran", "verified", { instagram: "@amira.style", tiktok: "@amira.oran" }]);
  assert.match(s.me.socialAccounts[0].verifiedAt, /^\d{4}-\d{2}-\d{2}T/);
  // Le lien TikTok nomme le compte : celui d'un autre est refusé, le sien accepté (casse indifférente).
  assert.deepEqual(await clip("https://www.tiktok.com/@amira.style/video/7300000000000000077"), { status: 400, data: { error: "Ce lien ne vient pas de votre compte TikTok vérifié (@amira.oran)" } });
  assert.equal((await clip("https://www.tiktok.com/@Amira.Oran/video/7300000000000000077")).status, 201);

  // Un compte vérifié par un clipper ne peut pas l'être par un autre (à l'ajout comme à la vérification).
  await login("lina@loop.demo");
  assert.deepEqual(await call("POST", "/api/social", { platform: "Instagram", handle: "@amira.style" }), { status: 400, data: { error: "Ce compte est déjà vérifié par un autre clipper" } });
  const linaFb = await call("POST", "/api/social", { platform: "Facebook", handle: "facebook.com/DzSketchs" });
  assert.equal(linaFb.status, 201);
  assert.notEqual(linaFb.data.code, pending.code);
  await login("amira@loop.demo");
  const amiraFb = await call("POST", "/api/social", { platform: "Facebook", handle: "dzsketchs" });
  assert.equal((await call("POST", `/api/social/${amiraFb.data.id}/verify`)).status, 200);
  await login("lina@loop.demo");
  assert.deepEqual(await call("POST", `/api/social/${linaFb.data.id}/verify`), { status: 400, data: { error: "Ce compte est déjà vérifié par un autre clipper" } });
  // Le compte d'un autre clipper reste introuvable (vérification, retrait).
  assert.deepEqual(await call("POST", `/api/social/${amiraFb.data.id}/verify`), { status: 404, data: { error: "Compte introuvable" } });
  assert.deepEqual(await call("DELETE", `/api/social/${amiraFb.data.id}`), { status: 404, data: { error: "Compte introuvable" } });

  // Retrait : un compte en attente disparaît ; un compte vérifié aussi, avec son « @compte », et ses clips sont refusés.
  assert.equal((await call("DELETE", `/api/social/${linaFb.data.id}`)).status, 200);
  await login("amira@loop.demo");
  assert.equal((await call("DELETE", `/api/social/${pending.id}`)).status, 200);
  s = await state();
  assert.deepEqual([s.me.socialAccounts.map((a: Social) => a.platform), s.me.handles], [["Instagram", "Facebook"], { instagram: "@amira.style", facebook: "@dzsketchs" }]);
  assert.deepEqual(await clip("https://www.tiktok.com/@amira.oran/video/7300000000000000078"), { status: 400, data: { error: "Vérifiez d'abord votre compte TikTok (Profil → Comptes sociaux)" } });
  // Le profil ne modifie plus les comptes (ils suivent les comptes vérifiés).
  assert.equal((await call("PATCH", "/api/me", { handles: { tiktok: "@nimporte" } })).status, 200);
  assert.deepEqual((await state()).me.handles, { instagram: "@amira.style", facebook: "@dzsketchs" });

  // L'admin voit les comptes de chaque clipper et l'activité ; une agence ne peut pas en ajouter.
  await login("admin@loop.demo", "AdminLoop2026");
  s = await state();
  const amira = s.users.find((u: { email: string }) => u.email === "amira@loop.demo");
  assert.deepEqual(amira.socialAccounts.map((a: Social) => `${a.platform} @${a.handle} ${a.status}`), ["Instagram @amira.style verified", "Facebook @dzsketchs verified"]);
  assert.ok(s.users.filter((u: { role: string }) => u.role !== "clipper").every((u: { socialAccounts?: unknown }) => u.socialAccounts === undefined));
  assert.deepEqual(s.activity.slice(0, 3).map((a: { text: string }) => a.text), [
    "Amira Khelifi a retiré son compte TikTok @amira.oran.", "Amira Khelifi a vérifié son compte Facebook @dzsketchs.", "Amira Khelifi a soumis le clip « Tribunes en folie » (Derby Algérois).",
  ]);
  assert.equal((await call("POST", "/api/social", { platform: "TikTok", handle: "equipe" })).status, 403);
  await login("agence@loop.demo");
  assert.equal((await call("POST", "/api/social", { platform: "TikTok", handle: "tassili" })).status, 403);
  // Une agence ne reçoit pas les comptes sociaux (ni les codes) des auteurs de ses clips.
  assert.ok(!JSON.stringify(await state()).includes("socialAccounts"));
});

test("relevé des vues : bouton de l'admin, relevé dû toutes les 6 heures, historique et risque réservés à l'admin", async () => {
  type Day = { day: string; views: number; likes: number | null; gain: number | null };
  type Pub = { id: string; title: string; platform: string; status: string; views: number; likes: number | null; paid: number; checkedAt: string | null; riskScore?: number; riskFlags?: string[]; history?: Day[] };
  await offlineApi.reset();
  await login("admin@loop.demo", "AdminLoop2026");
  const s0 = await state();
  // Données d'exemple : dernier relevé il y a 2 heures (pas de relevé à l'ouverture), 11 clips suivis, tout est simulé.
  assert.deepEqual([s0.tracking.everyHours, s0.tracking.simulated, s0.tracking.summary], [6, ["TikTok", "Instagram", "YouTube", "Facebook"], { by: "cron", total: 11, updated: 11, simulated: 11, failed: 0, unconfigured: 0 }]);
  assert.ok(Math.abs(Date.now() - 2 * 3_600_000 - Date.parse(s0.tracking.lastRunAt)) < 60_000);
  // Hors ligne, rien n'est « non configuré » ni sans API : tout est simulé dans le navigateur.
  assert.deepEqual([s0.tracking.unconfigured, s0.tracking.unavailable], [[], []]);
  const byTitle = (list: Pub[], title: string, platform?: string) => list.find((p) => p.title === title && (!platform || p.platform === platform))!;
  const pubs0: Pub[] = await adminClips();
  // Clip suspect : pic de vues soudain et très peu de likes (80) ; l'Instagram du but de la 89e : peu de likes (35).
  const suspect = byTitle(pubs0, "Quand ta mère trouve ton bulletin");
  assert.deepEqual([suspect.riskScore, suspect.riskFlags], [80, ["Pic de vues soudain", "Beaucoup de vues, peu de likes"]]);
  assert.deepEqual([byTitle(pubs0, "But de la 89e en slow-motion", "Instagram").riskScore, byTitle(pubs0, "Ambiance des tribunes").riskScore], [35, 0]);
  // Historique jour par jour (14 jours au plus) : le dernier jour porte le dernier relevé, le pic y est visible.
  assert.ok(pubs0.every((p) => p.history!.length <= 14 && new Set(p.history!.map((h) => h.day)).size === p.history!.length));
  assert.equal(suspect.history!.at(-1)!.views, suspect.views);
  assert.ok(suspect.history!.at(-1)!.gain! > 5000 && suspect.likes! < suspect.views * 0.005);

  // Bouton de l'admin : seuls les clips suivis (en attente, ou validés depuis moins de 7 jours) sont relevés.
  const run = await call("POST", "/api/admin/track-views");
  assert.equal(run.status, 200);
  // La semaine écoulée est déjà clôturée (données d'exemple) : aucune clôture du classement.
  assert.deepEqual({ ...run.data, at: undefined }, { ok: true, by: "admin", total: 11, updated: 11, simulated: 11, failed: 0, unconfigured: 0, at: undefined, closedWeeks: [] });
  const s1 = await state(), pubs1: Pub[] = await adminClips(), today = new Date().toISOString().slice(0, 10);
  for (const p of pubs1) {
    const before = pubs0.find((x) => x.id === p.id)!;
    const tracked = p.status === "En attente" || ["But de la 89e en slow-motion", "Mon café du matin à Alger", "Brunch à Oran", "Les plus beaux arrêts du gardien", "Café et croissant au ralenti", "Le prof de maths le jour du bac", "Le chant des supporters en 4K"].includes(p.title);
    if (tracked) {
      assert.ok(p.views >= before.views && Date.now() - Date.parse(p.checkedAt!) < 60_000, p.title);
      assert.deepEqual(p.history!.at(-1), { ...p.history!.at(-1)!, day: today, views: p.views, likes: p.likes });
    } else assert.deepEqual([p.views, p.checkedAt], [before.views, before.checkedAt], p.title);
  }
  assert.ok(pubs1.reduce((n, p) => n + p.views, 0) > pubs0.reduce((n, p) => n + p.views, 0));
  assert.equal(byTitle(pubs1, "Le taxi clandestin").views, byTitle(pubs0, "Le taxi clandestin").views);
  // Clip validé encore dans sa fenêtre de gains : ses vues supplémentaires sont payées.
  assert.ok(byTitle(pubs1, "But de la 89e en slow-motion", "TikTok").paid > byTitle(pubs0, "But de la 89e en slow-motion", "TikTok").paid);
  assert.equal(s1.activity[0].text, `Vues relevées par Équipe ${BRAND_NAME} : 11 clips mis à jour.`);
  assert.equal(s1.tracking.summary.by, "admin");

  // Saisie de l'équipe avec les likes : le score est recalculé (le pic reste, les likes ne sont plus suspects).
  const s = byTitle(pubs1, "Quand ta mère trouve ton bulletin");
  assert.deepEqual(await call("POST", `/api/clips/${s.id}/views`, { views: s.views + 100, likes: 4000 }), { status: 200, data: { ok: true } });
  let after = byTitle(await adminClips(), s.title);
  assert.deepEqual([after.views, after.likes, after.riskScore, after.riskFlags], [s.views + 100, 4000, 45, ["Pic de vues soudain"]]);
  assert.equal(after.history!.filter((h: Day) => h.day === today).length, 1);
  // Sans likes : ceux connus sont gardés. Vues en baisse ou likes invalides : refusés.
  assert.equal((await call("POST", `/api/clips/${s.id}/views`, { views: s.views + 200 })).status, 200);
  after = byTitle(await adminClips(), s.title);
  assert.deepEqual([after.views, after.likes], [s.views + 200, 4000]);
  assert.deepEqual(await call("POST", `/api/clips/${s.id}/views`, { views: 10 }), { status: 400, data: { error: "Le nombre de vues ne peut pas diminuer" } });
  assert.equal((await call("POST", `/api/clips/${s.id}/views`, { views: s.views + 300, likes: -1 })).status, 400);

  // Clipper et agence (ses clips reçus arrivent page par page) : ni score, ni signaux, ni historique, ni relevé ; le bouton
  // leur est refusé.
  for (const [email, password] of [["lina@loop.demo", undefined], ["agence@loop.demo", undefined]] as const) {
    await login(email, password);
    const other = await state(), clips = email.startsWith("agence") ? (await call("GET", "/api/agency/clips")).data.items : other.publications;
    assert.ok(clips.length > 0 && clips.every((p: Pub) => !("riskScore" in p) && !("riskFlags" in p) && !("history" in p) && "likes" in p && "checkedAt" in p), email);
    assert.equal(other.tracking, undefined);
    assert.equal((await call("POST", "/api/admin/track-views")).status, 403);
  }

  // Version autonome sans tâche planifiée : à l'ouverture, le relevé est lancé si le dernier a plus de 6 heures, puis enregistré.
  await login("lina@loop.demo");
  const store = JSON.parse(storage.get(STORAGE_KEY)!);
  store.jobRuns[0].lastRunAt = Date.now() - 7 * 3_600_000;
  storage.set(STORAGE_KEY, JSON.stringify(store));
  const lina = await state();
  assert.ok(lina.publications.some((p: Pub) => Date.now() - Date.parse(p.checkedAt!) < 60_000));
  const saved = JSON.parse(storage.get(STORAGE_KEY)!).jobRuns[0];
  assert.deepEqual([saved.summary.by, saved.summary.total], ["auto", 11]);
  assert.ok(Date.now() - saved.lastRunAt < 60_000);
  // Relevé récent : rien n'est relancé au chargement suivant.
  await state();
  assert.equal(JSON.parse(storage.get(STORAGE_KEY)!).jobRuns[0].lastRunAt, saved.lastRunAt);
  // Adresse de la tâche planifiée du serveur, ouverte hors ligne.
  const cron = await call("GET", "/api/cron/views");
  assert.deepEqual([cron.status, cron.data.by, cron.data.total], [200, "cron", 11]);
  assert.equal(JSON.parse(storage.get(STORAGE_KEY)!).jobRuns[0].summary.by, "cron");
});

test("recours : un clip refusé contesté une seule fois, accepté (clip validé et payé) ou refusé avec un motif", async () => {
  type Appeal = { id: string; publicationId: string; userId: string; message: string; proof: string; status: string; decisionNote: string | null; decidedAt: string | null; decidedBy?: string | null };
  type Pub = { id: string; title: string; status: string; paid: number; campaign: string };
  type Note = { text: string; link: string | null };
  await offlineApi.reset();
  // Données d'exemple : Lina conteste le refus de « Sketch du marché » (capture d'écran jointe), en attente de l'équipe.
  await login("lina@loop.demo");
  let s = await state();
  const sketch: Pub = s.publications.find((p: Pub) => p.title === "Sketch du marché");
  const rire = s.campaigns.find((c: { title: string }) => c.title === "Les Sketchs du Bled");
  assert.equal(sketch.status, "Refusée");
  const seeded: Appeal = s.appeals[0];
  assert.deepEqual([s.appeals.length, seeded.publicationId, seeded.status, seeded.decisionNote, "decidedBy" in seeded], [1, sketch.id, "En attente", null, false]);
  assert.match(seeded.proof, /^data:image\/jpeg;base64,\/9j\//);
  assert.match(seeded.message, /^La musique de ce sketch vient de la bibliothèque audio/);
  // Une seule contestation par clip.
  assert.deepEqual(await call("POST", `/api/clips/${sketch.id}/appeal`, { message: "Une deuxième contestation du même clip.", proof: PNG }), { status: 400, data: { error: "Vous avez déjà contesté ce clip" } });

  // L'équipe est prévenue (lien vers le recours dans la modération) ; motif obligatoire pour décider.
  await login("admin@loop.demo", "AdminLoop2026");
  s = await state();
  const adminId = s.me.id, spent = s.campaigns.find((c: { id: string }) => c.id === rire.id).spent;
  assert.equal(s.notifications.find((n: Note) => n.text === "Lina Mansouri conteste le refus du clip « Sketch du marché ».").link, `#/admin/moderation/${seeded.id}`);
  assert.deepEqual([s.appeals.length, s.appeals[0].decidedBy], [1, null]);
  assert.deepEqual(await call("POST", `/api/appeals/${seeded.id}/review`, { approve: true, reason: " ok " }), { status: 400, data: { error: "Indiquez le motif de votre décision (3 caractères minimum)" } });
  assert.deepEqual(await call("POST", `/api/appeals/${seeded.id}/review`, { approve: true }), { status: 400, data: { error: "Motif manquant" } });
  assert.deepEqual(await call("POST", "/api/appeals/inconnu/review", { approve: true, reason: "Preuve vérifiée" }), { status: 404, data: { error: "Recours introuvable" } });

  // Accepté : le clip est validé et payé comme à une validation normale (4 100 vues à 125 DA les 1 000 : 512 DA).
  const reason = "Musique libre de droits : la licence a été vérifiée";
  assert.deepEqual(await call("POST", `/api/appeals/${seeded.id}/review`, { approve: true, reason }), { status: 200, data: { ok: true } });
  s = await state();
  const validated: Pub = s.publications.find((p: Pub) => p.id === sketch.id);
  assert.deepEqual([validated.status, validated.paid, s.campaigns.find((c: { id: string }) => c.id === rire.id).spent - spent], ["Validée", 512, 512]);
  assert.deepEqual([s.appeals[0].status, s.appeals[0].decisionNote, s.appeals[0].decidedBy], ["Acceptée", reason, adminId]);
  assert.match(s.appeals[0].decidedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(s.activity[0].text, `Recours de Lina Mansouri sur « Sketch du marché » accepté par Équipe ${BRAND_NAME} : clip validé (512 DA).`);
  assert.deepEqual(await call("POST", `/api/appeals/${seeded.id}/review`, { approve: false, reason: "Changement d'avis" }), { status: 400, data: { error: "Ce recours a déjà été traité" } });
  // Le clipper reçoit la décision et son motif (lien vers le clip) et le gain, retirable après la rétention.
  await login("lina@loop.demo");
  s = await state();
  const notes = s.notifications.slice(0, 2).map((n: Note) => [n.text, n.link]);
  assert.deepEqual(notes.find(([text]: string[]) => text.startsWith("Recours")), [`Recours accepté pour « Sketch du marché » : le clip est validé. ${reason}.`, `#/clipper/publications/${sketch.id}`]);
  assert.ok(notes.some(([text]: string[]) => text === "+512 DA pour « Sketch du marché ». Retirable dans 3 jours."));
  assert.deepEqual([s.transactions[0].type, s.transactions[0].amount, s.transactions[0].label], ["gain", 512, "Les Sketchs du Bled"]);
  assert.deepEqual([s.appeals[0].status, s.appeals[0].decisionNote], ["Acceptée", reason]);
  assert.deepEqual(await call("POST", `/api/clips/${sketch.id}/appeal`, { message: "Je conteste encore une fois ce clip.", proof: PNG }), { status: 400, data: { error: "Seul un clip refusé peut être contesté" } });

  // Nouveau clip refusé : contrôles de la contestation, puis refus du recours (définitif).
  const sent = await call("POST", "/api/clips", { campaignId: rire.id, title: "Le prof de maths", links: [{ platform: "TikTok", url: "https://www.tiktok.com/@lina.lol/video/7300000000000009001" }] });
  assert.equal(sent.status, 201);
  const clipId: string = sent.data.id, appeal = (body: unknown) => call("POST", `/api/clips/${clipId}/appeal`, body);
  const message = "Mes vues viennent d'un partage par une page d'humour, pas d'un achat.";
  assert.deepEqual(await appeal({ message, proof: PNG }), { status: 400, data: { error: "Seul un clip refusé peut être contesté" } });
  await login("admin@loop.demo", "AdminLoop2026");
  assert.equal((await call("POST", `/api/clips/${clipId}/review`, { approve: false, reason: "Vues suspectes ou achetées" })).status, 200);
  await login("lina@loop.demo");
  assert.deepEqual(await appeal({ message: "Pas d'accord.", proof: PNG }), { status: 400, data: { error: "Expliquez votre contestation en 20 caractères au moins" } });
  assert.deepEqual(await appeal({ message: "x".repeat(1001), proof: PNG }), { status: 400, data: { error: "Message trop long (1 000 caractères maximum)" } });
  assert.deepEqual(await appeal({ message }), { status: 400, data: { error: "Ajoutez une capture d'écran comme preuve" } });
  assert.deepEqual(await appeal({ message, proof: "" }), { status: 400, data: { error: "Ajoutez une capture d'écran comme preuve" } });
  assert.deepEqual(await appeal({ message, proof: "data:image/png;base64,AAAAAAAAAAAAAAAA" }), { status: 400, data: { error: "Image invalide (JPEG, PNG ou WebP)" } });
  await login("yacine@loop.demo");
  assert.deepEqual(await appeal({ message, proof: PNG }), { status: 404, data: { error: "Clip introuvable" } });
  await login("agence@loop.demo");
  assert.equal((await appeal({ message, proof: PNG })).status, 403);
  await login("lina@loop.demo");
  const created = await appeal({ message: `  ${message}  `, proof: PNG });
  assert.equal(created.status, 201);
  assert.deepEqual(await appeal({ message, proof: PNG }), { status: 400, data: { error: "Vous avez déjà contesté ce clip" } });
  s = await state();
  assert.deepEqual([s.appeals[0].id, s.appeals[0].message, s.appeals[0].proof, s.appeals[0].status], [created.data.id, message, PNG, "En attente"]);
  // Seule l'équipe décide.
  assert.equal((await call("POST", `/api/appeals/${created.data.id}/review`, { approve: true, reason: "Je valide moi-même" })).status, 403);
  await login("admin@loop.demo", "AdminLoop2026");
  assert.equal((await state()).notifications[0].link, `#/admin/moderation/${created.data.id}`);
  // Acceptation impossible (seuil non atteint : aucune vue) : l'erreur est renvoyée et le recours reste en attente.
  const refused = await call("POST", `/api/appeals/${created.data.id}/review`, { approve: true, reason: "Partage vérifié" });
  assert.equal(refused.status, 400);
  assert.match(refused.data.error, /^Seuil non atteint : 2\s000 vues minimum$/);
  assert.equal((await state()).appeals.find((a: Appeal) => a.id === created.data.id).status, "En attente");
  const no = "Les vues achetées restent visibles sur la courbe du clip";
  assert.deepEqual(await call("POST", `/api/appeals/${created.data.id}/review`, { approve: false, reason: no }), { status: 200, data: { ok: true } });
  s = await state();
  assert.deepEqual([s.publications.find((p: Pub) => p.id === clipId).status, s.appeals[0].status, s.appeals[0].decisionNote], ["Refusée", "Refusée", no]);
  assert.equal(s.activity[0].text, `Recours de Lina Mansouri sur « Le prof de maths » refusé par Équipe ${BRAND_NAME}.`);
  await login("lina@loop.demo");
  s = await state();
  assert.deepEqual([s.notifications[0].text, s.notifications[0].link], [`Recours refusé pour « Le prof de maths » : ${no}.`, `#/clipper/publications/${clipId}`]);
  // Définitif : le clip ne peut plus être contesté.
  assert.deepEqual(await appeal({ message, proof: PNG }), { status: 400, data: { error: "Vous avez déjà contesté ce clip" } });

  // Une agence ne voit aucun recours (ni message, ni preuve) ; un autre clipper ne voit pas ceux de Lina.
  await login("agence@loop.demo");
  assert.deepEqual((await state()).appeals, []);
  await login("yacine@loop.demo");
  assert.deepEqual((await state()).appeals, []);
});

test("paiement en ligne Edahabia / CIB (simulé) : crédit ajouté au paiement, annulation, pas de confirmation manuelle", async () => {
  type Tx = { id: string; ref: string; type: string; status: string; method: string; label: string; provider: string | null; providerRef?: string | null; amount: number };
  await login("agence@loop.demo");
  let s = await state();
  const credit = s.me.credit;
  assert.deepEqual(s.payments, { simulated: true });
  // Recharge en ligne d'exemple : payée par carte Edahabia, validée par Chargily.
  assert.ok(s.transactions.some((t: Tx) => t.provider === "chargily" && t.status === "Validé" && t.method === "carte Edahabia"));
  // Edahabia et CIB ne s'annoncent plus à la main ; le paiement en ligne n'accepte qu'elles.
  assert.deepEqual(await call("POST", "/api/credit", { amount: 50000, method: "carte CIB" }), { status: 400, data: { error: "Carte Edahabia ou CIB : utilisez le paiement en ligne" } });
  assert.deepEqual(await call("POST", "/api/credit/checkout", { amount: 50000, method: "virement bancaire" }), { status: 400, data: { error: "Paiement en ligne : carte Edahabia ou CIB" } });
  assert.deepEqual(await call("POST", "/api/credit/checkout", { amount: 5000, method: "carte CIB" }), { status: 400, data: { error: "Recharge minimum : 10 000 DA" } });

  // 1. Paiement accepté : la recharge est créée en cours, la page simulée la valide et crédite l'agence.
  const paid = await call("POST", "/api/credit/checkout", { amount: 120000, method: "carte CIB" });
  assert.equal(paid.status, 201);
  assert.equal(paid.data.checkoutUrl, `#/agence/paiement/${paid.data.id}`);
  assert.equal(paid.data.simulated, true);
  s = await state();
  let tx = s.transactions.find((t: Tx) => t.id === paid.data.id);
  assert.deepEqual([tx.status, tx.provider, tx.label, tx.ref, s.me.credit], ["En cours", "chargily", "Recharge par carte CIB", paid.data.ref, credit]);
  assert.equal("providerRef" in tx, false);
  assert.deepEqual(await call("POST", `/api/credit/checkout/${paid.data.id}`), { status: 200, data: { ok: true, status: "En cours", checkoutUrl: `#/agence/paiement/${paid.data.id}` } });
  // Seule l'agence propriétaire paie sa recharge.
  await login("djurdjura@loop.demo");
  assert.deepEqual(await call("POST", `/api/payments/simulate/${paid.data.id}`, { paid: true }), { status: 404, data: { error: "Paiement introuvable" } });
  await login("agence@loop.demo");
  assert.deepEqual(await call("POST", `/api/payments/simulate/${paid.data.id}`, { paid: true }), { status: 200, data: { ok: true } });
  s = await state();
  tx = s.transactions.find((t: Tx) => t.id === paid.data.id);
  assert.deepEqual([tx.status, s.me.credit], ["Validé", credit + 120000]);
  assert.deepEqual([s.notifications[0].text, s.notifications[0].link], ["Votre recharge de 120 000 DA a été validée.", `#/agence/budget/${paid.data.id}`]);
  // Déjà payée : ni deuxième paiement, ni deuxième crédit.
  assert.deepEqual(await call("POST", `/api/payments/simulate/${paid.data.id}`, { paid: true }), { status: 400, data: { error: "Ce paiement a déjà été traité" } });
  assert.deepEqual(await call("POST", `/api/credit/checkout/${paid.data.id}`), { status: 200, data: { ok: true, status: "Validé", checkoutUrl: null } });
  assert.equal((await state()).me.credit, credit + 120000);

  // 2. Paiement annulé : recharge refusée, aucun crédit.
  const canceled = await call("POST", "/api/credit/checkout", { amount: 80000, method: "carte Edahabia" });
  assert.deepEqual(await call("POST", `/api/payments/simulate/${canceled.data.id}`, { paid: false }), { status: 200, data: { ok: true } });
  s = await state();
  assert.deepEqual([s.transactions.find((t: Tx) => t.id === canceled.data.id).status, s.me.credit], ["Refusé", credit + 120000]);
  assert.equal(s.notifications[0].text, "Paiement en ligne annulé ou refusé : votre recharge de 80 000 DA n'a pas été créditée.");
  assert.deepEqual(await call("POST", `/api/payments/simulate/${canceled.data.id}`, { paid: true }), { status: 400, data: { error: "Ce paiement a déjà été traité" } });
  // Le webhook n'existe pas sans clé Chargily (toujours le cas hors ligne).
  assert.deepEqual(await call("POST", "/api/payments/chargily/webhook", { type: "checkout.paid" }), { status: 503, data: { error: "Paiement en ligne non configuré" } });

  // 3. L'équipe : un paiement en ligne en cours ne se confirme ni ne se refuse à la main ; un virement, si.
  const pending = await call("POST", "/api/credit/checkout", { amount: 60000, method: "carte CIB" });
  const transfer = await call("POST", "/api/credit", { amount: 70000, method: "virement bancaire" });
  await login("admin@loop.demo", "AdminLoop2026");
  s = await state();
  assert.deepEqual(s.payments, { simulated: true });
  assert.equal(s.transactions.find((t: Tx) => t.id === pending.data.id).providerRef, null);
  assert.ok(s.notifications.some((n: { text: string; link: string }) => n.text === `Tassili Sport a payé en ligne une recharge de 120 000 DA par carte CIB (réf. ${paid.data.ref}).` && n.link === `#/admin/retraits/${paid.data.id}`));
  assert.ok(s.activity.some((a: { text: string }) => a.text === "Recharge de 120 000 DA payée en ligne par Tassili Sport (carte CIB, Chargily)."));
  for (const approve of [true, false]) {
    assert.deepEqual(await call("POST", `/api/transactions/${pending.data.id}/review`, approve ? { approve, expectedAmount: 60000 } : { approve, reason: "Paiement non reçu" }), { status: 400, data: { error: "Paiement en ligne : confirmé automatiquement par Chargily" } });
  }
  assert.equal((await call("POST", `/api/payments/simulate/${pending.data.id}`, { paid: true })).status, 403);
  const manual = s.transactions.find((t: Tx) => t.ref === transfer.data.ref);
  assert.deepEqual(await call("POST", `/api/transactions/${manual.id}/review`, { approve: true, expectedAmount: 70000 }), { status: 200, data: { ok: true } });
  await login("agence@loop.demo");
  s = await state();
  assert.deepEqual([s.transactions.find((t: Tx) => t.id === pending.data.id).status, s.transactions.find((t: Tx) => t.id === manual.id).status, s.me.credit], ["En cours", "Validé", credit + 120000 + 70000]);
});

test("factures et reçus PDF, export CSV des transactions", async () => {
  type Tx = { id: string; ref: string; type: string; status: string; amount: number; document: string | null };
  const raw = async (path: string) => {
    const res = await offlineApi.fetch(path, { method: "GET" });
    return { status: res.status, type: res.headers.get("Content-Type"), disposition: res.headers.get("Content-Disposition"), bytes: new Uint8Array(await res.arrayBuffer()) };
  };
  const latin1 = (b: Uint8Array) => Array.from(b, (x) => String.fromCharCode(x)).join("");
  // Données d'exemple : la recharge Edahabia de Tassili a sa facture, le retrait versé de Yacine son reçu.
  await login("agence@loop.demo");
  let s = await state();
  const online = s.transactions.find((t: Tx) => t.type === "recharge" && t.status === "Validé" && t.amount === 300000);
  assert.match(online.document, /^FAC-\d{4}-\d{5}$/);
  assert.ok(s.transactions.filter((t: Tx) => t.status !== "Validé").every((t: Tx) => t.document === null));
  const pdf = await raw(`/api/transactions/${online.id}/document`);
  assert.deepEqual([pdf.status, pdf.type, pdf.disposition], [200, "application/pdf", `attachment; filename="${online.document}.pdf"`]);
  const text = latin1(pdf.bytes);
  assert.ok(text.startsWith("%PDF-1.4") && text.endsWith("%%EOF\n"));
  // Une transaction sans document (en cours), ou celle d'un autre compte : 404.
  const pending = await call("POST", "/api/credit", { amount: 50000, method: "virement bancaire" });
  const pendingTx = (await state()).transactions.find((t: Tx) => t.ref === pending.data.ref);
  assert.deepEqual(await call("GET", `/api/transactions/${pendingTx.id}/document`), { status: 404, data: { error: "Aucun document pour cette transaction" } });
  await login("yacine@loop.demo");
  s = await state();
  const payout = s.transactions.find((t: Tx) => t.type === "retrait" && t.status === "Validé");
  assert.match(payout.document, /^REC-\d{4}-00001$/);
  assert.equal((await raw(`/api/transactions/${payout.id}/document`)).status, 200);
  assert.deepEqual(await call("GET", `/api/transactions/${online.id}/document`), { status: 404, data: { error: "Transaction introuvable" } });
  assert.equal((await call("GET", "/api/admin/transactions/export")).status, 403);
  await call("POST", "/api/auth/logout");
  assert.equal((await call("GET", `/api/transactions/${payout.id}/document`)).status, 401);

  // L'équipe : validation d'une recharge (facture) et d'un retrait (reçu), numéros suivants ; rien pour un refus. Son
  // historique des opérations arrive page par page (GET /api/admin/transactions) : son état n'a que celles en cours.
  await login("yacine@loop.demo");
  await call("POST", "/api/withdrawals", { amount: 2000 });
  await login("admin@loop.demo", "AdminLoop2026");
  s = await state();
  const yacineId = s.users.find((u: { email: string }) => u.email === "yacine@loop.demo").id;
  const wd = s.transactions.find((t: Tx & { userId: string }) => t.type === "retrait" && t.status === "En cours" && t.userId === yacineId);
  const history = async () => {
    const pages = [(await call("GET", "/api/admin/transactions?type=recharge")).data, (await call("GET", "/api/admin/transactions?type=retrait")).data];
    assert.ok(pages.every((p) => p.total <= p.pageSize), "historique d'exemple sur une page");
    return pages.flatMap((p) => p.items as Tx[]);
  };
  const year = new Date().getUTCFullYear();
  const before = (await history()).filter((t) => t.document?.startsWith("FAC-")).length;
  // Reçus déjà émis cette année : celui de Yacine et celui du premier retrait de Karim (filleul de Yacine).
  const receipts = (await history()).filter((t) => t.document?.startsWith(`REC-${year}-`)).length;
  assert.equal((await call("POST", `/api/transactions/${pendingTx.id}/review`, { approve: true, expectedAmount: Math.abs(pendingTx.amount) })).status, 200);
  assert.equal((await call("POST", `/api/transactions/${wd.id}/review`, { approve: true, expectedAmount: 2000 })).status, 200);
  const done = await history();
  assert.equal(done.find((t) => t.id === pendingTx.id)!.document, `FAC-${year}-${String(before + 1).padStart(5, "0")}`);
  assert.equal(done.find((t) => t.id === wd.id)!.document, `REC-${year}-${String(receipts + 1).padStart(5, "0")}`);
  // L'équipe télécharge le document de n'importe quel compte.
  assert.equal((await raw(`/api/transactions/${wd.id}/document`)).status, 200);

  // Export CSV : BOM, « ; », gains compris, filtres.
  const csv = await offlineApi.fetch("/api/admin/transactions/export", { method: "GET" });
  assert.equal(csv.headers.get("Content-Type"), "text/csv; charset=utf-8");
  assert.match(csv.headers.get("Content-Disposition") ?? "", new RegExp(`^attachment; filename="${BRAND_SLUG}-transactions-\\d{4}-\\d{2}-\\d{2}\\.csv"$`));
  const body = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await csv.arrayBuffer());
  assert.ok(body.startsWith("\ufeffRéférence;Date;Heure;Type;Utilisateur;Email;Rôle;Libellé;Montant (DA);Frais (DA);Statut;Moyen;Document;Catégorie\r\n"));
  const rows = body.trim().split("\r\n").slice(1).map((l) => l.split(";"));
  assert.ok(rows.some((r) => r[3] === "Gain"));
  assert.ok(rows.some((r) => r[0] === online.ref && r[12] === online.document && r[8] === "300000"));
  const filtered = await offlineApi.fetch(`/api/admin/transactions/export?type=retrait&status=Valid%C3%A9&from=2000-01-01&to=${new Date().toISOString().slice(0, 10)}`, { method: "GET" });
  const only = (await filtered.text()).trim().split("\r\n").slice(1).map((l) => l.split(";"));
  assert.ok(only.length >= 2 && only.every((r) => r[3] === "Retrait" && r[10] === "Validé" && /^REC-/.test(r[12])));
  assert.equal((await (await offlineApi.fetch("/api/admin/transactions/export?from=2999-01-01", { method: "GET" })).text()).trim().split("\r\n").length, 1);
  assert.deepEqual(await call("GET", "/api/admin/transactions/export?type=bonus"), { status: 400, data: { error: "Type de transaction invalide" } });
  assert.deepEqual(await call("GET", "/api/admin/transactions/export?from=2026-13-45"), { status: 400, data: { error: "Date de début invalide (AAAA-MM-JJ)" } });
  assert.deepEqual(await call("GET", "/api/admin/transactions/export?from=2026-10-02&to=2026-10-01"), { status: 400, data: { error: "La date de début doit précéder la date de fin" } });
});

test("messagerie par campagne : question du clipper, réponse de l'agence ou de l'équipe, lecture et accès", async () => {
  type Thread = { id: string; campaignId: string; clipperId: string; unread: number; awaiting: boolean; messages: { senderId: string; fromClipper: boolean; body: string; read: boolean }[] };
  type Note = { text: string; link: string | null; unread: boolean };
  await offlineApi.reset();
  // Données d'exemple : réponse de Tassili Sport pas encore lue par Yacine (et sa notification).
  await login("yacine@loop.demo");
  let s = await state();
  const yacine = s.me.id, camp = (title: string) => s.campaigns.find((c: { title: string }) => c.title === title);
  const derby = camp("Derby Algérois"), kahwa = camp("Kahwa du matin"), maillot = camp("Nouveau maillot 2027"), festival = camp("Festival du court-métrage");
  assert.deepEqual(s.threads.map((t: Thread) => [t.campaignId, t.unread, t.awaiting]), [[derby.id, 1, false], [kahwa.id, 0, false]]);
  assert.ok(s.notifications.some((n: Note) => n.unread && n.link === `#/clipper/messages/${derby.id}` && n.text.startsWith("Réponse de Tassili Sport sur « Derby Algérois » : « Bonjour Yacine")));
  // Conversation ouverte : la réponse et sa notification sont lues.
  assert.deepEqual(await call("POST", "/api/messages/read", { campaignId: derby.id }), { status: 200, data: { ok: true } });
  s = await state();
  assert.equal(s.threads.find((t: Thread) => t.campaignId === derby.id).unread, 0);
  assert.ok(!s.notifications.some((n: Note) => n.unread && n.link === `#/clipper/messages/${derby.id}`));

  // Question sur une campagne en pause, non rejointe, d'une agence : l'agence est prévenue (extrait, lien vers la conversation).
  assert.deepEqual(await call("POST", `/api/campaigns/${festival.id}/messages`, { body: "   " }), { status: 400, data: { error: "Écrivez votre message" } });
  assert.deepEqual(await call("POST", `/api/campaigns/${festival.id}/messages`, { body: "x".repeat(1001) }), { status: 400, data: { error: "Message trop long (1 000 caractères maximum)" } });
  const question = "Bonjour, le festival accepte-t-il des extraits sous-titrés en arabe et en français pour la même vidéo publiée sur YouTube ?";
  assert.equal((await call("POST", `/api/campaigns/${maillot.id}/messages`, { body: "Le maillot existe-t-il en taille enfant ?" })).status, 201);
  assert.equal((await call("POST", `/api/campaigns/${festival.id}/messages`, { body: question })).status, 201);
  assert.equal((await call("POST", `/api/campaigns/${festival.id}/messages`, { body: "Merci d'avance !" })).status, 201);
  s = await state();
  const mine: Thread = s.threads[0];
  assert.deepEqual([mine.id, mine.awaiting, mine.messages.length, mine.messages[0].fromClipper], [`${festival.id}~${yacine}`, true, 2, true]);

  await login("djurdjura@loop.demo");
  s = await state();
  const notes = s.notifications.filter((n: Note) => n.link === `#/agence/messages/${festival.id}~${yacine}`);
  assert.deepEqual(notes.map((n: Note) => n.text), [
    "Nouveau message de Yacine Benali sur « Festival du court-métrage » : « Merci d'avance ! »",
    "Nouvelle question de Yacine Benali sur « Festival du court-métrage » : « Bonjour, le festival accepte-t-il des extraits sous-titrés… »",
  ]);
  assert.deepEqual([s.threads.length, s.threads[0].unread], [1, 2]);
  // Les clippers des conversations sont visibles par l'agence (profil public seulement).
  const author = s.users.find((u: { id: string }) => u.id === yacine);
  assert.deepEqual([author.name, author.handle, "email" in author], ["Yacine Benali", "@yacine.clips", false]);
  // Pas de premier message de l'agence : seulement une réponse à un clipper qui lui a écrit.
  const amira = (await (async () => { await login("amira@loop.demo"); return (await state()).me.id; })());
  await login("djurdjura@loop.demo");
  assert.deepEqual(await call("POST", `/api/campaigns/${festival.id}/messages`, { body: "Rejoignez notre festival !", clipperId: amira }), { status: 400, data: { error: "Vous pouvez seulement répondre à un clipper qui vous a écrit" } });
  assert.deepEqual(await call("POST", `/api/campaigns/${festival.id}/messages`, { body: "Bonjour" }), { status: 400, data: { error: "Conversation introuvable" } });
  // Accès : la conversation d'une autre agence, ou d'une campagne de LOOP, n'existe pas pour elle.
  assert.deepEqual(await call("POST", `/api/campaigns/${derby.id}/messages`, { body: "Bonjour", clipperId: yacine }), { status: 404, data: { error: "Campagne introuvable" } });
  assert.deepEqual(await call("POST", "/api/messages/read", { campaignId: kahwa.id, clipperId: yacine }), { status: 404, data: { error: "Campagne introuvable" } });
  // Réponse : vaut lecture ; le clipper est prévenu.
  assert.equal((await call("POST", `/api/campaigns/${festival.id}/messages`, { body: "Oui, les sous-titres dans les deux langues sont bienvenus.", clipperId: yacine })).status, 201);
  s = await state();
  assert.deepEqual([s.threads[0].unread, s.threads[0].awaiting], [0, false]);
  assert.ok(s.notifications.every((n: Note) => n.link !== `#/agence/messages/${festival.id}~${yacine}` || !n.unread));

  await login("yacine@loop.demo");
  s = await state();
  assert.equal(s.notifications[0].text, "Réponse de Djurdjura Médias sur « Festival du court-métrage » : « Oui, les sous-titres dans les deux langues sont bienvenus. »");
  assert.equal(s.notifications[0].link, `#/clipper/messages/${festival.id}`);
  assert.deepEqual([s.threads[0].unread, s.threads[0].messages.map((m: { read: boolean }) => m.read)], [1, [true, true, false]]);
  // Le clipper ne lit ni n'écrit pour un autre : clipperId ignoré, sa propre conversation.
  assert.equal((await call("POST", `/api/campaigns/${festival.id}/messages`, { body: "Parfait, merci !", clipperId: amira })).status, 201);
  assert.equal((await state()).threads[0].messages.length, 4);

  // Campagne de LOOP : l'équipe répond (notification commune) ; l'admin n'écrit pas sur la campagne d'une agence.
  await login("admin@loop.demo", "AdminLoop2026");
  s = await state();
  assert.deepEqual(s.threads.map((t: Thread) => t.campaignId).sort(), [kahwa.id, camp("Les Sketchs du Bled").id].sort());
  const lina: Thread = s.threads.find((t: Thread) => t.awaiting);
  assert.equal(lina.unread, 1);
  assert.deepEqual(await call("POST", `/api/campaigns/${festival.id}/messages`, { body: "Bonjour", clipperId: yacine }), { status: 403, data: { error: "Cette campagne appartient à une agence : c'est elle qui répond à ses clippers" } });
  assert.equal((await call("POST", `/api/campaigns/${lina.campaignId}/messages`, { body: "Publiez-le en vidéo classique, c'est accepté.", clipperId: lina.clipperId })).status, 201);
  await login("lina@loop.demo");
  assert.equal((await state()).notifications[0].text, `L'équipe ${BRAND_NAME} a répondu sur « Les Sketchs du Bled » : « Publiez-le en vidéo classique, c'est accepté. »`);

  // Agence : aucune conversation sur une campagne qui ne lui appartient pas ; non connecté : 401.
  await login("hoggar@loop.demo");
  assert.deepEqual((await state()).threads, []);
  await call("POST", "/api/auth/logout", {});
  assert.equal((await call("POST", `/api/campaigns/${festival.id}/messages`, { body: "Bonjour" })).status, 401);

  // Anti-spam : 30 messages par 10 minutes.
  await login("amira@loop.demo");
  for (let i = 0; i < 30; i++) assert.equal((await call("POST", `/api/campaigns/${kahwa.id}/messages`, { body: `Question ${i}` })).status, 201);
  assert.deepEqual(await call("POST", `/api/campaigns/${kahwa.id}/messages`, { body: "Encore une" }), { status: 429, data: { error: "Trop de messages envoyés, réessayez dans quelques minutes" } });
});

test("classement hebdomadaire : semaine écoulée clôturée une seule fois, primes du réglage, notifications", async () => {
  type Row = { rank: number; userId: string; name: string; views: number; prize?: number; amount?: number };
  type Tx = { id: string; type: string; label: string; amount: number; availableAt: string | null; userId: string };
  await offlineApi.reset();
  const lastWeek = weekKey(weekStart(Date.now()) - 1), n = weekNumber(lastWeek);
  // Données d'exemple : la semaine écoulée est déjà clôturée et payée ; la semaine en cours est classée en direct.
  assert.equal((await login("yacine@loop.demo")).status, 200);
  let s = await state();
  assert.equal(s.leaderboard.week, weekKey(Date.now()));
  assert.ok(s.leaderboard.top.length >= 3 && s.leaderboard.top.every((r: Row, i: number) => r.rank === i + 1 && r.views > 0 && (i === 0 || r.views <= s.leaderboard.top[i - 1].views)));
  for (const r of s.leaderboard.top) assert.deepEqual(Object.keys(r).sort(), ["avatar", "name", "prize", "rank", "userId", "views"]);
  assert.equal(s.leaderboard.me.rank, s.leaderboard.top.find((r: Row) => r.userId === s.me.id)?.rank ?? null);
  assert.equal(s.leaderboard.last.week, lastWeek);
  assert.ok(s.leaderboard.last.winners.length >= 3);
  assert.equal(s.leaderboard.history, undefined, "historique réservé à l'équipe");
  assert.ok(!JSON.stringify(s.leaderboard).includes("@loop.demo"), "aucune donnée privée des autres clippers");
  assert.equal((await login("agence@loop.demo")).status, 200);
  assert.equal((await state()).leaderboard, undefined);

  // L'équipe change les primes (10 montants exactement) et suspend un clipper : la clôture suivante en tient compte.
  await login("admin@loop.demo", "AdminLoop2026");
  assert.deepEqual(await call("PATCH", "/api/admin/settings", { weeklyPrizes: [1, 2, 3] }), { status: 400, data: { error: "Indiquez les 10 primes du classement" } });
  assert.equal((await call("PATCH", "/api/admin/settings", { weeklyPrizes: [100, -1, 0, 0, 0, 0, 0, 0, 0, 0] })).status, 400);
  const prizes = [12345, 0, 6000, 4000, 3000, 2500, 2000, 1500, 1000, 1000];
  assert.equal((await call("PATCH", "/api/admin/settings", { weeklyPrizes: prizes })).status, 200);
  let admin = await state();
  assert.deepEqual([admin.settings.weeklyPrizes, admin.leaderboard.prizes, admin.leaderboard.history.length], [prizes, prizes, 1]);
  const before = admin.leaderboard.last.winners as Row[];
  const suspended = before[0].userId;
  assert.equal((await call("PATCH", `/api/admin/users/${suspended}`, { status: "Suspendu", reason: "Fraude aux vues" })).status, 200);
  // Copie du navigateur où la semaine écoulée n'est pas encore clôturée : primes, notifications et tâche « weekly » retirées.
  const store = JSON.parse(storage.get(STORAGE_KEY)!);
  const oldPrizes = new Set(store.weeklyAwards.map((a: { transactionId: string | null }) => a.transactionId));
  store.transactions = store.transactions.filter((t: { id: string }) => !oldPrizes.has(t.id));
  store.notifications = store.notifications.filter((x: { text: string }) => !x.text.startsWith("Vous êtes "));
  store.weeklyAwards = [];
  store.jobRuns = store.jobRuns.filter((j: { name: string }) => j.name !== "weekly");
  storage.set(STORAGE_KEY, JSON.stringify(store));

  // Ouverture de l'app : la semaine écoulée est clôturée (GET /api/state), avec les primes du réglage, sans le clipper suspendu.
  admin = await state();
  const winners = admin.leaderboard.last.winners as Row[];
  assert.equal(admin.leaderboard.last.week, lastWeek);
  assert.ok(winners.length >= 2 && !winners.some((w) => w.userId === suspended));
  assert.deepEqual(winners.map((w) => w.userId), before.filter((w) => w.userId !== suspended).map((w) => w.userId));
  assert.deepEqual(winners.map((w) => w.amount), prizes.slice(0, winners.length));
  const paid = winners.filter((w) => w.amount! > 0);
  const total = paid.reduce((t, w) => t + w.amount!, 0);
  assert.equal(admin.activity[0].text, weekClosedText(lastWeek, paid.length, total));
  const saved = JSON.parse(storage.get(STORAGE_KEY)!);
  const prizeTx = () => (JSON.parse(storage.get(STORAGE_KEY)!).transactions as Tx[]).filter((t) => t.type === "gain" && t.label.startsWith("Prime classement"));
  assert.equal(prizeTx().length, paid.length, "une prime de 0 DA ne crée aucun gain");
  assert.deepEqual(saved.jobRuns.find((j: { name: string }) => j.name === "weekly").summary, { week: lastWeek, winners: paid.length, paid: total });
  // 2e : prime de 0 DA (rang enregistré, aucune transaction).
  assert.equal(saved.weeklyAwards.find((a: { rank: number }) => a.rank === 2).transactionId, null);

  // Clôturée deux fois (relevé des vues, ouverture suivante, appel direct) : rien n'est payé de plus.
  assert.deepEqual((await call("POST", "/api/admin/track-views")).data.closedWeeks, []);
  assert.deepEqual((await call("GET", "/api/cron/views")).data.closedWeeks, []);
  await state();
  const db = await load();
  assert.deepEqual(closeWeek({ db, commit: () => save(db) }, lastWeek), { week: lastWeek, closed: false, winners: 0, paid: 0 });
  assert.equal(prizeTx().length, paid.length);
  assert.equal(JSON.parse(storage.get(STORAGE_KEY)!).weeklyAwards.length, winners.length);
  // Semaine en cours : pas encore terminée.
  assert.throws(() => closeWeek({ db, commit: () => save(db) }, weekKey(Date.now())), /pas encore terminée/);

  // Le gagnant : notification avec le lien vers sa prime (en rétention 3 jours), libellé de la transaction.
  const first = winners[0], user = admin.users.find((u: { id: string }) => u.id === first.userId);
  assert.equal((await login(user.email)).status, 200);
  s = await state();
  const tx = (s.transactions as Tx[]).find((t) => t.label === `Prime classement · semaine ${n} (1er)`)!;
  assert.deepEqual([tx.amount, tx.type], [12345, "gain"]);
  assert.ok(Math.abs(Date.parse(tx.availableAt!) - Date.now() - 3 * 86_400_000) < 60_000);
  const note = s.notifications.find((x: { text: string }) => x.text === `Vous êtes 1er du classement de la semaine ${n} : +12 345 DA`);
  assert.deepEqual([note?.link, note?.unread], [`#/clipper/portefeuille/${tx.id}`, true]);
  assert.equal(s.leaderboard.last.winners[0].userId, first.userId);
});

test("classement : les vues d'une vidéo avant sa soumission ne comptent pas (vues au premier relevé)", async () => {
  await offlineApi.reset();
  await login("yacine@loop.demo");
  const mine = async () => (await state()).leaderboard.me.views as number;
  const before = await mine();
  const derby = (await state()).campaigns.find((c: { title: string }) => c.title === "Derby Algérois");
  const sent = await call("POST", "/api/clips", { campaignId: derby.id, title: "Vieille vidéo", links: [{ platform: "YouTube", url: "https://youtu.be/vieillevid1" }] });
  assert.equal(sent.status, 201);
  const id = sent.data.id as string;
  const firstViews = () => JSON.parse(storage.get(STORAGE_KEY)!).publications.find((x: { id: string }) => x.id === id).firstViews;
  assert.equal(firstViews(), null);
  // Premier relevé : la vidéo avait déjà 1 000 000 de vues à sa soumission. Le clip est validé (risque examiné).
  await login("admin@loop.demo", "AdminLoop2026");
  assert.equal((await call("POST", `/api/clips/${id}/views`, { views: 1_000_000 })).status, 200);
  assert.equal((await call("POST", `/api/clips/${id}/review`, { approve: true, confirmRisk: true })).status, 200);
  assert.equal(firstViews(), 1_000_000);
  await login("yacine@loop.demo");
  assert.equal(await mine(), before, "aucune des vues d'avant la soumission ne compte");
  // Relevé suivant : seules les 400 vues gagnées depuis comptent ; la référence ne change pas.
  await login("admin@loop.demo", "AdminLoop2026");
  assert.equal((await call("POST", `/api/clips/${id}/views`, { views: 1_000_400 })).status, 200);
  assert.equal(firstViews(), 1_000_000);
  await login("yacine@loop.demo");
  assert.equal(await mine(), before + 400);
});

test("retrait : refusé quand ses frais atteignent le montant (retrait minimum baissé) ; un ancien retrait dans ce cas est seulement rejeté", async () => {
  type Tx = { id: string; status: string };
  await offlineApi.reset();
  await login("admin@loop.demo", "AdminLoop2026");
  assert.equal((await call("PATCH", "/api/admin/settings", { minWithdraw: 50, instantFeePercent: 2, instantMinFee: 100 })).status, 200);
  await login("yacine@loop.demo");
  const before = (await state()).me.available as number;
  // 50 DA ou 100 DA en instantané : 100 DA de frais, rien ne serait versé ; 101 DA en instantané et 50 DA en standard : acceptés.
  for (const amount of [50, 100]) {
    assert.deepEqual(await call("POST", "/api/withdrawals", { amount, instant: true }),
      { status: 400, data: { error: `Les frais du retrait instantané (100 DA) atteignent le montant demandé (${amount} DA) : demandez davantage, ou un retrait standard, sans frais` } });
  }
  assert.equal((await call("POST", "/api/withdrawals", { amount: 101, instant: true })).status, 201);
  assert.equal((await call("POST", "/api/withdrawals", { amount: 50 })).status, 201);
  let s = await state();
  assert.equal(s.me.available, before - 151);
  // Retrait demandé avant ce contrôle (80 DA, 100 DA de frais) : jamais payé ; rejeté, le montant revient au solde.
  const db = await load();
  const old = insertTransaction(db, { id: newId(), ref: newRef(), userId: s.me.id, type: "retrait", label: "Retrait instantané vers BaridiMob", amount: -80, fee: 100, status: "En cours", method: "BaridiMob" });
  save(db);
  await login("admin@loop.demo", "AdminLoop2026");
  assert.deepEqual(await call("POST", `/api/transactions/${old.id}/review`, { approve: true, expectedAmount: 80, confirmRisk: true }), { status: 400, data: { error: WITHDRAWAL_FEE_TOO_HIGH } });
  assert.equal((await call("POST", `/api/transactions/${old.id}/review`, { approve: false, reason: "Frais supérieurs au montant" })).status, 200);
  await login("yacine@loop.demo");
  s = await state();
  assert.deepEqual([s.me.available, (s.transactions as Tx[]).find((t) => t.id === old.id)!.status], [before - 151, "Refusé"]);
});

test("retrait : versé sur le compte de sa demande, même si le clipper change de compte ensuite ; base d'avant ce compte", async () => {
  type Tx = { id: string; userId: string; type: string; status: string; payoutAccount: string | null };
  await offlineApi.reset();
  // Retrait d'Amira en attente (données d'exemple) : compte de son profil enregistré avec la demande.
  await login("amira@loop.demo");
  let s = await state();
  const wd = (s.transactions as Tx[]).find((t) => t.type === "retrait" && t.status === "En cours")!;
  assert.equal(wd.payoutAccount, "00799999001234567890");
  // Amira change de compte : son retrait en cours garde le compte de sa demande ; le changement est noté au journal.
  assert.equal((await call("PATCH", "/api/me", { payoutMethod: "CCP", payoutAccount: "0029999999 clé 11" })).status, 200);
  s = await state();
  assert.deepEqual([s.me.payoutAccount, (s.transactions as Tx[]).find((t) => t.id === wd.id)!.payoutAccount], ["0029999999 clé 11", "00799999001234567890"]);
  await login("admin@loop.demo", "AdminLoop2026");
  let adm = await state();
  assert.equal((adm.transactions as Tx[]).find((t) => t.id === wd.id)!.payoutAccount, "00799999001234567890");
  assert.ok(adm.activity.some((a: { text: string }) => a.text === "Amira Khelifi a changé de compte de retrait : ses retraits en cours restent versés sur le compte de leur demande."));
  // L'équipe paie ce retrait (sur le compte de la demande) ; la prime de parrainage de Yacine est versée (aucun compte commun).
  assert.equal((await call("POST", `/api/transactions/${wd.id}/review`, { approve: true, expectedAmount: 2000 })).status, 200);
  adm = await state();
  assert.ok(adm.activity.some((a: { text: string }) => a.text === "Prime de parrainage de 1 000 DA versée à Yacine Benali (premier retrait de Amira Khelifi)."));
  // Nouvelle demande d'Amira (après la validation de son clip en attente, gain retirable sans rétention) : son nouveau compte.
  assert.equal((await call("PATCH", "/api/admin/settings", { holdDays: 0 })).status, 200);
  const amiraClip = (await adminClips()).find((p: { userId: string; status: string }) => p.userId === wd.userId && p.status === "En attente");
  assert.equal((await call("POST", `/api/clips/${amiraClip.id}/review`, { approve: true })).status, 200);
  await login("amira@loop.demo");
  const before = new Set((await state()).transactions.map((t: Tx) => t.id));
  assert.equal((await call("POST", "/api/withdrawals", { amount: 2000 })).status, 201);
  const next = ((await state()).transactions as Tx[]).find((t) => !before.has(t.id))!;
  assert.deepEqual([next.type, next.payoutAccount], ["retrait", "0029999999 clé 11"]);

  // Base enregistrée avant le compte des retraits (comme la migration 0015) : compte actuel du profil pour chaque retrait.
  const store = JSON.parse(storage.get(STORAGE_KEY)!);
  for (const t of store.transactions) delete t.payoutAccount;
  storage.set(STORAGE_KEY, JSON.stringify(store));
  const db = await load();
  const account = (id: string) => db.users.find((u) => u.id === id)!.payoutAccount;
  for (const t of db.transactions) assert.equal(t.payoutAccount, t.type === "retrait" ? account(t.userId) : null, `${t.type} ${t.label}`);
});

test("parrainage : lien, inscription avec code, prime au premier retrait seulement, même compte de retrait", async () => {
  type User = { id: string; email: string; referralCode: string | null; referredBy: string | null };
  type Tx = { id: string; type: string; label: string; amount: number; status: string; userId: string; availableAt: string | null };
  await offlineApi.reset();
  await call("GET", "/api/state");
  // Lien public : prénom du parrain seulement ; code en minuscules accepté ; code inconnu : 404.
  assert.deepEqual(await call("GET", "/api/referral/yacine26"), { status: 200, data: { code: "YACINE26", firstName: "Yacine" } });
  assert.deepEqual(await call("GET", "/api/referral/ZZZZ9999"), { status: 404, data: { error: "Code de parrainage inconnu" } });
  assert.equal((await call("GET", "/api/referral/agence")).status, 404);

  // Inscription d'un clipper avec le code (email + code) : filleul de Yacine, avec son propre code.
  const signup = async (email: string, ref: unknown, role = "clipper") => {
    await call("POST", "/api/auth/logout");
    const res = await call("POST", "/api/auth/signup", { role, name: `Test ${email.split("@")[0]}`, contact: role === "agence" ? "Sara" : undefined, email, country: "Algérie", password: "Filleul2026", terms: true, adult: true, ref });
    assert.equal(res.status, 200, `${email} : ${JSON.stringify(res.data)}`);
    assert.equal((await call("POST", "/api/auth/verify", { email, code: res.data.devCode })).status, 200);
    return (await state()).me as User;
  };
  await login("admin@loop.demo", "AdminLoop2026");
  let adm = await state();
  const yacine = (adm.users as User[]).find((u) => u.email === "yacine@loop.demo")!;
  assert.equal(yacine.referralCode, "YACINE26");
  assert.deepEqual((adm.users as User[]).filter((u) => u.referredBy === yacine.id).map((u) => u.email).sort(), ["amira@loop.demo", "karim@loop.demo", "lina@loop.demo"]);
  const sami = await signup("sami@test.dz", "yacine26");
  assert.equal(sami.referredBy, yacine.id);
  assert.match(sami.referralCode!, /^[A-Z2-9]{8}$/);
  // Un code invalide, inconnu ou d'un autre format n'empêche jamais l'inscription : il est ignoré.
  for (const [email, ref] of [["nadia@test.dz", "ZZZZ9999"], ["omar@test.dz", "!!pas un code!!"], ["rym@test.dz", 42], ["walid@test.dz", "x".repeat(500)]] as const) {
    assert.equal((await signup(email, ref)).referredBy, null, email);
  }
  // Une agence n'est jamais filleule (ni n'a de code) ; le code d'un filleul fonctionne aussi.
  assert.deepEqual(await signup("studio@test.dz", "YACINE26", "agence").then((u) => [u.referredBy, u.referralCode]), [null, null]);
  assert.equal((await signup("ines@test.dz", sami.referralCode)).referredBy, sami.id);
  // Connexion Google simulée : même règle, le code passe par la connexion simulée.
  await call("POST", "/api/auth/logout");
  assert.equal((await call("POST", "/api/auth/oauth/demo", { provider: "google", name: "Amine Bensalem", email: "amine@gmail.com", role: "clipper", mode: "signup", ref: "YACINE26" })).status, 200);
  assert.equal((await state()).me.referredBy, yacine.id);

  // Prime du réglage (modifiée par l'équipe) au premier retrait validé d'Amira, en attente dans les données d'exemple.
  await login("admin@loop.demo", "AdminLoop2026");
  assert.deepEqual(await call("PATCH", "/api/admin/settings", { referralBonus: -5 }), { status: 400, data: { error: "Prime de parrainage invalide" } });
  assert.equal((await call("PATCH", "/api/admin/settings", { referralBonus: 1500, holdDays: 0 })).status, 200);
  adm = await state();
  assert.equal(adm.settings.referralBonus, 1500);
  const amira = (adm.users as User[]).find((u) => u.email === "amira@loop.demo")!;
  const amiraWd = (adm.transactions as Tx[]).find((t) => t.userId === amira.id && t.type === "retrait" && t.status === "En cours")!;
  assert.equal((await call("POST", `/api/transactions/${amiraWd.id}/review`, { approve: true, expectedAmount: -amiraWd.amount })).status, 200);
  adm = await state();
  assert.ok(adm.activity.some((a: { text: string }) => a.text === "Prime de parrainage de 1 500 DA versée à Yacine Benali (premier retrait de Amira Khelifi)."));
  const bonuses = async () => {
    await login("yacine@loop.demo");
    const st = await state();
    return { st, list: (st.transactions as Tx[]).filter((t) => t.type === "gain" && t.label.startsWith("Parrainage · premier retrait de ")) };
  };
  let { st, list } = await bonuses();
  const amiraBonus = list.find((t) => t.label === "Parrainage · premier retrait de Amira Khelifi")!;
  assert.deepEqual([amiraBonus.amount, amiraBonus.status], [1500, "Validé"]);
  assert.ok(Math.abs(Date.parse(amiraBonus.availableAt!) - Date.now()) < 60_000);
  const note = st.notifications[0];
  assert.deepEqual([note.text, note.link], ["Amira Khelifi a fait son premier retrait : +1 500 DA de parrainage", `#/clipper/portefeuille/${amiraBonus.id}`]);
  assert.deepEqual(st.referral.stats, { referees: 5, firstWithdrawals: 2, bonus: 2500 });
  assert.equal(st.referral.code, "YACINE26");
  const amiraRow = st.referral.referees.find((r: { name: string }) => r.name === "Amira Khelifi");
  assert.deepEqual(amiraRow, { name: "Amira Khelifi", joined: amiraRow.joined, firstWithdrawal: true, bonus: 1500 });
  for (const r of st.referral.referees) assert.deepEqual(Object.keys(r).sort(), ["bonus", "firstWithdrawal", "joined", "name"]);

  // Deuxième retrait d'Amira validé (après la validation de son clip en attente) : aucune nouvelle prime.
  await login("admin@loop.demo", "AdminLoop2026");
  const amiraClip = (await adminClips()).find((p: { userId: string; status: string }) => p.userId === amira.id && p.status === "En attente");
  assert.equal((await call("POST", `/api/clips/${amiraClip.id}/review`, { approve: true })).status, 200);
  await login("amira@loop.demo");
  assert.equal((await call("POST", "/api/withdrawals", { amount: 2000 })).status, 201);
  await login("admin@loop.demo", "AdminLoop2026");
  const second = ((await state()).transactions as Tx[]).find((t) => t.userId === amira.id && t.status === "En cours")!;
  assert.equal((await call("POST", `/api/transactions/${second.id}/review`, { approve: true, expectedAmount: 2000 })).status, 200);
  ({ st, list } = await bonuses());
  assert.equal(list.filter((t) => t.label === "Parrainage · premier retrait de Amira Khelifi").length, 1);
  assert.equal(st.referral.stats.bonus, 2500);

  // Même compte de retrait que le parrain (écrit autrement) : premier retrait de Lina validé, aucune prime, noté au journal.
  await login("lina@loop.demo");
  assert.equal((await call("PATCH", "/api/me", { payoutMethod: "CCP", payoutAccount: "0021234567 CLÉ 89" })).status, 200);
  await login("admin@loop.demo", "AdminLoop2026");
  adm = await state();
  const lina = (adm.users as User[]).find((u) => u.email === "lina@loop.demo")!;
  const clip = (await adminClips()).find((p: { userId: string; status: string }) => p.userId === lina.id && p.status === "En attente");
  // Clip à risque élevé (pic de vues, très peu de likes) : validation refusée sans la confirmation de l'équipe (409), puis
  // acceptée avec elle, le risque accepté inscrit au journal.
  assert.ok(clip.riskScore >= 60);
  assert.deepEqual(await call("POST", `/api/clips/${clip.id}/review`, { approve: true }), { status: 409, data: { error: RISK_UNCONFIRMED } });
  assert.deepEqual(await call("POST", `/api/clips/${clip.id}/review`, { approve: true, confirmRisk: false }), { status: 409, data: { error: RISK_UNCONFIRMED } });
  assert.equal((await call("POST", `/api/clips/${clip.id}/review`, { approve: true, confirmRisk: true })).status, 200);
  assert.ok((await state()).activity.some((a: { text: string }) => a.text === riskAcceptedText(clip.title, clip.riskScore, adm.me.name)));
  await login("lina@loop.demo");
  assert.equal((await call("POST", "/api/withdrawals", { amount: 2000 })).status, 201);
  await login("admin@loop.demo", "AdminLoop2026");
  const linaWd = ((await state()).transactions as Tx[]).find((t) => t.userId === lina.id && t.status === "En cours")!;
  // Son clip validé est à risque élevé : le retrait n'est payé qu'avec la confirmation de l'équipe, inscrite au journal.
  assert.deepEqual(await call("POST", `/api/transactions/${linaWd.id}/review`, { approve: true, expectedAmount: 2000 }), { status: 409, data: { error: WITHDRAWAL_RISK_UNCONFIRMED } });
  assert.equal((await call("POST", `/api/transactions/${linaWd.id}/review`, { approve: true, expectedAmount: 2000, confirmRisk: true })).status, 200);
  assert.ok((await state()).activity.some((a: { text: string }) => a.text === `Alerte de risque acceptée par ${adm.me.name} pour le retrait de 2 000 DA de Lina Mansouri : 1 clip validé à risque élevé.`));
  assert.ok((await state()).activity.some((a: { text: string }) => a.text === "Prime de parrainage non versée : Lina Mansouri retire vers le même compte que son parrain Yacine Benali."));
  ({ st, list } = await bonuses());
  assert.ok(!list.some((t) => t.label.endsWith("Lina Mansouri")));
  assert.deepEqual(st.referral.stats, { referees: 5, firstWithdrawals: 3, bonus: 2500 });
  // Un autre rôle ne reçoit pas de parrainage dans son état.
  await login("agence@loop.demo");
  assert.equal((await state()).referral, undefined);
});

test("parrainage : pas de filleul de sa propre boîte mail ; pas de prime pour un filleul suspendu, de la même boîte mail ou à clips à risque élevé", async () => {
  type User = { id: string; email: string; name: string; referredBy: string | null };
  type Tx = { id: string; userId: string; type: string; status: string; amount: number; label: string };
  await offlineApi.reset();
  await call("GET", "/api/state");
  const signup = async (name: string, email: string, ref: unknown) => {
    await call("POST", "/api/auth/logout");
    const res = await call("POST", "/api/auth/signup", { role: "clipper", name, email, country: "Algérie", password: "Filleul2026", terms: true, adult: true, ref });
    assert.equal(res.status, 200, `${email} : ${JSON.stringify(res.data)}`);
    assert.equal((await call("POST", "/api/auth/verify", { email, code: res.data.devCode })).status, 200);
    return (await state()).me as User;
  };
  // Auto-parrainage : le code de Yacine sur un second compte de sa boîte mail (sous-adresse, majuscules) est ignoré, à
  // l'inscription par email comme avec la connexion Google simulée ; le compte est créé normalement.
  const bis = await signup("Yacine Bis", "Yacine+Bis@LOOP.demo", "YACINE26");
  assert.deepEqual([bis.email, bis.referredBy], ["yacine+bis@loop.demo", null]);
  await call("POST", "/api/auth/logout");
  assert.equal((await call("POST", "/api/auth/oauth/demo", { provider: "google", name: "Yacine Ter", email: "yacine+google@loop.demo", role: "clipper", mode: "signup", ref: "YACINE26" })).status, 200);
  assert.equal((await state()).me.referredBy, null);
  const sami = await signup("Sami Ouali", "sami@test.dz", "YACINE26"), rania = await signup("Rania Saadi", "rania@test.dz", "YACINE26");
  const yacineId = sami.referredBy!;
  assert.equal(rania.referredBy, yacineId);

  // Données : 5 000 DA retirables pour chacun ; un clip validé à risque élevé pour Rania ; Yacine Bis filleul de Yacine,
  // comme un compte parrainé avant ce contrôle.
  const db = await load();
  for (const u of [sami, rania, bis]) insertTransaction(db, { id: newId(), ref: newRef(), userId: u.id, type: "gain", label: "Gain de test", amount: 5000, status: "Validé", availableAt: Date.now() - 60_000 });
  insertPublication(db, {
    id: newId(), userId: rania.id, campaignId: db.campaigns[0].id, title: "Clip aux vues suspectes", platform: "TikTok", url: "https://www.tiktok.com/@rania/video/7351234567000000001",
    status: "Validée", approvedAt: Date.now(), riskScore: 85, riskFlags: ["Pic de vues inhabituel"],
  });
  db.users.find((u) => u.id === bis.id)!.referredBy = yacineId;
  save(db);
  // Chacun demande un retrait de 2 000 DA vers un compte à lui (différent de celui de Yacine).
  for (const [u, account] of [[sami, "0021111111 clé 11"], [rania, "0022222222 clé 22"], [bis, "0023333333 clé 33"]] as const) {
    assert.equal((await login(u.email, "Filleul2026")).status, 200, u.email);
    assert.equal((await call("PATCH", "/api/me", { payoutMethod: "CCP", payoutAccount: account })).status, 200);
    assert.equal((await call("POST", "/api/withdrawals", { amount: 2000 })).status, 201);
  }

  // L'équipe suspend Sami, puis paie les trois retraits (alertes de risque acceptées) : aucune prime, la raison au journal.
  await login("admin@loop.demo", "AdminLoop2026");
  assert.equal((await call("PATCH", `/api/admin/users/${sami.id}`, { status: "Suspendu", reason: "Fraude aux vues" })).status, 200);
  for (const u of [sami, rania, bis]) {
    const wd = ((await state()).transactions as Tx[]).find((t) => t.userId === u.id && t.type === "retrait" && t.status === "En cours")!;
    assert.equal((await call("POST", `/api/transactions/${wd.id}/review`, { approve: true, expectedAmount: 2000, confirmRisk: true })).status, 200, u.name);
  }
  const texts = ((await state()).activity as { text: string }[]).map((a) => a.text);
  for (const text of [
    "Prime de parrainage non versée : Sami Ouali, filleul de Yacine Benali, est suspendu.",
    "Prime de parrainage non versée : Rania Saadi, filleul de Yacine Benali, a des clips validés à risque élevé.",
    "Prime de parrainage non versée : Yacine Bis utilise la même boîte mail que son parrain Yacine Benali.",
  ]) assert.ok(texts.includes(text), text);
  assert.ok(!texts.some((t) => t.startsWith("Prime de parrainage de ") && /Sami|Rania|Bis/.test(t)));
  // Yacine : trois filleuls de plus, trois premiers retraits de plus, aucune prime de plus (1 000 DA : celle de Karim).
  await login("yacine@loop.demo");
  const st = await state();
  assert.deepEqual(st.referral.stats, { referees: 6, firstWithdrawals: 4, bonus: 1000 });
  assert.deepEqual((st.transactions as Tx[]).filter((t) => t.label.startsWith("Parrainage · premier retrait de ")).map((t) => t.label), ["Parrainage · premier retrait de Karim Belkacem"]);
});

test("académie : leçons publiées pour les clippers, création, modification, ordre et suppression par l'admin", async () => {
  type Lesson = { id: string; category: string; title: { fr: string; en?: string; ar?: string }; summary: { fr: string }; body?: { fr: string; en?: string }; html: { fr: string; en?: string; ar?: string }; position: number; published: boolean; videoUrl: string | null };
  const lessons = async () => (await state()).lessons as Lesson[];
  // Clipper : les cinq leçons de départ publiées, traduites, dans l'ordre ; le brouillon d'exemple est caché.
  assert.equal((await login("yacine@loop.demo")).status, 200);
  let seen = await lessons();
  assert.deepEqual(seen.map((l) => l.id), ["capcut-10-minutes", "accroche-3-secondes", "formats-qui-marchent", "sous-titres-texte", "regles-campagne"]);
  assert.ok(seen.every((l) => l.published && l.title.en && l.title.ar && l.html.en && l.html.ar && l.body === undefined));
  assert.match(seen[0].html.fr, /^<p>Un bon clip .*<\/p><ol><li>Ouvrez CapCut/);
  const draft = { category: "Formats", emoji: "🎯", minutes: 2, videoUrl: "", title: { fr: "Brouillon secret", en: "" }, summary: { fr: "Résumé" }, body: { fr: "Texte" }, published: false };
  assert.equal((await call("POST", "/api/lessons", draft)).status, 403);
  // Agence : pas d'Académie, pas d'écriture.
  assert.equal((await login("agence@loop.demo")).status, 200);
  assert.deepEqual((await state()).lessons, undefined);
  assert.equal((await call("PUT", "/api/lessons/capcut-10-minutes", draft)).status, 403);

  // Admin : toutes les leçons, brouillon d'exemple compris (en dernier, français seul : l'interface affiche le français).
  assert.equal((await login("admin@loop.demo", "AdminLoop2026")).status, 200);
  let all = await lessons();
  assert.equal(all.length, 6);
  const demo = all[5];
  assert.deepEqual([demo.published, demo.title.en, demo.html.en, typeof demo.body?.fr], [false, undefined, undefined, "string"]);
  // Contrôles : français obligatoire, lien https seulement, durée entière.
  const bad = async (patch: object) => (await call("POST", "/api/lessons", { ...draft, ...patch })).data.error;
  assert.equal(await bad({ title: { fr: "  " } }), "Titre en français obligatoire");
  assert.equal(await bad({ body: { en: "Only English" } }), "Contenu en français manquant");
  assert.equal(await bad({ videoUrl: "javascript:alert(1)" }), "Le lien de la vidéo doit être une adresse https://");
  assert.equal(await bad({ minutes: 2.5 }), "Durée invalide");

  // Création : rangée en dernier, brouillon invisible des clippers, traduction vide non enregistrée, corps échappé.
  const created = await call("POST", "/api/lessons", { ...draft, body: { fr: "<script>alert(1)</script>\n- <b>gras</b> & \"cité\"\n\n1. Étape <img src=x onerror=alert(1)>", en: "Hello <i>there</i>" } });
  assert.equal(created.status, 201);
  const id = created.data.id as string;
  all = await lessons();
  let mine = all.find((l) => l.id === id)!;
  assert.deepEqual([all.at(-1)!.id, mine.position, mine.published, mine.title.en, mine.videoUrl], [id, 7, false, undefined, null]);
  assert.equal(mine.html.fr, "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p><ul><li>&lt;b&gt;gras&lt;/b&gt; &amp; &quot;cité&quot;</li></ul><ol><li>Étape &lt;img src=x onerror=alert(1)&gt;</li></ol>");
  assert.equal(mine.html.en, "<p>Hello &lt;i&gt;there&lt;/i&gt;</p>");
  assert.equal(mine.html.ar, undefined);
  assert.ok(!/<(script|b|img|i)[\s>]/.test(mine.html.fr + mine.html.en));
  assert.equal((await login("yacine@loop.demo")).status, 200);
  assert.ok(!(await lessons()).some((l) => l.id === id || l.title.fr === "Brouillon secret"));

  // Modification et publication : visible des clippers, avec le français pour la langue non traduite.
  assert.equal((await login("admin@loop.demo", "AdminLoop2026")).status, 200);
  assert.equal((await call("PUT", `/api/lessons/${id}`, { ...draft, title: { fr: "Leçon publiée", ar: "درس منشور" }, body: { fr: "Bonjour" }, videoUrl: "https://www.youtube.com/watch?v=abc", published: true })).status, 200);
  assert.equal((await call("PUT", "/api/lessons/inconnue", draft)).data.error, "Leçon introuvable");
  assert.equal((await login("yacine@loop.demo")).status, 200);
  seen = await lessons();
  mine = seen.find((l) => l.id === id)!;
  assert.deepEqual([mine.title, mine.html, mine.videoUrl], [{ fr: "Leçon publiée", ar: "درس منشور" }, { fr: "<p>Bonjour</p>" }, "https://www.youtube.com/watch?v=abc"]);
  assert.equal(lessonText(mine.title, "en"), "Leçon publiée");
  assert.equal(lessonText(mine.title, "ar"), "درس منشور");
  assert.equal(lessonText({ fr: "Titre", en: "  " }, "en"), "Titre");

  // Ordre : monter deux fois, descendre une fois ; aux extrémités, rien ne change.
  assert.equal((await login("admin@loop.demo", "AdminLoop2026")).status, 200);
  const order = async () => (await lessons()).map((l) => l.id);
  const move = (lessonId: string, direction: string) => call("POST", `/api/lessons/${lessonId}/move`, { direction });
  await move(id, "up");
  await move(id, "up");
  assert.deepEqual((await order()).slice(-3), [id, "regles-campagne", "demo-plusieurs-plateformes"]);
  await move(id, "down");
  assert.deepEqual((await order()).slice(-3), ["regles-campagne", id, "demo-plusieurs-plateformes"]);
  assert.equal((await move("capcut-10-minutes", "up")).status, 200);
  assert.equal((await order())[0], "capcut-10-minutes");
  assert.deepEqual((await lessons()).map((l) => l.position), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal((await move(id, "sideways")).data.error, "Sens de déplacement invalide");

  // Suppression : la leçon disparaît pour tous ; journal d'activité en français (traduit par l'interface).
  assert.equal((await call("DELETE", `/api/lessons/${id}`)).status, 200);
  assert.equal((await call("DELETE", `/api/lessons/${id}`)).data.error, "Leçon introuvable");
  const s = await state();
  assert.ok(!s.lessons.some((l: Lesson) => l.id === id));
  const log = s.activity.map((a: { text: string }) => a.text);
  for (const line of [`Leçon « Brouillon secret » ajoutée en brouillon par Équipe ${BRAND_NAME}.`, `Leçon « Leçon publiée » publiée dans l'Académie par Équipe ${BRAND_NAME}.`, `Leçon « Leçon publiée » supprimée par Équipe ${BRAND_NAME}.`]) assert.ok(log.includes(line), line);
});

test("académie : rendu du corps des leçons (paragraphes, puces, étapes, échappement)", () => {
  assert.equal(lessonBodyHtml("Ligne 1\nLigne 2\n\n\nAutre paragraphe"), "<p>Ligne 1<br>Ligne 2</p><p>Autre paragraphe</p>");
  assert.equal(lessonBodyHtml("Intro :\n- un\n- deux\n3. trois\n4) quatre\nFin"), "<p>Intro :</p><ul><li>un</li><li>deux</li></ul><ol start=\"3\"><li>trois</li><li>quatre</li></ol><p>Fin</p>");
  assert.equal(lessonBodyHtml("<a href=\"javascript:x\">lien</a> 'ok'"), "<p>&lt;a href=&quot;javascript:x&quot;&gt;lien&lt;/a&gt; &#39;ok&#39;</p>");
  assert.equal(lessonBodyHtml("-sans espace\n1.5 kg"), "<p>-sans espace<br>1.5 kg</p>");
  assert.equal(lessonBodyHtml(""), "");
  assert.deepEqual(movedOrder([{ id: "a" }, { id: "b" }], "a", "up"), null);
  assert.deepEqual(movedOrder([{ id: "a" }, { id: "b" }], "a", "down"), ["b", "a"]);
});

test("plafond par clip : partagé par les liens d'un même envoi, toutes plateformes confondues", async () => {
  await offlineApi.reset();
  type Pub = { id: string; title: string; platform: string; paid: number; status: string };
  // « But de la 89e » : TikTok validé (48 200 vues, 7 230 DA versés) et Instagram en attente (12 500 vues : 1 875 DA s'il
  // était seul), du même envoi. L'agence a fixé un plafond de 8 000 DA par clip : il reste 770 DA pour Instagram.
  const store = await load();
  store.campaigns.find((c) => c.title === "Derby Algérois")!.maxPayout = 8000;
  await save(store);
  await login("admin@loop.demo", "AdminLoop2026");
  const goal = async () => {
    const pubs = ((await adminClips()) as Pub[]).filter((p) => p.title === "But de la 89e en slow-motion");
    return { tiktok: pubs.find((p) => p.platform === "TikTok")!, instagram: pubs.find((p) => p.platform === "Instagram")! };
  };
  const before = await goal();
  assert.deepEqual([before.tiktok.paid, before.instagram.status], [7230, "En attente"]);
  assert.equal((await call("POST", `/api/clips/${before.instagram.id}/review`, { approve: true, confirmOwnership: true, confirmRisk: true })).status, 200);
  // Vues supplémentaires sur TikTok (60 000, soit 9 000 DA seul) : plus rien, le plafond du clip est atteint.
  assert.equal((await call("POST", `/api/clips/${before.tiktok.id}/views`, { views: 60_000 })).status, 200);
  const after = await goal();
  assert.deepEqual([after.tiktok.paid, after.instagram.paid, after.instagram.status], [7230, 770, "Validée"]);
  await login("yacine@loop.demo");
  const gains = ((await state()).transactions as { type: string; label: string; amount: number }[]).filter((t) => t.type === "gain" && t.label.startsWith("Derby Algérois"));
  assert.deepEqual(gains.map((t) => t.amount).sort((a, b) => a - b), [770, 7230]);
});

test("plafond par plateforme, au choix de l'agence : chaque lien d'un envoi a le sien ; choix enregistré, par clip par défaut", async () => {
  await offlineApi.reset();
  type Camp = { id: string; capScope: string };
  type Pub = { id: string; title: string; platform: string; paid: number; status: string };
  // Choix enregistré avec la campagne, modifiable tant qu'elle n'est pas financée ; sans choix, par clip.
  await login("agence@loop.demo");
  const input = { title: "Tournoi des plages", category: "Sport", rate: 100, budget: 60_000, minPayout: 200, maxPayout: 20_000, platforms: ["TikTok", "Instagram"], rules: [] };
  const scope = async (id: string) => ((await state()).campaigns as Camp[]).find((c) => c.id === id)!.capScope;
  const created = await call("POST", "/api/campaigns", { ...input, capScope: "platform" });
  assert.equal(created.status, 201);
  assert.equal(await scope(created.data.id), "platform");
  assert.equal((await call("PUT", `/api/campaigns/${created.data.id}`, { ...input, capScope: "clip" })).status, 200);
  assert.equal(await scope(created.data.id), "clip");
  assert.equal(await scope((await call("POST", "/api/campaigns", input)).data.id), "clip");
  assert.deepEqual(await call("POST", "/api/campaigns", { ...input, capScope: "lien" }), { status: 400, data: { error: "Choix du plafond inconnu" } });
  assert.deepEqual(await call("POST", "/api/campaigns", { ...input, maxPayout: 70_000, capScope: "platform" }), { status: 400, data: { error: "Le plafond par plateforme ne peut pas dépasser le budget" } });

  // « But de la 89e » (Derby Algérois) avec un plafond de 8 000 DA par plateforme : TikTok validé (48 200 vues, 7 230 DA
  // versés) et Instagram en attente (12 500 vues), du même envoi. Instagram reçoit ses 1 875 DA en entier, et les vues
  // supplémentaires de TikTok (60 000, soit 9 000 DA seul) sont payées jusqu'à son propre plafond : 770 DA.
  const store = await load();
  Object.assign(store.campaigns.find((c) => c.title === "Derby Algérois")!, { maxPayout: 8000, capScope: "platform" });
  await save(store);
  await login("admin@loop.demo", "AdminLoop2026");
  const goal = async () => {
    const pubs = ((await adminClips()) as Pub[]).filter((p) => p.title === "But de la 89e en slow-motion");
    return { tiktok: pubs.find((p) => p.platform === "TikTok")!, instagram: pubs.find((p) => p.platform === "Instagram")! };
  };
  const before = await goal();
  assert.deepEqual([before.tiktok.paid, before.instagram.status], [7230, "En attente"]);
  assert.equal((await call("POST", `/api/clips/${before.instagram.id}/review`, { approve: true, confirmOwnership: true, confirmRisk: true })).status, 200);
  assert.equal((await call("POST", `/api/clips/${before.tiktok.id}/views`, { views: 60_000 })).status, 200);
  const after = await goal();
  assert.deepEqual([after.tiktok.paid, after.instagram.paid, after.instagram.status], [8000, 1875, "Validée"]);
  await login("yacine@loop.demo");
  const gains = ((await state()).transactions as { type: string; label: string; amount: number }[]).filter((t) => t.type === "gain" && t.label.startsWith("Derby Algérois"));
  assert.deepEqual(gains.map((t) => t.amount).sort((a, b) => a - b), [770, 1875, 7230]);
});

test("ajouts de budget : commission calculée sur le budget total ; fin de campagne : rien de plus que ce qui a été prélevé", async () => {
  await offlineApi.reset();
  type Camp = { id: string; budget: number; reserved: number };
  await login("agence@loop.demo");
  const start: number = (await state()).me.credit;
  // Campagne de 50 003 DA approuvée : 57 503 DA prélevés (budget + 7 500 DA de commission à 15 %).
  const { data: { id } } = await call("POST", "/api/campaigns", { title: "Tournoi des quartiers", category: "Sport", rate: 100, budget: 50_003, minPayout: 200, maxPayout: 20_000, platforms: ["TikTok"], rules: [] });
  const mine = async () => {
    const s = await state();
    return { credit: s.me.credit as number, campaign: (s.campaigns as Camp[]).find((c) => c.id === id)! };
  };
  await login("admin@loop.demo", "AdminLoop2026");
  assert.equal((await call("PATCH", `/api/campaigns/${id}`, { status: "Active", expectedCost: 57_503 })).status, 200);
  // 100 ajouts de 3 DA : 45 DA de commission en tout, comme un ajout de 300 DA (arrondie ajout par ajout, elle tombait à 0).
  await login("agence@loop.demo");
  for (let i = 0; i < 100; i++) assert.equal((await call("POST", `/api/campaigns/${id}/budget`, { amount: 3 })).status, 200);
  let now = await mine();
  assert.deepEqual([now.campaign.budget, now.campaign.reserved, start - now.credit], [50_303, 57_848, 57_848]);
  // Fin sans rien consommer : tout ce qui a été prélevé revient, rien de plus (avant : 45 DA de trop, « réservé » à −45).
  await login("admin@loop.demo", "AdminLoop2026");
  assert.equal((await call("PATCH", `/api/campaigns/${id}`, { status: "Terminée" })).status, 200);
  await login("agence@loop.demo");
  now = await mine();
  assert.deepEqual([now.credit, now.campaign.reserved], [start, 0]);
});

test("comptabilité de l'admin : coûts payés par la plateforme (primes, parrainages, campagnes de l'équipe) et catégorie des gains dans l'export", async () => {
  await offlineApi.reset();
  await login("admin@loop.demo", "AdminLoop2026");
  type Camp = { title: string; ownerId: string | null; spent: number; commissionRate: number };
  const s = await state(), acc = s.accounting, camps = s.campaigns as Camp[];
  // Gains de l'export CSV : total et nombre par catégorie (dernière colonne).
  const csv = await (await offlineApi.fetch("/api/admin/transactions/export?type=gain", { method: "GET" })).text();
  const byCategory = new Map<string, { amount: number; count: number }>();
  for (const cells of csv.trim().split("\r\n").slice(1).map((l) => l.split(";"))) {
    const v = byCategory.get(cells.at(-1)!) ?? { amount: 0, count: 0 };
    byCategory.set(cells.at(-1)!, { amount: v.amount + Number(cells[8]), count: v.count + 1 });
  }
  assert.deepEqual([...byCategory.keys()].sort(), ["Gain de campagne d'agence", `Gain de campagne ${BRAND_NAME}`, "Prime de parrainage", "Prime du classement"].sort());
  // Primes du classement et de parrainage (Karim, filleul de Yacine) : mêmes montants dans la vue d'ensemble et l'export.
  assert.deepEqual([acc.prizes, acc.referrals], [byCategory.get("Prime du classement"), byCategory.get("Prime de parrainage")]);
  assert.ok(acc.prizes.count >= 3 && acc.prizes.amount > 0 && acc.referrals.count === 1);
  // Campagnes de l'équipe (sans agence ni commission, comme Kahwa du matin) : leurs dépenses, les gains « campagne » de
  // la plateforme dans l'export ; les gains des campagnes d'agences, leurs budgets consommés.
  const team = camps.filter((c) => !c.ownerId), agencies = camps.filter((c) => c.ownerId);
  assert.ok(team.some((c) => c.title === "Kahwa du matin") && team.every((c) => c.commissionRate === 0));
  assert.deepEqual(acc.internal, { amount: team.reduce((n, c) => n + c.spent, 0), count: team.length });
  assert.equal(byCategory.get(`Gain de campagne ${BRAND_NAME}`)!.amount, acc.internal.amount);
  assert.equal(byCategory.get("Gain de campagne d'agence")!.amount, agencies.reduce((n, c) => n + c.spent, 0));
  // Commissions (15 % du budget consommé des agences), coûts et solde.
  assert.equal(acc.commissions, agencies.reduce((n, c) => n + Math.round((c.spent * c.commissionRate) / 100), 0));
  assert.deepEqual([acc.costs, acc.balance], [acc.prizes.amount + acc.referrals.amount + acc.internal.amount, acc.commissions - acc.costs]);
  // Réservée à l'admin.
  await login("agence@loop.demo");
  assert.equal((await state()).accounting, undefined);
});

test("tableau de bord financier : registre des données d'exemple concordant, opérations enregistrées, écritures de l'équipe, export CSV", async () => {
  await offlineApi.reset();
  type Anomaly = { code: string; severity: string };
  type Report = { indicators: Record<string, { amount: number; count: number } | number | null>; anomalies: Anomaly[]; entries: { rows: { kind: string; amount: number }[]; total: number } };
  const report = async (query = ""): Promise<Report> => (await call("GET", `/api/admin/finance${query}`)).data;
  const serious = (r: Report) => r.anomalies.filter((a) => a.severity !== "info").map((a) => a.code);
  // Réservé à l'équipe.
  await login("agence@loop.demo");
  assert.equal((await call("GET", "/api/admin/finance")).status, 403);
  assert.equal((await call("POST", "/api/admin/finance/entries", { kind: "frais_prestataire", amount: 10, note: "Relevé" })).status, 403);
  await login("admin@loop.demo", "AdminLoop2026");
  // Données d'exemple reprises au registre à leur création : soldes, réserves et statistiques concordent.
  const start = await report();
  assert.deepEqual(serious(start), []);
  assert.ok(start.entries.total > 10);
  // Opérations de l'équipe : recharge annoncée confirmée, retrait versé, campagne en attente approuvée.
  const s = await state();
  type Tx = { id: string; type: string; status: string; amount: number; provider: string | null };
  const recharge = (s.transactions as Tx[]).find((t) => t.type === "recharge" && t.status === "En cours" && !t.provider)!;
  const withdrawal = (s.transactions as Tx[]).find((t) => t.type === "retrait" && t.status === "En cours")!;
  assert.equal((await call("POST", `/api/transactions/${recharge.id}/review`, { approve: true, expectedAmount: recharge.amount })).status, 200);
  assert.equal((await call("POST", `/api/transactions/${withdrawal.id}/review`, { approve: true, expectedAmount: -withdrawal.amount, confirmRisk: true })).status, 200);
  const pending = (s.campaigns as { id: string; status: string; budget: number; commissionRate: number }[]).find((c) => c.status === "En attente")!;
  const cost = pending.budget + Math.round((pending.budget * pending.commissionRate) / 100);
  assert.equal((await call("PATCH", `/api/campaigns/${pending.id}`, { status: "Active", expectedCost: cost })).status, 200);
  const after = await report();
  assert.deepEqual(serious(after), []);
  const flow = (r: Report, k: string) => r.indicators[k] as { amount: number; count: number };
  assert.deepEqual(flow(after, "recharges"), { amount: flow(start, "recharges").amount + recharge.amount, count: flow(start, "recharges").count + 1 });
  assert.equal(flow(after, "budgetReserved").amount, flow(start, "budgetReserved").amount + cost);
  assert.equal(flow(after, "clipperPaid").amount, flow(start, "clipperPaid").amount - withdrawal.amount);
  assert.equal(after.indicators.revenue, (start.indicators.revenue as number) + (flow(after, "withdrawalFees").amount - flow(start, "withdrawalFees").amount));
  // Écritures de l'équipe : motif obligatoire, frais de prestataire, correction du crédit d'une agence.
  assert.deepEqual((await call("POST", "/api/admin/finance/entries", { kind: "frais_prestataire", amount: 10, note: "" })).data, { error: "Indiquez le motif (3 caractères minimum)" });
  assert.equal((await call("POST", "/api/admin/finance/entries", { kind: "frais_prestataire", amount: 250, note: "Relevé bancaire" })).status, 201);
  const agencyId = (s.users as { id: string; role: string }[]).find((u) => u.role === "agence")!.id;
  assert.equal((await call("POST", "/api/admin/finance/entries", { kind: "correction", agencyId, direction: "credit", amount: 700, note: "Virement reçu sans recharge annoncée" })).status, 201);
  const fixed = await report();
  assert.deepEqual(serious(fixed), []);
  assert.deepEqual(flow(fixed, "providerFees"), { amount: 250, count: 1 });
  assert.equal(fixed.indicators.grossMargin, (after.indicators.grossMargin as number) - 250);
  assert.equal(fixed.indicators.agencyCredit, (after.indicators.agencyCredit as number) + 700);
  // Filtres et export CSV.
  assert.deepEqual((await report("?group=corrections")).entries.rows.map((e) => [e.kind, e.amount]).filter(([k]) => k === "correction"), [["correction", 700]]);
  assert.deepEqual((await call("GET", "/api/admin/finance?group=inconnu")).data, { error: "Type d'opération invalide" });
  assert.deepEqual((await call("GET", "/api/admin/finance?from=2026-12-10&to=2026-12-01")).data, { error: "La date de début doit précéder la date de fin" });
  const res = await offlineApi.fetch("/api/admin/finance/export?group=prestataires", { method: "GET" });
  assert.match(res.headers.get("Content-Disposition") ?? "", new RegExp(`${BRAND_SLUG}-registre-\\d{4}-\\d{2}-\\d{2}\\.csv`));
  const lines = (await res.text()).trim().split("\r\n");
  assert.equal(lines.length, 2);
  assert.match(lines[1], /;Frais de prestataire de paiement;.+;Extérieur \(banque, paiement\);250;/);
});

test("clips de l'équipe page par page : compteurs de l'état, clips des recours et des retraits à risque, filtres, tris, clips par identifiant", async () => {
  type Clip = { id: string; userId: string; campaign: string; status: string; views: number; riskScore: number; batch: string | null; platform: string };
  type Camp = { id: string; title: string; rate: number; minPayout: number; clipStats: object };
  const ids = (rows: { id: string }[]) => rows.map((p) => p.id).sort();
  await offlineApi.reset();
  // Réservés à l'équipe.
  assert.equal((await call("GET", "/api/admin/clips")).status, 401);
  await login("yacine@loop.demo");
  assert.equal((await call("GET", "/api/admin/clips")).status, 403);
  assert.ok(!("clipCounts" in (await state())));
  await login("admin@loop.demo", "AdminLoop2026");
  const s = await state(), all: Clip[] = await adminClips();

  // Compteurs de l'état : ceux de tous les clips (en attente sous le seuil de paiement de leur campagne compris), et ceux
  // de chaque campagne.
  const n = (rows: Clip[], status: string) => rows.filter((p) => p.status === status).length;
  const views = (rows: Clip[]) => rows.reduce((t, p) => t + (p.status === "Validée" ? p.views : 0), 0);
  const camp = new Map((s.campaigns as Camp[]).map((c) => [c.id, c]));
  const under = all.filter((p) => p.status === "En attente" && p.views * camp.get(p.campaign)!.rate < camp.get(p.campaign)!.minPayout * 1000).length;
  assert.deepEqual(s.clipCounts, { pending: n(all, "En attente"), validated: n(all, "Validée"), refused: n(all, "Refusée"), total: all.length, views: views(all), under });
  for (const c of s.campaigns as Camp[]) {
    const mine = all.filter((p) => p.campaign === c.id);
    assert.deepEqual(c.clipStats, { total: mine.length, pending: n(mine, "En attente"), validated: n(mine, "Validée"), refused: n(mine, "Refusée"), views: views(mine) }, c.title);
  }
  // Clips de l'état : ceux des recours, les clips validés à risque élevé des clippers qui attendent un retrait, et les
  // autres plateformes de leurs envois ; pas les autres.
  const appealed = new Set(s.appeals.map((a: { publicationId: string }) => a.publicationId));
  const waiting = new Set(s.transactions.filter((t: { type: string; status: string }) => t.type === "retrait" && t.status === "En cours").map((t: { userId: string }) => t.userId));
  const core = all.filter((p) => appealed.has(p.id) || (waiting.has(p.userId) && p.status === "Validée" && p.riskScore >= 60));
  const batches = new Set(core.flatMap((p) => (p.batch ? [p.batch] : [])));
  assert.ok(core.length > 0);
  assert.deepEqual(ids(s.publications), ids(all.filter((p) => core.includes(p) || (p.batch !== null && batches.has(p.batch)))));
  assert.ok(s.publications.length < all.length);

  // Filtres (statut, clipper, campagne) et tris (les plus récents, le score de risque décroissant) ; compteurs de la
  // portée choisie, sans filtre de statut ; page au-delà de la dernière ramenée à la dernière.
  const get = async (q: string) => {
    const r = await call("GET", `/api/admin/clips?${q}`);
    assert.equal(r.status, 200, q);
    return r.data as { items: Clip[]; related: Clip[]; total: number; page: number; pageSize: number; counts: object };
  };
  const { under: _under, ...counts } = s.clipCounts;
  const pending = await get("status=En%20attente");
  assert.deepEqual([ids(pending.items), pending.total, pending.page, pending.pageSize, pending.counts], [ids(all.filter((p) => p.status === "En attente")), s.clipCounts.pending, 0, 50, counts]);
  const risky = await get("sort=risk&page=7");
  assert.deepEqual([ids(risky.items), risky.total, risky.page], [ids(all), all.length, 0]);
  assert.ok(risky.items.every((p, i) => i === 0 || risky.items[i - 1].riskScore >= p.riskScore));
  const yacine = s.users.find((u: { email: string }) => u.email === "yacine@loop.demo").id;
  const his = all.filter((p) => p.userId === yacine), byUser = await get(`user=${yacine}&status=Validée`);
  assert.deepEqual([ids(byUser.items), byUser.counts], [ids(his.filter((p) => p.status === "Validée")), { pending: n(his, "En attente"), validated: n(his, "Validée"), refused: n(his, "Refusée"), total: his.length, views: views(his) }]);
  const c = all[0].campaign, inCamp = await get(`campaign=${c}&sort=risk`);
  assert.deepEqual([ids(inCamp.items), inCamp.total], [ids(all.filter((p) => p.campaign === c)), all.filter((p) => p.campaign === c).length]);

  // Clips demandés par leur identifiant (inconnus ignorés), avec les autres plateformes de leurs envois.
  const sent = all.find((p) => p.batch !== null && all.some((x) => x.batch === p.batch && x.id !== p.id))!;
  const one = await get(`ids=${sent.id},inconnu`);
  assert.deepEqual([ids(one.items), ids(one.related)], [[sent.id], ids(all.filter((x) => x.batch === sent.batch && x.id !== sent.id))]);
  assert.equal(await adminClip("inconnu"), undefined);

  // Paramètres refusés.
  for (const q of ["status=Payée", "sort=vues", "page=-1", "page=1.5", "ids=,,", `ids=${Array.from({ length: 51 }, (_, i) => `c${i}`).join(",")}`]) {
    assert.equal((await call("GET", `/api/admin/clips?${q}`)).status, 400, q);
  }
});

test("clips reçus par une agence page par page : compteurs de ses campagnes dans l'état, ses clips seulement, sans champ de contrôle", async () => {
  type Clip = { id: string; userId: string; campaign: string; status: string; views: number };
  type Camp = { id: string; title: string; clipStats: object };
  const ids = (rows: { id: string }[]) => rows.map((p) => p.id).sort();
  await offlineApi.reset();
  // Réservés à une agence.
  assert.equal((await call("GET", "/api/agency/clips")).status, 401);
  await login("yacine@loop.demo");
  assert.equal((await call("GET", "/api/agency/clips")).status, 403);
  await login("admin@loop.demo", "AdminLoop2026");
  assert.equal((await call("GET", "/api/agency/clips")).status, 403);
  const all: Clip[] = await adminClips();
  await login("agence@loop.demo");
  const s = await state();
  const mine = new Set((s.campaigns as Camp[]).map((c) => c.id)), received = all.filter((p) => mine.has(p.campaign)), others = all.filter((p) => !mine.has(p.campaign));
  assert.ok(received.length > 0 && others.length > 0);

  // État : aucun clip, aucun de leurs auteurs ; les compteurs de chacune de ses campagnes.
  assert.deepEqual(s.publications, []);
  const n = (rows: Clip[], status: string) => rows.filter((p) => p.status === status).length;
  const views = (rows: Clip[]) => rows.reduce((t, p) => t + (p.status === "Validée" ? p.views : 0), 0);
  for (const c of s.campaigns as Camp[]) {
    const its = received.filter((p) => p.campaign === c.id);
    assert.deepEqual(c.clipStats, { total: its.length, pending: n(its, "En attente"), validated: n(its, "Validée"), refused: n(its, "Refusée"), views: views(its) }, c.title);
  }

  // Pages : ses clips seulement, sans champ de contrôle ; leurs auteurs par leur profil public.
  const get = async (q: string) => {
    const r = await call("GET", `/api/agency/clips?${q}`);
    assert.equal(r.status, 200, q);
    return r.data as { items: Clip[]; related: Clip[]; users: { id: string }[]; total: number; page: number };
  };
  const first = await get("");
  assert.deepEqual([ids(first.items), first.total, first.page], [ids(received), received.length, 0]);
  for (const p of [...first.items, ...first.related]) assert.ok(!("riskScore" in p) && !("history" in p) && !("ownership" in p), p.id);
  assert.deepEqual(ids(first.users), [...new Set([...first.items, ...first.related].map((p) => p.userId))].sort());
  assert.ok(first.users.every((u) => !("email" in u) && !("credit" in u)));
  // Statut, campagne ; campagne ou clips d'une autre agence : rien.
  assert.deepEqual(ids((await get("status=Validée")).items), ids(received.filter((p) => p.status === "Validée")));
  const c = received[0].campaign;
  assert.deepEqual(ids((await get(`campaign=${c}`)).items), ids(received.filter((p) => p.campaign === c)));
  assert.equal((await get(`campaign=${others[0].campaign}`)).total, 0);
  assert.deepEqual(ids((await get(`ids=${others[0].id},${received[0].id}`)).items), [received[0].id]);
  // Paramètres refusés.
  for (const q of ["status=Toutes", "page=-1", "ids=,,"]) assert.equal((await call("GET", `/api/agency/clips?${q}`)).status, 400, q);
});

test("comptes de l'équipe page par page : compteurs de l'état, comptes que l'état nomme, filtres, recherche, comptes par identifiant", async () => {
  type Account = { id: string; role: string; name: string; email: string; joined: string; status: string; referredBy: string | null; referrals?: number; socialAccounts?: unknown[] };
  type Named = { userId?: string; decidedBy?: string | null; clipperId?: string; messages?: { senderId: string }[]; winners?: Named[] };
  const ids = (rows: { id: string }[]) => rows.map((u) => u.id).sort();
  await offlineApi.reset();
  // Réservés à l'équipe.
  assert.equal((await call("GET", "/api/admin/users")).status, 401);
  await login("yacine@loop.demo");
  assert.equal((await call("GET", "/api/admin/users")).status, 403);
  assert.ok(!("userCounts" in (await state())));
  // 55 clippers inscrits sans activité (le plus récent en dernier) : 5 au Maroc, le dernier suspendu.
  const db = await load();
  for (let i = 0; i < 55; i++) {
    insertUser(db, { id: newId(), role: "clipper", email: `lot${i}@test.dz`, passwordHash: "x", name: `Lot pagination ${i}`, country: i < 5 ? "Maroc" : "Algérie", status: i === 54 ? "Suspendu" : "Actif", createdAt: Date.now() - (55 - i) * 60_000 });
  }
  save(db);
  await login("admin@loop.demo", "AdminLoop2026");
  const s = await state(), all = (await load()).users;
  const n = (f: (u: (typeof all)[number]) => boolean) => all.filter(f).length;

  // Compteurs de l'état : comptes par rôle, clippers suspendus et suppressions demandées (aucune dans cette version).
  assert.deepEqual(s.userCounts, {
    total: all.length, clippers: n((u) => u.role === "clipper"), agencies: n((u) => u.role === "agence"), admins: n((u) => u.role === "admin"),
    suspendedClippers: n((u) => u.role === "clipper" && u.status === "Suspendu"), deletionRequests: 0,
    // Clippers par statut d'examen : les 55 du lot et les autres clippers d'exemple attendent leur examen.
    clipperReviews: { pending: n((u) => u.role === "clipper" && u.verification === "pending"), reviewing: 1, info: 1, verified: 1, rejected: 0 },
  });
  assert.equal(s.userCounts.clipperReviews.pending, n((u) => u.role === "clipper") - 3);
  // Comptes de l'état : toutes les agences et l'équipe, chaque compte que ses données nomment (opérations, recours et leur
  // décideur, clips, conversations, classement) et leurs parrains ; pas les autres clippers (ceux du lot).
  const lb = s.leaderboard;
  const named = [
    ...s.transactions.map((x: Named) => x.userId), ...s.appeals.flatMap((a: Named) => [a.userId, a.decidedBy]), ...s.publications.map((p: Named) => p.userId),
    ...s.threads.flatMap((th: Named) => [th.clipperId, ...th.messages!.map((m) => m.senderId)]),
    ...[...lb.top, ...(lb.last?.winners ?? []), ...(lb.history ?? []).flatMap((w: Named) => w.winners!)].map((r: Named) => r.userId),
  ].filter((id): id is string => !!id);
  assert.ok(named.length > 0);
  const base = new Set([...all.filter((u) => u.role !== "clipper").map((u) => u.id), ...named]);
  const expected = new Set([...base, ...all.flatMap((u) => (base.has(u.id) && u.referredBy ? [u.referredBy] : []))]);
  assert.deepEqual(ids(s.users), [...expected].sort());
  assert.ok(!s.users.some((u: Account) => u.name.startsWith("Lot pagination")));

  const get = async (q: string) => {
    const r = await call("GET", `/api/admin/users?${q}`);
    assert.equal(r.status, 200, q);
    return r.data as { items: Account[]; related: Account[]; total: number; page: number; pageSize: number };
  };
  // Pages de 50, du plus récent au plus ancien ; page au-delà de la dernière ramenée à la dernière.
  const lot = await get("q=lot%20pagination"), last = await get("q=lot%20pagination&page=9");
  assert.deepEqual([lot.total, lot.page, lot.pageSize, lot.items.length, lot.items[0].name], [55, 0, 50, 50, "Lot pagination 54"]);
  assert.deepEqual([last.page, last.items.map((u) => u.name)], [1, [4, 3, 2, 1, 0].map((i) => `Lot pagination ${i}`)]);
  // Recherche dans l'email (majuscules ignorées), rôle et statut ; pays dans la langue de l'interface (countries).
  const yacine = all.find((u) => u.email === "yacine@loop.demo")!;
  assert.deepEqual(ids((await get("q=YACINE%40LOOP.DEMO")).items), [yacine.id]);
  assert.equal((await get("role=agence")).total, s.userCounts.agencies);
  assert.deepEqual((await get("role=clipper&status=Suspendu")).items.map((u) => u.name), ["Lot pagination 54"]);
  assert.equal((await get("q=morocco")).total, 0);
  assert.equal((await get("q=morocco&countries=Maroc")).total, 5);
  // Par identifiant (inconnus ignorés) : un filleul de Yacine, Yacine dans related ; Yacine compte ses filleuls ; profil
  // complet, comptes sociaux et filleuls pour un clipper seulement.
  const amira = all.find((u) => u.email === "amira@loop.demo")!, agency = all.find((u) => u.role === "agence")!;
  const one = await get(`ids=${amira.id},inconnu`);
  assert.deepEqual([ids(one.items), ids(one.related), one.total], [[amira.id], [yacine.id], 1]);
  const both = new Map((await get(`ids=${yacine.id},${agency.id}`)).items.map((u) => [u.id, u]));
  assert.deepEqual([both.get(yacine.id)!.referrals, both.get(yacine.id)!.email], [n((u) => u.referredBy === yacine.id), "yacine@loop.demo"]);
  assert.ok(Array.isArray(both.get(yacine.id)!.socialAccounts));
  assert.ok(!("referrals" in both.get(agency.id)!) && !("socialAccounts" in both.get(agency.id)!));
  // Pages de clips : leurs auteurs, profil complet.
  const clips = (await call("GET", "/api/admin/clips")).data;
  assert.deepEqual(ids(clips.users), [...new Set([...clips.items, ...clips.related].map((p: { userId: string }) => p.userId))].sort());
  assert.ok(clips.users.every((u: Account) => typeof u.email === "string"));

  // Paramètres refusés.
  for (const q of ["role=chef", "status=Banni", "page=-1", "ids=,,", `ids=${Array.from({ length: 51 }, (_, i) => `u${i}`).join(",")}`, `q=${"a".repeat(101)}`, `countries=${Array.from({ length: 31 }, (_, i) => `P${i}`).join(",")}`]) {
    assert.equal((await call("GET", `/api/admin/users?${q}`)).status, 400, q);
  }
});

test("opérations de l'équipe page par page : état réduit à celles en cours, ordre des pages, opération visée par un lien, premier retrait", async () => {
  type Op = { id: string; ref: string; userId: string; type: string; status: string; firstWithdrawal?: boolean };
  type Page = { items: Op[]; users: { id: string; email: string }[]; total: number; page: number; pageSize: number; type: string | null; at: string | null };
  await offlineApi.reset();
  // Réservées à l'équipe.
  assert.equal((await call("GET", "/api/admin/transactions")).status, 401);
  await login("yacine@loop.demo");
  assert.equal((await call("GET", "/api/admin/transactions")).status, 403);
  // 60 recharges validées d'une agence, plus anciennes que celles des données d'exemple.
  const db = await load();
  const agency = db.users.find((u) => u.email === "agence@loop.demo")!;
  for (let i = 0; i < 60; i++) {
    insertTransaction(db, { id: newId(), ref: `T-LOT${String(i).padStart(3, "0")}`, userId: agency.id, type: "recharge", label: "Recharge par virement", amount: 10_000, status: "Validé", method: "virement bancaire", createdAt: Date.now() - 400 * 86_400_000 + i * 60_000 });
  }
  save(db);
  await login("admin@loop.demo", "AdminLoop2026");
  const s = await state(), store = await load();
  // État de l'équipe : toutes les opérations en cours, et elles seules ; un retrait en cours dit s'il est le premier du
  // clipper (aucun retrait validé).
  const queue = store.transactions.filter((t) => t.type !== "gain" && t.status === "En cours");
  assert.ok(queue.length > 0);
  assert.deepEqual(s.transactions.map((t: Op) => t.id).sort(), queue.map((t) => t.id).sort());
  const withdrawals = s.transactions.filter((t: Op) => t.type === "retrait");
  assert.ok(withdrawals.length > 0);
  for (const t of withdrawals) assert.equal(t.firstWithdrawal, !store.transactions.some((x) => x.userId === t.userId && x.type === "retrait" && x.status === "Validé"), t.ref);

  const get = async (q: string) => {
    const r = await call("GET", `/api/admin/transactions?${q}`);
    assert.equal(r.status, 200, q);
    return r.data as Page;
  };
  // Pages de 50 : celles en cours d'abord, puis les plus récentes ; page au-delà de la dernière ramenée à la dernière ;
  // titulaires de la page avec leur profil complet.
  const order = store.transactions.filter((t) => t.type === "recharge")
    .sort((a, b) => Number(b.status === "En cours") - Number(a.status === "En cours") || b.createdAt - a.createdAt).map((t) => t.id);
  const first = await get("type=recharge"), last = await get("type=recharge&page=99");
  assert.ok(order.length > 50 && order.length <= 100);
  assert.deepEqual([first.total, first.page, first.pageSize, first.type, first.at, last.page], [order.length, 0, 50, "recharge", null, 1]);
  assert.deepEqual([...first.items, ...last.items].map((t) => t.id), order);
  assert.deepEqual(first.users.map((u) => u.id).sort(), [...new Set(first.items.map((t) => t.userId))].sort());
  assert.ok(first.users.every((u) => typeof u.email === "string"));
  // Opération visée par un lien : la plus ancienne du lot, sur la dernière page de son type.
  const oldest = store.transactions.find((t) => t.ref === "T-LOT000")!.id;
  const at = await get(`at=${oldest}`);
  assert.deepEqual([at.type, at.at, at.page, at.items.at(-1)!.id], ["recharge", oldest, 1, oldest]);
  assert.deepEqual([(await get(`type=retrait&at=${oldest}`)).at, (await get("at=inconnue")).at], [null, null]);
  // Par compte et type ; par identifiant (gains ignorés).
  const yacine = store.users.find((u) => u.email === "yacine@loop.demo")!;
  const mine = await get(`type=retrait&user=${yacine.id}`);
  assert.deepEqual(mine.items.map((t) => t.id).sort(), store.transactions.filter((t) => t.type === "retrait" && t.userId === yacine.id).map((t) => t.id).sort());
  const gain = store.transactions.find((t) => t.type === "gain")!;
  assert.deepEqual((await get(`ids=${gain.id},${oldest}`)).items.map((t) => t.id), [oldest]);
  // Paramètres refusés.
  for (const q of ["type=gain", "page=-1", "ids=,,", `ids=${Array.from({ length: 51 }, (_, i) => `t${i}`).join(",")}`]) {
    assert.equal((await call("GET", `/api/admin/transactions?${q}`)).status, 400, q);
  }
});

test("journal d'audit : tenu par le serveur seulement ; la version autonome valide les filtres et répond un journal vide, à l'équipe seulement", async () => {
  await call("POST", "/api/auth/logout");
  assert.equal((await call("GET", "/api/admin/audit")).status, 401);
  await login("yacine@loop.demo");
  assert.equal((await call("GET", "/api/admin/audit")).status, 403);
  await login("admin@loop.demo", "AdminLoop2026");
  assert.deepEqual(await call("GET", "/api/admin/audit?group=argent&page=2"), { status: 200, data: { items: [], total: 0, page: 0, pageSize: 50, offline: true } });
  assert.deepEqual(await call("GET", "/api/admin/audit?group=inconnu"), { status: 400, data: { error: "Famille d'opérations invalide" } });
  assert.deepEqual(await call("GET", "/api/admin/audit?page=-1"), { status: 400, data: { error: "Page invalide" } });
});

test("réinitialisation : retour aux données d'exemple", async () => {
  await offlineApi.reset();
  assert.equal((await call("GET", "/api/state")).data.user, null);
  assert.equal((await login("atlas@test.dz", "Atlas2026x")).status, 400);
});
