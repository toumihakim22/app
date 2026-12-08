// Journal d'audit de l'équipe (table audit_log, migration 0025 ; GET /api/admin/audit ; mission globale, phase 3 D) : chaque
// décision sensible est inscrite par la vraie route, dans la même transaction que l'opération, avec son auteur, sa date,
// l'élément visé, le motif et ses valeurs ; un refus de retrait ou de recharge et une suspension exigent un motif ; la page
// se lit par famille, auteur ou élément ; aucune ligne ne se modifie ni ne s'efface (déclencheur de PostgreSQL).
import assert from "node:assert/strict";
import { test } from "node:test";
import { and, count, eq } from "drizzle-orm";
import { getDb, schema } from "../../lib/server/db";
import { newId } from "../../lib/server/ids";
import { resetTwoFactor } from "../../lib/server/services/two-factor";
import { PASSWORD, admin, campaignBody, fails, fund, liveCampaign, ok, signup, state, submitClip, teamClip, txOf, verifiedClipper, type Actor } from "./actors";
import { client, withTestDb } from "./harness";

withTestDb("cb-routes-audit-");

type Entry = {
  id: string; at: string; action: string; reason: string | null; details: Record<string, unknown>;
  actor: { id: string; name: string | null; role: string | null } | null;
  target: { type: string; id: string; name: string | null; link: string | null };
};
type Page = { items: Entry[]; total: number; page: number; pageSize: number };
const journal = async (team: Actor, query = "") => ok(await team("GET", `/api/admin/audit${query ? `?${query}` : ""}`), `journal ${query}`).data as Page;
/** Opérations de la page, de la plus récente à la plus ancienne : [action, identifiant de l'élément visé, motif]. */
const lines = (p: Page) => p.items.map((x) => [x.action, x.target.id, x.reason]);
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const BARIDIMOB = "00799999000012345678";
const views = async (team: Actor, id: string, n: number, likes?: number) => ok(await team("POST", `/api/clips/${id}/views`, { views: n, likes }), `relevé de ${n} vues`);
const review = (team: Actor, id: string, body: object) => team("POST", `/api/transactions/${id}/review`, body);

