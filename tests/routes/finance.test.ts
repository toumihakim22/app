// Tableau de bord financier de l'équipe, par les vraies routes : GET /api/admin/finance (indicateurs, contrôle de
// cohérence, détail des opérations), GET /api/admin/finance/export (CSV du registre) et POST /api/admin/finance/entries
// (frais d'un prestataire de paiement, correction du crédit d'une agence). Après un vrai parcours (recharge confirmée,
// campagne approuvée, clip validé), le registre concorde avec les soldes et les statistiques ; filtres, écritures et
// accès sont contrôlés par le serveur.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BRAND_NAME } from "../../lib/brand";
import { admin, fails, liveCampaign, ok, signup, state, submitClip, verifiedClipper } from "./actors";
import { client, withTestDb } from "./harness";

withTestDb("cb-routes-finance-");

type Flow = { amount: number; count: number };
type Report = {
  indicators: Record<string, number | Flow | null>; anomalies: { code: string; severity: string }[];
  entries: { rows: { kind: string; amount: number; note: string | null; actor: string | null }[]; total: number; page: number; pageSize: number };
};
const flow = (r: Report, k: string) => r.indicators[k] as Flow;
const num = (r: Report, k: string) => r.indicators[k] as number;

test("registre concordant après un vrai parcours ; filtres, export CSV et accès contrôlés", async () => {
  const team = await admin(), agency = await signup("agence");
  // Campagne de 100 000 DA à 15 % (115 000 DA rechargés puis prélevés), un clip validé à 10 000 vues (2 000 DA, 300 DA de commission).
  const campaignId = await liveCampaign(agency, team, { budget: 100_000, rate: 200 });
  const clipper = await verifiedClipper(["TikTok"]);
  const [clipId] = await submitClip(clipper, campaignId, ["TikTok"]);
  ok(await team("POST", `/api/clips/${clipId}/views`, { views: 10_000, likes: 500 }), "relevé");
  ok(await team("POST", `/api/clips/${clipId}/review`, { approve: true }), "validation");

  const r = ok(await team("GET", "/api/admin/finance"), "tableau de bord").data as Report;
  assert.deepEqual(r.anomalies, [], "registre, soldes et statistiques concordent");
  assert.deepEqual(flow(r, "recharges"), { amount: 115_000, count: 1 });
  assert.deepEqual(flow(r, "budgetReserved"), { amount: 115_000, count: 1 });
  assert.deepEqual(flow(r, "budgetSpent"), { amount: 2_000, count: 1 });
  assert.deepEqual(flow(r, "commissions"), { amount: 300, count: 1 });
  assert.equal(num(r, "revenue"), 300);
  assert.equal(num(r, "budgetAvailable"), 112_700);
  assert.equal(num(r, "clipperPending"), 2_000);
  // Argent des clients = recharges moins revenus de la plateforme (aucun retrait ni coût) : rien de compté deux fois.
  assert.equal(num(r, "clientFunds"), 115_000 - 300);
  assert.equal(r.indicators.subscriptions, null);
  assert.equal(r.indicators.featured, null);
  assert.deepEqual(r.entries.rows.map((e) => e.kind).sort(), ["commission", "financement", "gain", "recharge"]);

  // Filtres : groupe, période (demain : aucun mouvement, soldes inchangés), page, paramètres invalides.
  const gains = ok(await team("GET", "/api/admin/finance?group=gains"), "filtre gains").data as Report;
  assert.deepEqual(gains.entries.rows.map((e) => [e.kind, e.amount]), [["gain", 2_000]]);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const empty = ok(await team("GET", `/api/admin/finance?from=${tomorrow}`), "période future").data as Report;
  assert.equal(empty.entries.total, 0);
  assert.deepEqual(flow(empty, "recharges"), { amount: 0, count: 0 });
  assert.equal(num(empty, "clientFunds"), num(r, "clientFunds"));
  assert.equal((ok(await team("GET", "/api/admin/finance?page=9"), "page au-delà").data as Report).entries.page, 0);
  fails(await team("GET", "/api/admin/finance?group=bonus"), 400, "Type d'opération invalide");
  fails(await team("GET", "/api/admin/finance?page=-1"), 400, "Page invalide");
  fails(await team("GET", "/api/admin/finance?from=2026-13-01"), 400, "Date de début invalide (AAAA-MM-JJ)");
  fails(await team("GET", "/api/admin/finance?from=2026-11-30&to=2026-11-01"), 400, "La date de début doit précéder la date de fin");

  // Export CSV : du plus ancien au plus récent, libellés en français, filtres appliqués.
  const csv = ok(await team("GET", "/api/admin/finance/export"), "export");
  assert.equal(csv.headers.get("content-type"), "text/csv; charset=utf-8");
  assert.match(csv.headers.get("content-disposition") ?? "", /^attachment; filename="clipboost-registre-\d{4}-\d{2}-\d{2}\.csv"$/);
  const rows = (text: string) => text.replace(/^\ufeff/, "").trim().split("\r\n").map((l) => l.split(";"));
  const [header, ...lines] = rows(csv.data);
  assert.equal(header.join(";"), "Date;Heure;Mouvement;De;Vers;Montant (DA);Transaction;Utilisateur;Campagne;Par;Note");
  assert.deepEqual(lines.map((l) => l[2]).sort(), ["Commission", "Financement de campagne", "Gain d'un clip", "Recharge"]);
  assert.deepEqual(rows(ok(await team("GET", "/api/admin/finance/export?group=commissions"), "export filtré").data).slice(1).map((l) => [l[2], l[5]]), [["Commission", "300"]]);
  fails(await team("GET", "/api/admin/finance/export?group=bonus"), 400, "Type d'opération invalide");

  // Accès : l'équipe seulement.
  for (const path of ["/api/admin/finance", "/api/admin/finance/export"]) {
    fails(await client()("GET", path), 401);
    fails(await agency("GET", path), 403);
    fails(await clipper("GET", path), 403);
  }
  fails(await client()("POST", "/api/admin/finance/entries", { kind: "frais_prestataire", amount: 100, note: "Essai" }), 401);
  fails(await agency("POST", "/api/admin/finance/entries", { kind: "frais_prestataire", amount: 100, note: "Essai" }), 403);
});

