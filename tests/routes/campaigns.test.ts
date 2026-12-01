// Routes des campagnes (POST /api/campaigns, PUT, PATCH, DELETE /api/campaigns/[id], POST /api/campaigns/[id]/budget) :
// connexion, rôle et propriétaire contrôlés par le serveur, règles de la campagne, approbation par l'équipe avec le
// montant débité confirmé, crédit de l'agence débité, ajout de budget, refus et relance, fin avec remboursement (avant
// et après des gains).
import assert from "node:assert/strict";
import { test } from "node:test";
import { admin, campaignBody, fails, fund, liveCampaign, ok, signup, state, submitClip, verifiedClipper, type Actor } from "./actors";
import { client, withTestDb } from "./harness";

withTestDb("cb-routes-campaigns-");

const campaignOf = async (c: Actor, id: string) => (await state(c)).campaigns.find((x: { id: string }) => x.id === id);

test("création : connexion, rôle, règles de la campagne et origine contrôlés", async () => {
  fails(await client()("POST", "/api/campaigns", campaignBody()), 401);
  const clipper = await signup("clipper");
  fails(await clipper("POST", "/api/campaigns", campaignBody()), 403);
  const agency = await signup("agence");
  fails(await agency("POST", "/api/campaigns", campaignBody({ budget: 10_000 })), 400, /[Bb]udget minimum/);
  fails(await agency("POST", "/api/campaigns", campaignBody({ budget: 60_000, maxPayout: 70_000 })), 400, "Le plafond par clip ne peut pas dépasser le budget");
  fails(await agency("POST", "/api/campaigns", campaignBody({ budget: 60_000, maxPayout: 70_000, capScope: "platform" })), 400, "Le plafond par plateforme ne peut pas dépasser le budget");
  fails(await agency("POST", "/api/campaigns", { ...campaignBody(), capScope: "lien" }), 400, "Choix du plafond inconnu");
  fails(await agency("POST", "/api/campaigns", { ...campaignBody(), rate: 5 }), 400, "Tarif minimum");
  fails(await agency("POST", "/api/campaigns", { ...campaignBody(), platforms: [] }), 400, "Choisissez au moins une plateforme");
  fails(await agency("POST", "/api/campaigns", "{", { raw: "{" }), 400, "Corps de requête JSON attendu");
  // Requête envoyée depuis un autre site avec les cookies de l'agence : refusée avant toute lecture.
  const forged = client({ origin: "https://autre-site.example" });
  for (const [k, v] of agency.jar) forged.jar.set(k, v);
  fails(await forged("POST", "/api/campaigns", campaignBody()), 403, "Origine non autorisée");
  const { id } = ok(await agency("POST", "/api/campaigns", campaignBody({ title: "Défi Sahara" })), "création").data;
  const c = await campaignOf(agency, id);
  assert.equal(c.status, "En attente");
  assert.equal(c.capScope, "clip");
  assert.equal(c.reserved, 0);
});

test("modification et suppression : la seule agence propriétaire, avant le financement", async () => {
  const [owner, other] = [await signup("agence"), await signup("agence")];
  const { id } = ok(await owner("POST", "/api/campaigns", campaignBody()), "création").data;
  fails(await other("PUT", `/api/campaigns/${id}`, campaignBody()), 403);
  fails(await other("DELETE", `/api/campaigns/${id}`), 403);
  fails(await other("PATCH", `/api/campaigns/${id}`, { status: "En pause" }), 403);
  ok(await owner("PUT", `/api/campaigns/${id}`, campaignBody({ title: "Titre corrigé", capScope: "platform" })), "modification");
  const c = await campaignOf(owner, id);
  assert.equal(c.title, "Titre corrigé");
  assert.equal(c.capScope, "platform");
  fails(await owner("PUT", "/api/campaigns/inconnue", campaignBody()), 404);
  ok(await owner("DELETE", `/api/campaigns/${id}`), "suppression");
  assert.equal(await campaignOf(owner, id), undefined);
});

test("approbation : seule l'équipe, montant débité confirmé, crédit de l'agence suffisant", async () => {
  const team = await admin(), agency = await signup("agence");
  const { id } = ok(await agency("POST", "/api/campaigns", campaignBody({ budget: 100_000 })), "création").data;
  fails(await agency("PATCH", `/api/campaigns/${id}`, { status: "Active" }), 400, "Action impossible sur cette campagne");
  fails(await team("PATCH", `/api/campaigns/${id}`, { status: "Active" }), 400, "Confirmez le montant débité à l'agence");
  fails(await team("PATCH", `/api/campaigns/${id}`, { status: "Active", expectedCost: 100_000 }), 409, "115 000");
  fails(await team("PATCH", `/api/campaigns/${id}`, { status: "Active", expectedCost: 115_000 }), 400, "Crédit de l'agence insuffisant");
  await fund(agency, team, 120_000);
  ok(await team("PATCH", `/api/campaigns/${id}`, { status: "Active", expectedCost: 115_000 }), "approbation");
  const s = await state(agency);
  assert.equal(s.me.credit, 5_000);
  const c = s.campaigns.find((x: { id: string }) => x.id === id);
  assert.equal(c.status, "Active");
  assert.equal(c.reserved, 115_000);
  assert.ok(c.startedAt);
  // Financée : ni modifiable ni supprimable.
  fails(await agency("PUT", `/api/campaigns/${id}`, campaignBody()), 400, "Cette campagne ne peut plus être modifiée");
  fails(await agency("DELETE", `/api/campaigns/${id}`), 400, "Cette campagne ne peut pas être supprimée");
  // Ajout de budget : montant et commission sur le budget total prélevés sur le crédit.
  fails(await agency("POST", `/api/campaigns/${id}/budget`, { amount: 10_000 }), 400, "Crédit insuffisant");
  await fund(agency, team, 10_000);
  ok(await agency("POST", `/api/campaigns/${id}/budget`, { amount: 10_000 }), "ajout de budget");
  const after = await state(agency);
  assert.equal(after.me.credit, 15_000 - 11_500);
  const topped = after.campaigns.find((x: { id: string }) => x.id === id);
  assert.equal(topped.budget, 110_000);
  assert.equal(topped.reserved, 126_500);
});