test("argent : refus d'un retrait ou d'une recharge motivé, chaque décision au journal avec son auteur, la référence et les montants", async () => {
  const team = await admin(), agency = await signup("agence");
  const live = await liveCampaign(agency, team); // recharge confirmée par l'équipe, campagne approuvée
  // Clipper payé 8 000 DA (40 000 vues à 200 DA les 1 000), gains libérés (rétention simulée en base).
  const clipper = await verifiedClipper(["TikTok"]);
  const [clip] = await submitClip(clipper, live, ["TikTok"]);
  await views(team, clip, 40_000, 2_000);
  ok(await team("POST", `/api/clips/${clip}/review`, { approve: true }), "clip validé");
  await (await getDb()).update(schema.transactions).set({ availableAt: new Date(Date.now() - 1_000) }).where(and(eq(schema.transactions.userId, clipper.id), eq(schema.transactions.type, "gain")));

  // Recharge annoncée puis refusée : motif de 3 à 300 caractères ; sans motif valable, rien ne change ni ne s'inscrit.
  const ref = ok(await agency("POST", "/api/credit", { amount: 30_000, method: "virement bancaire" }), "recharge annoncée").data.ref as string;
  const topUp = await txOf(team, agency.id, "recharge", ref);
  fails(await review(team, topUp.id, { approve: false }), 400, "Indiquez le motif du refus (3 caractères minimum)");
  fails(await review(team, topUp.id, { approve: false, reason: "  ok  " }), 400, "Indiquez le motif du refus (3 caractères minimum)");
  fails(await review(team, topUp.id, { approve: false, reason: "x".repeat(301) }), 400, "Motif trop long (300 caractères maximum)");
  assert.equal((await txOf(team, agency.id, "recharge", ref)).status, "En cours");
  assert.equal((await journal(team, `group=argent&actor=${team.id}`)).total, 1, "seule la recharge du financement");
  ok(await review(team, topUp.id, { approve: false, reason: "  Virement non reçu  " }), "recharge refusée");
  assert.ok((await state(agency)).notifications.some((n: { text: string }) => n.text === "Votre recharge de 30 000 DA a été refusée : Virement non reçu."));

  // Retraits : l'un payé (après un montant mal confirmé, refusé sans rien inscrire), l'autre rejeté avec un motif.
  ok(await clipper("PATCH", "/api/me", { payoutMethod: "BaridiMob", payoutAccount: BARIDIMOB }), "moyen de retrait");
  ok(await clipper("POST", "/api/withdrawals", { amount: 3_000, instant: true }), "retrait instantané");
  ok(await clipper("POST", "/api/withdrawals", { amount: 2_000 }), "retrait");
  const instant = (await state(clipper)).transactions.find((t: { type: string; fee: number }) => t.type === "retrait" && t.fee > 0);
  const other = (await state(clipper)).transactions.find((t: { type: string; fee: number }) => t.type === "retrait" && t.fee === 0);
  fails(await review(team, instant.id, { approve: true, expectedAmount: 2_900 }), 409);
  ok(await review(team, instant.id, { approve: true, expectedAmount: 3_000 }), "retrait payé");
  fails(await review(team, other.id, { approve: false, reason: "" }), 400, "Indiquez le motif du refus (3 caractères minimum)");
  ok(await review(team, other.id, { approve: false, reason: "Compte de retrait invalide" }), "retrait rejeté");

  const money = await journal(team, `group=argent&actor=${team.id}`);
  assert.deepEqual(lines(money), [
    ["retrait.refuse", other.id, "Compte de retrait invalide"],
    ["retrait.verse", instant.id, null],
    ["recharge.refusee", topUp.id, "Virement non reçu"],
    ["recharge.confirmee", money.items[3].target.id, null],
  ]);
  const [refused, paid, declined, confirmed] = money.items;
  assert.deepEqual(paid.actor, { id: team.id, name: "Équipe", role: "admin" });
  assert.deepEqual(paid.target, { type: "transaction", id: instant.id, name: instant.ref, link: `#/admin/retraits/${instant.id}` });
  assert.deepEqual(paid.details, { ref: instant.ref, userId: clipper.id, amount: 3_000, method: "BaridiMob", fee: 100, paid: 2_900 });
  assert.deepEqual(refused.details, { ref: other.ref, userId: clipper.id, amount: 2_000, method: "BaridiMob", fee: 0 });
  assert.deepEqual([declined.details.ref, declined.details.userId, declined.details.amount], [ref, agency.id, 30_000]);
  assert.deepEqual([confirmed.details.userId, confirmed.details.amount], [agency.id, 115_000]);
  // Dates ISO, de la plus récente à la plus ancienne.
  const at = money.items.map((x) => Date.parse(x.at));
  assert.ok(at.every((t, i) => Number.isFinite(t) && (i === 0 || t <= at[i - 1])));
});