test("écritures de l'équipe : motivées, auditées, sans solde modifié hors registre", async () => {
  const team = await admin(), agency = await signup("agence"), clipper = await signup("clipper");
  const entry = (body: object) => team("POST", "/api/admin/finance/entries", body);
  const report = async () => ok(await team("GET", "/api/admin/finance"), "tableau de bord").data as Report;

  // Frais d'un prestataire de paiement : marge brute réduite, aucun solde de client touché.
  const before = await report();
  assert.equal(ok(await entry({ kind: "frais_prestataire", amount: 350, note: "Relevé Chargily de novembre" }), "frais").status, 201);
  const fee = await report();
  assert.deepEqual(flow(fee, "providerFees"), { amount: 350, count: 1 });
  assert.equal(num(fee, "grossMargin"), num(before, "grossMargin") - 350);
  assert.equal(num(fee, "clientFunds"), num(before, "clientFunds"));
  assert.deepEqual(fee.anomalies, []);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  fails(await entry({ kind: "frais_prestataire", amount: 350, note: "Relevé futur", date: tomorrow }), 400, "La date ne peut pas être dans le futur");
  fails(await entry({ kind: "frais_prestataire", amount: 350, note: "ok" }), 400, "Indiquez le motif (3 caractères minimum)");
  fails(await entry({ kind: "frais_prestataire", amount: 0, note: "Relevé" }), 400);
  fails(await entry({ kind: "bonus", amount: 350, note: "Relevé" }), 400, "Type d'écriture invalide");

  // Correction du crédit d'une agence : jamais négatif, agence prévenue, mouvement au registre avec son auteur.
  fails(await entry({ kind: "correction", agencyId: "inconnue", direction: "credit", amount: 1_000, note: "Virement reçu" }), 404, "Agence introuvable");
  fails(await entry({ kind: "correction", agencyId: clipper.id, direction: "credit", amount: 1_000, note: "Virement reçu" }), 404, "Agence introuvable");
  fails(await entry({ kind: "correction", agencyId: agency.id, direction: "debit", amount: 1_000, note: "Trop perçu" }), 400, "Correction impossible : le crédit de l'agence (0 DA) deviendrait négatif");
  fails(await entry({ kind: "correction", agencyId: agency.id, direction: "sideways", amount: 1_000, note: "Virement reçu" }), 400, "Sens de la correction invalide");
  ok(await entry({ kind: "correction", agencyId: agency.id, direction: "credit", amount: 1_000, note: "Virement du 28/11 reçu sans recharge annoncée" }), "correction");
  const s = await state(agency);
  assert.equal(s.me.credit, 1_000);
  assert.ok(s.notifications.some((n: { text: string }) => n.text === `Votre crédit a été corrigé de +1 000 DA par l'équipe ${BRAND_NAME}. Motif : Virement du 28/11 reçu sans recharge annoncée.`));
  ok(await entry({ kind: "correction", agencyId: agency.id, direction: "debit", amount: 400, note: "Crédit remboursé par virement" }), "correction inverse");
  assert.equal((await state(agency)).me.credit, 600);

  const after = await report();
  assert.deepEqual(after.anomalies, [], "crédit enregistré = registre");
  assert.equal(num(after, "agencyCredit"), 600);
  assert.deepEqual(flow(after, "corrections"), { amount: 1_400, count: 2 });
  const corrections = (ok(await team("GET", "/api/admin/finance?group=corrections"), "filtre").data as Report).entries.rows;
  assert.deepEqual(corrections.map((e) => [e.amount, e.note, e.actor]), [
    [400, "Crédit remboursé par virement", "Équipe"],
    [1_000, "Virement du 28/11 reçu sans recharge annoncée", "Équipe"],
  ]);
});
