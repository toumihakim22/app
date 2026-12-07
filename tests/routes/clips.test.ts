// Routes des clips (POST /api/clips ; POST /api/clips/[id]/views, review, ownership, appeal ; POST /api/appeals/[id]/review) :
// envoi contrôlé par le serveur (rôle, campagne active et rejointe, plateforme acceptée, lien du compte vérifié, doublons
// de lien et de vidéo, entre clippers aussi), vues relevées par l'équipe, validation (seuil, plafond par clip ou par
// plateforme, budget, risque élevé et propriété à confirmer), gain crédité avec son délai, vues supplémentaires payées
// jusqu'au plafond, refus motivé, recours du clipper et décision de l'équipe.
import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "../../lib/server/db";
import { admin, campaignBody, fails, liveCampaign, ok, signup, state, submitClip, teamClip, verifiedClipper, videoUrl, type Actor } from "./actors";
import { client, setEnv, withTestDb, type Client } from "./harness";

withTestDb("cb-routes-clips-");

type Pub = { id: string; status: string; paid: number; reason: string | null; title: string; riskScore?: number; riskFlags?: string[]; ownership?: string; ownershipNote?: string; ownershipToConfirm?: boolean };
type Tx = { type: string; amount: number; status: string; label: string; availableAt: string | null };
type Note = { text: string };

// Clip tel qu'un rôle le voit : dans son état (clipper, agence) ; l'équipe le demande par son identifiant (teamClip).
const pubOf = async (c: Actor, id: string): Promise<Pub | undefined> => {
  const s = await state(c);
  return s.me.role === "admin" ? teamClip(c, id) : s.publications.find((p: Pub) => p.id === id);
};
const views = async (team: Actor, id: string, n: number, likes?: number) => ok(await team("POST", `/api/clips/${id}/views`, { views: n, likes }), `relevé de ${n} vues`);
const approve = (team: Actor, id: string, o: { confirmOwnership?: boolean; confirmRisk?: boolean } = {}) => team("POST", `/api/clips/${id}/review`, { approve: true, ...o });
const refuse = (team: Actor, id: string, reason?: string) => team("POST", `/api/clips/${id}/review`, { approve: false, reason });
/** Capture d'écran d'un recours : PNG valide d'un pixel. */
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