test("clips et recours : vues saisies à la main, validation avec le gain, refus et décision sur un recours motivés, propriété confirmée", async () => {
  const team = await admin(), agency = await signup("agence");
  const live = await liveCampaign(agency, team);
  const clipper = await verifiedClipper(["TikTok"]);
  const [a] = await submitClip(clipper, live, ["TikTok"]);
  const [b] = await submitClip(clipper, live, ["TikTok"]);
  const [c] = await submitClip(clipper, live, ["TikTok"]);
  await views(team, a, 10_000, 500);
  ok(await team("POST", `/api/clips/${a}/review`, { approve: true }), "clip validé");
  await views(team, a, 15_000, 700); // 5 000 vues de plus : 1 000 DA
  ok(await team("POST", `/api/clips/${b}/review`, { approve: false, reason: "Vidéo hors sujet" }), "clip refusé");
  const appeal = ok(await clipper("POST", `/api/clips/${b}/appeal`, { message: "Ma vidéo respecte toutes les règles de la campagne.", proof: PNG }), "recours").data.id as string;
  await views(team, b, 10_000, 500);
  ok(await team("POST", `/api/appeals/${appeal}/review`, { approve: true, reason: "Vidéo conforme" }), "recours accepté");
  ok(await team("POST", `/api/clips/${c}/review`, { approve: false, reason: "Lien privé" }), "clip refusé");
  const second = ok(await clipper("POST", `/api/clips/${c}/appeal`, { message: "Le lien est public depuis ce matin, merci.", proof: PNG }), "recours").data.id as string;
  ok(await team("POST", `/api/appeals/${second}/review`, { approve: false, reason: "Lien toujours privé" }), "recours refusé");
  // Propriété à confirmer à la main (clip validé avant ce contrôle, simulé en base).
  await (await getDb()).update(schema.publications).set({ ownership: "manual" }).where(eq(schema.publications.id, a));
  ok(await team("POST", `/api/clips/${a}/ownership`, { confirm: true }), "propriété confirmée");

  const clips = await journal(team, `group=clips&actor=${team.id}`);
  assert.deepEqual(lines(clips), [
    ["clip.propriete", a, null],
    ["recours.refuse", second, "Lien toujours privé"],
    ["clip.refuse", c, "Lien privé"],
    ["recours.accepte", appeal, "Vidéo conforme"],
    ["clip.vues", b, null],
    ["clip.refuse", b, "Vidéo hors sujet"],
    ["clip.vues", a, null],
    ["clip.valide", a, null],
    ["clip.vues", a, null],
  ]);
  const titleA = (await teamClip(team, a)).title as string, titleB = (await teamClip(team, b)).title as string;
  const [owned, , , accepted, , , extra, validated, first] = clips.items;
  assert.deepEqual(first.details, { title: titleA, before: 0, after: 10_000, likesBefore: null, likesAfter: 500, amount: 0 }); // likes encore inconnus
  assert.deepEqual(validated.details, { title: titleA, amount: 2_000 });
  assert.deepEqual(validated.target, { type: "clip", id: a, name: titleA, link: `#/admin/moderation/${a}` });
  assert.deepEqual(extra.details, { title: titleA, before: 10_000, after: 15_000, likesBefore: 500, likesAfter: 700, amount: 1_000 });
  assert.deepEqual(accepted.target, { type: "recours", id: appeal, name: titleB, link: `#/admin/moderation/${appeal}` });
  assert.deepEqual(accepted.details, { clipId: b, title: titleB, amount: 2_000 });
  assert.deepEqual(owned.details, { title: titleA, status: "Validée" });
  // Tout ce qui concerne un clip : filtre sur l'élément visé.
  assert.deepEqual(lines(await journal(team, `target=${a}`)).map(([action]) => action), ["clip.propriete", "clip.vues", "clip.valide", "clip.vues"]);
});