test("refus avec motif, relance par l'agence, mise en avant par l'équipe seulement", async () => {
  const team = await admin(), agency = await signup("agence");
  const { id } = ok(await agency("POST", "/api/campaigns", campaignBody()), "création").data;
  fails(await team("PATCH", `/api/campaigns/${id}`, { status: "Refusée" }), 400, "Indiquez le motif du refus");
  ok(await team("PATCH", `/api/campaigns/${id}`, { status: "Refusée", reason: "Règles trop vagues" }), "refus");
  let c = await campaignOf(agency, id);
  assert.equal(c.status, "Refusée");
  assert.equal(c.reviewNote, "Règles trop vagues");
  ok(await agency("PUT", `/api/campaigns/${id}`, campaignBody({ title: "Règles précisées" })), "relance");
  c = await campaignOf(agency, id);
  assert.equal(c.status, "En attente");
  assert.equal(c.reviewNote, null);
  const live = await liveCampaign(agency, team);
  fails(await agency("PATCH", `/api/campaigns/${live}`, { top: true }), 403);
  ok(await team("PATCH", `/api/campaigns/${live}`, { top: true }), "mise en avant");
  ok(await agency("PATCH", `/api/campaigns/${live}`, { status: "En pause" }), "pause par l'agence");
  ok(await agency("PATCH", `/api/campaigns/${live}`, { status: "Active" }), "reprise par l'agence");
  fails(await agency("PATCH", `/api/campaigns/${live}`, { status: "Terminée" }), 400, "Action impossible sur cette campagne");
});

test("fin de campagne : le budget non consommé et sa commission sont rendus à l'agence", async () => {
  const team = await admin(), agency = await signup("agence");
  const id = await liveCampaign(agency, team, { budget: 80_000 });
  assert.equal((await state(agency)).me.credit, 0);
  ok(await team("PATCH", `/api/campaigns/${id}`, { status: "Terminée" }), "fin de campagne");
  const s = await state(agency);
  assert.equal(s.me.credit, 92_000);
  assert.equal(s.campaigns.find((x: { id: string }) => x.id === id).reserved, 0);
  fails(await team("PATCH", `/api/campaigns/${id}`, { status: "Active" }), 400, "Cette campagne est close");
  fails(await agency("POST", `/api/campaigns/${id}/budget`, { amount: 10_000 }), 400, "Cette campagne est close");
});

test("fin d'une campagne entamée : budget non consommé et commission correspondante rendus, gains des clippers gardés", async () => {
  const team = await admin(), agency = await signup("agence");
  const id = await liveCampaign(agency, team, { budget: 100_000 }); // 115 000 DA débités
  const clipper = await verifiedClipper(["TikTok"]);
  const [clip] = await submitClip(clipper, id, ["TikTok"]);
  ok(await team("POST", `/api/clips/${clip}/views`, { views: 40_000, likes: 2_000 }), "relevé"); // 8 000 DA
  ok(await team("POST", `/api/clips/${clip}/review`, { approve: true }), "validation");
  ok(await team("PATCH", `/api/campaigns/${id}`, { status: "Terminée" }), "fin de campagne");
  // Rendu : les 92 000 DA non consommés, et la commission prélevée au-delà de celle du budget consommé (15 000 − 1 200).
  const s = await state(agency);
  assert.equal(s.me.credit, 105_800);
  const c = s.campaigns.find((x: { id: string }) => x.id === id);
  assert.deepEqual([c.status, c.spent, c.reserved], ["Terminée", 8_000, 9_200]);
  // Les vues relevées après la fin ne sont plus payées (elles le seraient encore : 12 000 DA pour 60 000 vues) ; le gain
  // déjà versé reste au clipper.
  ok(await team("POST", `/api/clips/${clip}/views`, { views: 60_000, likes: 3_000 }), "relevé après la fin");
  assert.equal((await state(clipper)).me.earned, 8_000);
  const after = (await state(agency)).campaigns.find((x: { id: string }) => x.id === id);
  assert.deepEqual([after.spent, after.reserved], [8_000, 9_200]);
});