test("envoi : rôle, campagne active et rejointe, plateforme, compte vérifié, lien et doublons contrôlés", async () => {
  const team = await admin(), agency = await signup("agence");
  const pending = ok(await agency("POST", "/api/campaigns", campaignBody()), "campagne en attente").data.id as string;
  const live = await liveCampaign(agency, team, { platforms: ["TikTok", "Instagram"] });
  const clipper = await verifiedClipper(["TikTok"]);
  const url = videoUrl(clipper, "TikTok");
  const send = (c: Client, campaignId: string, ...links: { platform: string; url: string }[]) => c("POST", "/api/clips", { campaignId, title: "Mon clip", links });
  const tiktok = (u: string) => ({ platform: "TikTok", url: u });

  fails(await send(client(), live, tiktok(url)), 401);
  fails(await send(agency, live, tiktok(url)), 403);
  fails(await send(clipper, live, tiktok(url)), 400, "Rejoignez la campagne avant de soumettre un clip");
  fails(await clipper("POST", `/api/campaigns/${pending}/membership`, { joined: true }), 400, "Cette campagne n'accepte pas de nouveaux clippers");
  fails(await send(clipper, pending, tiktok(url)), 400, "Cette campagne n'accepte plus de clips");
  ok(await clipper("POST", `/api/campaigns/${live}/membership`, { joined: true }), "campagne rejointe");
  fails(await send(clipper, live), 400, "Ajoutez le lien de votre clip");
  fails(await send(clipper, live, tiktok(url), tiktok(videoUrl(clipper, "TikTok"))), 400, "Un seul lien par plateforme");
  fails(await send(clipper, live, { platform: "YouTube", url: "https://www.youtube.com/shorts/abcdefghijk" }), 400, "Cette campagne n'accepte pas YouTube");
  fails(await send(clipper, live, tiktok(url.replace("www.tiktok.com", "www.tiktok.com.exemple.dz"))), 400, "Le lien doit être un lien TikTok (https://…)");
  fails(await send(clipper, live, tiktok(url.replace("https:", "http:"))), 400, "Le lien doit être un lien TikTok (https://…)");
  fails(await send(clipper, live, { platform: "Instagram", url: "https://www.instagram.com/reel/C1234567890/" }), 400, "Vérifiez d'abord votre compte Instagram");
  fails(await send(clipper, live, tiktok("https://www.tiktok.com/@quelquun/video/7351000000000000001")), 400, `Ce lien ne vient pas de votre compte TikTok vérifié (@${clipper.handles.TikTok})`);
  fails(await send(clipper, live, tiktok("https://vm.tiktok.com/ZMabcdef/")), 400, "Lien TikTok incomplet");

  const { ids } = ok(await send(clipper, live, tiktok(url)), "clip envoyé").data;
  assert.equal(ids.length, 1);
  fails(await send(clipper, live, tiktok(url)), 400, `Ce lien a déjà été soumis : ${url}`);
  fails(await send(clipper, live, tiktok(`${url}?is_from_webapp=1`)), 400, `Cette vidéo a déjà été soumise : ${url}?is_from_webapp=1`);
  // La même vidéo Instagram envoyée par un autre clipper (le lien ne nomme pas le compte) : refusée aussi.
  const [first, second] = [await verifiedClipper(["Instagram"]), await verifiedClipper(["Instagram"])];
  const reel = videoUrl(first, "Instagram");
  for (const c of [first, second]) ok(await c("POST", `/api/campaigns/${live}/membership`, { joined: true }), "campagne rejointe");
  ok(await send(first, live, { platform: "Instagram", url: reel }), "reel envoyé");
  fails(await send(second, live, { platform: "Instagram", url: reel }), 400, `Ce lien a déjà été soumis : ${reel}`);
  fails(await send(second, live, { platform: "Instagram", url: reel.replace("/reel/", "/p/") }), 400, `Cette vidéo a déjà été soumise : ${reel.replace("/reel/", "/p/")}`);

  // Le clipper voit son clip en attente, sans score de risque ni propriété (réservés à l'équipe) ; l'agence voit les clips
  // de ses campagnes seulement.
  const mine = await pubOf(clipper, ids[0]);
  assert.equal(mine?.status, "En attente");
  assert.equal(mine?.paid, 0);
  assert.ok(mine && !("riskScore" in mine) && !("ownership" in mine), "score de risque et propriété réservés à l'équipe");
  const seen = await pubOf(team, ids[0]);
  assert.equal(seen?.ownership, "simulated");
  assert.deepEqual(seen?.riskFlags, ["Compte récent"]);
  assert.equal(seen?.riskScore, 20);
  assert.ok(await pubOf(agency, ids[0]), "l'agence voit le clip de sa campagne");
  assert.equal(await pubOf(await signup("agence"), ids[0]), undefined);
  assert.equal(await pubOf(first, ids[0]), undefined);
});