test("campagnes : budget changé par l'agence, approbation avec le montant débité, pause, reprise, fin avec le montant rendu, refus motivé, campagne de l'équipe", async () => {
  const team = await admin(), agency = await signup("agence");
  const title = "Lancement printemps";
  const id = ok(await agency("POST", "/api/campaigns", campaignBody({ title, budget: 100_000 })), "campagne soumise").data.id as string;
  ok(await agency("POST", `/api/campaigns/${id}/budget`, { amount: 20_000 }), "budget ajouté avant l'approbation");
  ok(await agency("PUT", `/api/campaigns/${id}`, campaignBody({ title, budget: 110_000 })), "campagne modifiée");
  await fund(agency, team, 126_500 + 11_500);
  ok(await team("PATCH", `/api/campaigns/${id}`, { status: "Active", expectedCost: 126_500 }), "campagne approuvée");
  ok(await agency("POST", `/api/campaigns/${id}/budget`, { amount: 10_000 }), "budget ajouté à la campagne en ligne");
  ok(await team("PATCH", `/api/campaigns/${id}`, { status: "En pause" }), "pause");
  ok(await team("PATCH", `/api/campaigns/${id}`, { status: "Active" }), "reprise");
  // La pause et la reprise décidées par l'agence elle-même ne sont pas des décisions de l'équipe.
  ok(await agency("PATCH", `/api/campaigns/${id}`, { status: "En pause" }), "pause par l'agence");
  ok(await agency("PATCH", `/api/campaigns/${id}`, { status: "Active" }), "reprise par l'agence");
  const before = (await state(agency)).me.credit as number;
  ok(await team("PATCH", `/api/campaigns/${id}`, { status: "Terminée" }), "campagne terminée");
  const refunded = (await state(agency)).me.credit - before;
  assert.ok(refunded > 0);
  const other = ok(await agency("POST", "/api/campaigns", campaignBody()), "campagne soumise").data.id as string;
  fails(await team("PATCH", `/api/campaigns/${other}`, { status: "Refusée" }), 400, "Indiquez le motif du refus");
  ok(await team("PATCH", `/api/campaigns/${other}`, { status: "Refusée", reason: "Visuels illisibles" }), "campagne refusée");
  const own = ok(await team("POST", "/api/campaigns", { ...campaignBody({ title: "Défi de l'équipe", budget: 60_000 }), brand: "ClipBoost" }), "campagne de l'équipe").data.id as string;

  const decisions = await journal(team, `group=campagnes&actor=${team.id}`);
  assert.deepEqual(lines(decisions), [
    ["campagne.publiee", own, null],
    ["campagne.refusee", other, "Visuels illisibles"],
    ["campagne.terminee", id, null],
    ["campagne.reprise", id, null],
    ["campagne.pause", id, null],
    ["campagne.approuvee", id, null],
  ]);
  const [published, , ended, resumed, , approved] = decisions.items;
  assert.deepEqual(approved.details, { title, from: "En attente", to: "Active", budget: 110_000, commissionRate: 15, debited: 126_500 });
  assert.deepEqual(approved.target, { type: "campagne", id, name: title, link: `#/admin/campagnes/${id}` });
  assert.deepEqual(resumed.details, { title, from: "En pause", to: "Active" });
  assert.deepEqual(ended.details, { title, from: "Active", to: "Terminée", refunded });
  assert.deepEqual(published.details, { title: "Défi de l'équipe", brand: "ClipBoost", budget: 60_000, rate: 200 });
  // Budget changé par l'agence : au journal sous son nom (avant le financement, rien n'est prélevé ; après, le montant débité).
  const budget = await journal(team, `actor=${agency.id}`);
  assert.deepEqual(budget.items.map((x) => [x.action, x.details.before, x.details.after, x.details.funded, x.details.debited]), [
    ["campagne.budget", 110_000, 120_000, true, 11_500],
    ["campagne.budget", 120_000, 110_000, false, undefined],
    ["campagne.budget", 100_000, 120_000, false, undefined],
  ]);
  assert.deepEqual(budget.items[0].actor, { id: agency.id, name: agency.displayName, role: "agence" });
});