test("validation : équipe seulement, seuil atteint, gain crédité avec son délai, vues supplémentaires jusqu'au plafond", async () => {
  const team = await admin(), agency = await signup("agence");
  const live = await liveCampaign(agency, team, { minPayout: 1_000, maxPayout: 5_000 });
  const clipper = await verifiedClipper(["TikTok"]);
  const [id] = await submitClip(clipper, live, ["TikTok"]);
  for (const other of [clipper, agency]) {
    fails(await approve(other, id), 403);
    fails(await other("POST", `/api/clips/${id}/views`, { views: 50_000 }), 403);
  }
  fails(await approve(team, id), 400, "Seuil non atteint");
  await views(team, id, 4_000); // 800 DA, sous le seuil de 1 000 DA
  fails(await approve(team, id), 400, "Seuil non atteint");
  fails(await team("POST", `/api/clips/${id}/views`, { views: 3_000 }), 400, "Le nombre de vues ne peut pas diminuer");
  await views(team, id, 10_000, 500); // 10 000 vues à 200 DA les 1 000 : 2 000 DA
  ok(await approve(team, id), "validation");

  let s = await state(clipper);
  assert.equal(s.publications.find((p: Pub) => p.id === id).status, "Validée");
  const gain = s.transactions.find((t: Tx) => t.type === "gain") as Tx;
  assert.equal(gain.amount, 2_000);
  assert.equal(gain.status, "Validé");
  // Retirable après le délai de sécurité (holdDays : 3 jours).
  const hold = Date.parse(gain.availableAt!) - Date.now();
  assert.ok(hold > 2.9 * 86_400_000 && hold <= 3 * 86_400_000, `délai de ${hold} ms`);
  assert.deepEqual([s.me.available, s.me.pending, s.me.earned], [0, 2_000, 2_000]);
  assert.ok(s.notifications.some((n: Note) => /^\+2\s000 DA pour « Clip \d+ »/.test(n.text)), "gain notifié au clipper");
  fails(await approve(team, id), 400, "Ce clip a déjà été traité");
  fails(await refuse(team, id, "Trop tard"), 400, "Ce clip a déjà été traité");

  // Vues supplémentaires pendant la fenêtre de gains : la différence est payée, jamais au-delà du plafond.
  await views(team, id, 20_000); // 4 000 DA : +2 000
  await views(team, id, 100_000); // 20 000 DA, plafond 5 000 : +1 000
  await views(team, id, 200_000); // plafond atteint : rien
  s = await state(clipper);
  assert.equal(s.publications.find((p: Pub) => p.id === id).paid, 5_000);
  assert.deepEqual(s.transactions.filter((t: Tx) => t.type === "gain").map((t: Tx) => t.amount).sort((a: number, b: number) => a - b), [1_000, 2_000, 2_000]);
  assert.equal(s.transactions.filter((t: Tx) => t.label.endsWith("· vues supplémentaires")).length, 2);
  assert.equal(s.me.earned, 5_000);
  assert.equal((await state(agency)).campaigns.find((c: { id: string }) => c.id === live).spent, 5_000);
});

test("plafond choisi par l'agence : partagé par les liens d'un envoi (par clip) ou propre à chaque plateforme", async () => {
  const team = await admin(), agency = await signup("agence");
  const perClip = await liveCampaign(agency, team, { maxPayout: 5_000 });
  const perPlatform = await liveCampaign(agency, team, { maxPayout: 5_000, capScope: "platform" });
  const clipper = await verifiedClipper(["TikTok", "Instagram"]);
  // 20 000 vues par lien : 4 000 DA chacun. Par clip, le second lien n'a droit qu'au reste du plafond (1 000 DA).
  for (const [campaign, expected] of [[perClip, [4_000, 1_000]], [perPlatform, [4_000, 4_000]]] as const) {
    const ids = await submitClip(clipper, campaign, ["TikTok", "Instagram"]);
    for (const id of ids) {
      await views(team, id, 20_000, 2_000);
      ok(await approve(team, id), "validation");
    }
    const s = await state(clipper);
    assert.deepEqual(ids.map((id) => s.publications.find((p: Pub) => p.id === id).paid), expected);
  }
});

test("risque élevé confirmé par l'équipe ; budget consommé : campagne terminée, plus aucune validation", async () => {
  const team = await admin(), agency = await signup("agence");
  const live = await liveCampaign(agency, team, { budget: 50_000, maxPayout: 50_000 });
  const clipper = await verifiedClipper(["TikTok"]);
  const [first] = await submitClip(clipper, live, ["TikTok"]);
  const [second] = await submitClip(clipper, live, ["TikTok"]);
  await views(team, first, 300_000); // pic de vues dès le premier relevé (45) et compte récent (20) : score 65, élevé
  const risky = await pubOf(team, first);
  assert.equal(risky?.riskScore, 65);
  assert.deepEqual(risky?.riskFlags, ["Pic de vues soudain", "Compte récent"]);
  fails(await approve(team, first), 409, "Clip à risque élevé");
  ok(await approve(team, first, { confirmRisk: true }), "validation, risque examiné");
  assert.ok((await state(team)).activity.some((a: Note) => a.text === `Risque élevé accepté par Équipe pour le clip « ${risky?.title} » (score 65/100).`), "décision tracée au journal");
  // 300 000 vues : 60 000 DA, ramenés au plafond et au budget (50 000 DA) ; la campagne est terminée.
  const s = await state(agency);
  const c = s.campaigns.find((x: { id: string }) => x.id === live);
  assert.equal(c.spent, 50_000);
  assert.equal(c.status, "Terminée");
  assert.ok(s.notifications.some((n: Note) => n.text.includes("est entièrement consommé")), "agence prévenue");
  assert.equal((await pubOf(clipper, first))?.paid, 50_000);
  await views(team, second, 10_000);
  fails(await approve(team, second), 400, "Cette campagne est terminée : ce clip ne peut plus être validé");
  ok(await refuse(team, second, "Campagne terminée"), "refus encore possible");
  fails(await clipper("POST", "/api/clips", { campaignId: live, title: "Trop tard", links: [{ platform: "TikTok", url: videoUrl(clipper, "TikTok") }] }), 400, "Cette campagne n'accepte plus de clips");
});