test("comptes, badges, registre, réglages, exports : motif de suspension obligatoire, valeurs avant et après, filtres ; double authentification remise à zéro par script", async () => {
  const team = await admin(), clipper = await signup("clipper"), agency = await signup("agence"), colleague = await admin();
  const status = (c: Actor, id: string, body: object) => c("PATCH", `/api/admin/users/${id}`, body);
  fails(await status(team, clipper.id, { status: "Suspendu" }), 400, "Indiquez le motif de la suspension (3 caractères minimum)");
  fails(await status(team, clipper.id, { status: "Suspendu", reason: " ab " }), 400, "Indiquez le motif de la suspension (3 caractères minimum)");
  fails(await status(team, colleague.id, { status: "Suspendu", reason: "Essai" }), 400, "Un administrateur ne peut pas être suspendu");
  ok(await status(team, clipper.id, { status: "Suspendu", reason: "Vues achetées sur deux clips" }), "compte suspendu");
  ok(await status(team, clipper.id, { status: "Actif" }), "compte réactivé");
  // Le titulaire est prévenu sans le motif, gardé pour l'équipe (sa session a été fermée par la suspension).
  ok(await clipper("POST", "/api/auth/login", { email: clipper.email, password: PASSWORD }), "reconnexion");
  assert.ok((await state(clipper)).notifications.some((n: { text: string }) => n.text === "Votre compte a été suspendu."));

  ok(await agency("POST", "/api/verification", { message: "Marque déposée." }), "badge demandé");
  const badge = (body: object) => team("POST", `/api/admin/users/${agency.id}/verification`, body);
  fails(await badge({ decision: "reject" }), 400, "Indiquez le motif du refus");
  ok(await badge({ decision: "reject", reason: "Documents illisibles" }), "badge refusé");
  ok(await badge({ decision: "approve" }), "badge accordé");
  ok(await badge({ decision: "revoke", reason: "Marque contestée" }), "badge retiré");

  const day = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
  ok(await team("POST", "/api/admin/finance/entries", { kind: "correction", agencyId: agency.id, direction: "credit", amount: 5_000, note: "Virement reçu sans recharge" }), "correction");
  ok(await team("POST", "/api/admin/finance/entries", { kind: "frais_prestataire", amount: 300, note: "Relevé Chargily", date: day }), "frais");

  // Réglages : seuls les champs changés sont notés, avec leur valeur avant et après ; un enregistrement sans changement n'est pas noté.
  ok(await team("PATCH", "/api/admin/settings", { announcement: "Maintenance prévue lundi", signupsOpen: true }), "réglages");
  ok(await team("PATCH", "/api/admin/settings", { announcement: "Maintenance prévue lundi" }), "réglages inchangés");
  ok(await team("PATCH", "/api/admin/settings", { announcement: "" }), "annonce retirée");

  // Exports CSV : chaque fichier téléchargé est noté avec ses filtres.
  assert.equal((await team("GET", "/api/admin/transactions/export?type=retrait&status=Validé")).status, 200);
  assert.equal((await team("GET", `/api/admin/finance/export?from=${day}`)).status, 200);
  fails(await team("GET", "/api/admin/transactions/export?type=bonus"), 400);

  const all = await journal(team, `actor=${team.id}`);
  assert.deepEqual(lines(all), [
    ["export.registre", "registre", null],
    ["export.transactions", "transactions", null],
    ["reglages.modifies", "site", null],
    ["reglages.modifies", "site", null],
    ["registre.frais", "frais_prestataire", "Relevé Chargily"],
    ["registre.correction", agency.id, "Virement reçu sans recharge"],
    ["badge.retire", agency.id, "Marque contestée"],
    ["badge.accorde", agency.id, null],
    ["badge.refuse", agency.id, "Documents illisibles"],
    ["compte.reactive", clipper.id, null],
    ["compte.suspendu", clipper.id, "Vues achetées sur deux clips"],
  ]);
  assert.equal(all.total, 11, "ni l'export refusé, ni les réglages inchangés, ni la suspension refusée");
  const [ledgerExport, txExport, cleared, announced, fee, correction, , granted, , , suspended] = all.items;
  assert.deepEqual(suspended.details, { role: "clipper", before: "Actif" });
  assert.deepEqual(suspended.target, { type: "compte", id: clipper.id, name: clipper.displayName, link: `#/admin/utilisateur/${clipper.id}` });
  assert.deepEqual(granted.details, { before: "rejected" });
  assert.deepEqual(correction.details, { amount: 5_000, before: 0, after: 5_000 });
  assert.deepEqual(fee.details, { amount: 300, date: day });
  assert.deepEqual(fee.target, { type: "registre", id: "frais_prestataire", name: null, link: "#/admin/finances" });
  assert.deepEqual(announced.details, { changes: { announcement: { before: "", after: "Maintenance prévue lundi" } } });
  assert.deepEqual(cleared.details, { changes: { announcement: { before: "Maintenance prévue lundi", after: "" } } });
  assert.deepEqual(announced.target, { type: "reglages", id: "site", name: null, link: "#/admin/parametres" });
  assert.deepEqual(txExport.details, { filters: { type: "retrait", status: "Validé" } });
  assert.deepEqual(txExport.target, { type: "export", id: "transactions", name: null, link: null });
  assert.equal((ledgerExport.details.filters as { from?: string }).from, day);
  // Décisions sur un compte : filtre sur l'élément visé.
  assert.deepEqual(lines(await journal(team, `target=${agency.id}`)).map(([action]) => action), ["registre.correction", "badge.retire", "badge.accorde", "badge.refuse"]);

  // Double authentification remise à zéro par le script du serveur : aucun compte connecté, l'auteur est null.
  assert.equal(await resetTwoFactor(colleague.email), true);
  const reset = await journal(team, `target=${colleague.id}`);
  assert.deepEqual(reset.items.map((x) => [x.action, x.actor, x.details]), [["2fa.reinitialisee", null, { by: "script" }]]);
});