test("propriété non vérifiée par l'API : l'équipe la confirme pour valider le clip et pour payer ses vues", async () => {
  const team = await admin(), agency = await signup("agence");
  const live = await liveCampaign(agency, team, { platforms: ["TikTok"] });
  const clipper = await verifiedClipper(["TikTok"]);
  // Clés TikTok présentes (comme en production) : aucune API TikTok ne permet ce contrôle, vérification par l'équipe.
  setEnv({ TIKTOK_CLIENT_KEY: "cle-essai", TIKTOK_CLIENT_SECRET: "secret-essai" });
  let a: string, b: string;
  try {
    [a] = await submitClip(clipper, live, ["TikTok"]);
    [b] = await submitClip(clipper, live, ["TikTok"]);
  } finally {
    setEnv({ TIKTOK_CLIENT_KEY: undefined, TIKTOK_CLIENT_SECRET: undefined });
  }
  const manual = await pubOf(team, a);
  assert.equal(manual?.ownership, "manual");
  assert.equal(manual?.ownershipToConfirm, true);
  assert.match(manual?.ownershipNote ?? "", /^Aucune API TikTok autorisée pour ce contrôle/);
  await views(team, a, 10_000, 500);
  fails(await approve(team, a), 400, "Propriété de la vidéo non vérifiée par l'API");
  ok(await approve(team, a, { confirmOwnership: true }), "validation, propriété confirmée");
  const confirmed = await pubOf(team, a);
  assert.equal(confirmed?.ownership, "confirmed");
  assert.equal(confirmed?.paid, 2_000);
  assert.match(confirmed?.ownershipNote ?? "", /^Confirmée par Équipe après vérification manuelle \(Aucune API TikTok/);
  fails(await team("POST", `/api/clips/${a}/ownership`, { confirm: true }), 400, "La propriété de cette vidéo est déjà vérifiée");

  // Confirmation hors validation : équipe seulement, case cochée obligatoire ; la validation n'en redemande pas.
  fails(await clipper("POST", `/api/clips/${b}/ownership`, { confirm: true }), 403);
  fails(await team("POST", `/api/clips/${b}/ownership`, {}), 400, "Confirmez avoir vérifié la propriété de la vidéo");
  ok(await team("POST", `/api/clips/${b}/ownership`, { confirm: true }), "propriété confirmée");
  await views(team, b, 10_000, 500);
  ok(await approve(team, b), "validation sans nouvelle confirmation");
  // Clip validé avant le contrôle de propriété (migration 0013, simulé en base) : ses vues supplémentaires ne sont payées
  // qu'une fois la propriété confirmée.
  await (await getDb()).update(schema.publications).set({ ownership: "manual" }).where(eq(schema.publications.id, b));
  await views(team, b, 20_000, 1_000);
  assert.equal((await pubOf(team, b))?.paid, 2_000);
  ok(await team("POST", `/api/clips/${b}/ownership`, { confirm: true }), "propriété confirmée");
  await views(team, b, 30_000, 1_500);
  assert.equal((await pubOf(team, b))?.paid, 6_000);
});

test("refus motivé, recours du clipper (une seule fois, preuve exigée) et décision motivée de l'équipe", async () => {
  const team = await admin(), agency = await signup("agence");
  const live = await liveCampaign(agency, team, { minPayout: 1_000 });
  const clipper = await verifiedClipper(["TikTok"]), stranger = await verifiedClipper(["TikTok"]);
  const [refused] = await submitClip(clipper, live, ["TikTok"]);
  const [other] = await submitClip(clipper, live, ["TikTok"]);
  const [pending] = await submitClip(clipper, live, ["TikTok"]);
  fails(await refuse(team, refused), 400, "Motif manquant");
  fails(await refuse(team, refused, "  "), 400, "Motif obligatoire");
  fails(await refuse(agency, refused, "Hors sujet"), 403);
  ok(await refuse(team, refused, "Vidéo hors sujet"), "refus");
  let s = await state(clipper);
  const clip = s.publications.find((p: Pub) => p.id === refused) as Pub;
  assert.equal(clip.status, "Refusée");
  assert.equal(clip.reason, "Vidéo hors sujet");
  assert.ok(s.notifications.some((n: Note) => n.text === `Clip « ${clip.title} » refusé : Vidéo hors sujet.`), "refus notifié avec son motif");

  const appeal = { message: "Ma vidéo respecte toutes les règles de la campagne.", proof: PNG };
  const contest = (c: Actor, id: string, body: object = appeal) => c("POST", `/api/clips/${id}/appeal`, body);
  fails(await contest(agency, refused), 403);
  fails(await contest(stranger, refused), 404, "Clip introuvable");
  fails(await contest(clipper, pending), 400, "Seul un clip refusé peut être contesté");
  fails(await contest(clipper, refused, { ...appeal, message: "Pas d'accord" }), 400, "Expliquez votre contestation en 20 caractères au moins");
  fails(await contest(clipper, refused, { ...appeal, proof: "" }), 400, "Ajoutez une capture d'écran comme preuve");
  fails(await contest(clipper, refused, { ...appeal, proof: "data:image/png;base64,AAAAAAAAAAAAAAAA" }), 400, "Image invalide (JPEG, PNG ou WebP)");
  const appealId = ok(await contest(clipper, refused), "recours").data.id as string;
  fails(await contest(clipper, refused), 400, "Vous avez déjà contesté ce clip");
  // Le recours est vu par le clipper et par l'équipe (prévenue), jamais par l'agence.
  assert.deepEqual((await state(clipper)).appeals.map((x: { id: string }) => x.id), [appealId]);
  assert.deepEqual((await state(agency)).appeals, []);
  const t = await state(team);
  assert.ok(t.appeals.some((x: { id: string }) => x.id === appealId));
  assert.ok(t.notifications.some((n: Note) => n.text.includes("conteste le refus du clip")), "équipe prévenue");

  // Décision : équipe seulement, motif obligatoire ; accepté, le clip est validé par les règles d'une validation.
  const decide = (c: Actor, id: string, approve: boolean, reason: string) => c("POST", `/api/appeals/${id}/review`, { approve, reason });
  fails(await decide(clipper, appealId, true, "Vidéo conforme"), 403);
  fails(await decide(team, appealId, true, "Ok"), 400, "Indiquez le motif de votre décision (3 caractères minimum)");
  fails(await decide(team, appealId, true, "Vidéo conforme"), 400, "Seuil non atteint");
  assert.equal((await state(team)).appeals.find((x: { id: string }) => x.id === appealId).status, "En attente");
  await views(team, refused, 10_000, 500);
  ok(await decide(team, appealId, true, "Vidéo conforme"), "recours accepté");
  s = await state(clipper);
  assert.equal(s.publications.find((p: Pub) => p.id === refused).status, "Validée");
  assert.equal(s.publications.find((p: Pub) => p.id === refused).paid, 2_000);
  assert.deepEqual(s.appeals.map((x: { status: string; decisionNote: string }) => [x.status, x.decisionNote]), [["Acceptée", "Vidéo conforme"]]);
  fails(await decide(team, appealId, false, "Finalement non"), 400, "Ce recours a déjà été traité");

  // Recours refusé : le clip reste refusé et ne peut plus être contesté.
  ok(await refuse(team, other, "Lien privé"), "refus");
  const second = ok(await contest(clipper, other), "recours").data.id as string;
  ok(await decide(team, second, false, "Lien toujours privé"), "recours refusé");
  s = await state(clipper);
  assert.equal(s.publications.find((p: Pub) => p.id === other).status, "Refusée");
  assert.equal(s.appeals.find((x: { id: string }) => x.id === second).status, "Refusée");
  fails(await contest(clipper, other), 400, "Vous avez déjà contesté ce clip");
});