test("lecture du journal : équipe seulement, 50 opérations par page de la plus récente à la plus ancienne, filtres validés, éléments et auteurs supprimés ; aucune ligne ne se modifie ni ne s'efface", async () => {
  const team = await admin(), agency = await signup("agence"), db = await getDb(), A = schema.auditLog;
  fails(await client()("GET", "/api/admin/audit"), 401);
  fails(await agency("GET", "/api/admin/audit"), 403);
  fails(await team("GET", "/api/admin/audit?group=inconnu"), 400, "Famille d'opérations invalide");
  fails(await team("GET", "/api/admin/audit?page=-1"), 400, "Page invalide");
  fails(await team("GET", `/api/admin/audit?actor=${"x".repeat(65)}`), 400, "Compte introuvable");

  // 51 exports d'un auteur parti depuis (compte supprimé : son identifiant reste, son nom ne s'affiche plus), une seconde
  // d'écart entre chacun, et une décision sur un clip supprimé (son titre noté au moment de l'opération reste).
  const gone = newId(), start = Date.now() - 3_600_000;
  await db.insert(A).values(Array.from({ length: 51 }, (_, i) => ({ id: newId(), at: new Date(start + i * 1_000), actorId: gone, action: "export.registre" as const, targetType: "export" as const, targetId: "registre", details: { filters: { n: i } } })));
  await db.insert(A).values({ id: newId(), actorId: team.id, action: "clip.refuse", targetType: "clip", targetId: "clip-efface", reason: "Doublon", details: { title: "Ancien clip" } });
  let page = await journal(team, `actor=${gone}`);
  assert.deepEqual([page.total, page.page, page.pageSize, page.items.length], [51, 0, 50, 50]);
  assert.deepEqual([page.items[0].details, page.items[49].details], [{ filters: { n: 50 } }, { filters: { n: 1 } }]);
  assert.deepEqual(page.items[0].actor, { id: gone, name: null, role: null });
  page = await journal(team, `actor=${gone}&page=1`);
  assert.deepEqual([page.page, page.items.map((x) => x.details)], [1, [{ filters: { n: 0 } }]]);
  assert.equal((await journal(team, `actor=${gone}&page=9`)).page, 1, "au-delà : la dernière page");
  assert.equal((await journal(team, `actor=${gone}&group=argent`)).total, 0);
  assert.equal((await journal(team, `actor=${gone}&group=site`)).total, 51);
  const deleted = (await journal(team, "target=clip-efface")).items;
  assert.deepEqual(deleted.map((x) => [x.target, x.details, x.reason]), [[{ type: "clip", id: "clip-efface", name: null, link: null }, { title: "Ancien clip" }, "Doublon"]]);
  assert.equal((await journal(team, "actor=inconnu")).total, 0);

  // Immuable : le déclencheur refuse toute modification et tout effacement, même hors des routes.
  const [row] = await db.select().from(A).where(eq(A.targetId, "clip-efface"));
  const refused = async (query: PromiseLike<unknown>) => {
    const error = await Promise.resolve(query).then(() => null, (e: unknown) => e as Error & { cause?: Error });
    assert.ok(error, "la requête aurait dû être refusée");
    assert.match(`${error.message} ${error.cause?.message ?? ""}`, /Journal d'audit : une ligne ne se modifie pas et ne s'efface pas/);
  };
  await refused(db.update(A).set({ reason: "Effacé" }).where(eq(A.id, row.id)));
  await refused(db.delete(A).where(eq(A.id, row.id)));
  await refused(db.delete(A).where(eq(A.actorId, gone)));
  const [after] = await db.select().from(A).where(eq(A.id, row.id));
  assert.deepEqual(after, row);
  assert.equal((await db.select({ n: count() }).from(A).where(eq(A.actorId, gone)))[0].n, 51);
});
