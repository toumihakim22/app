// Vérification des clippers par l'équipe (mission « connexion Google / Discord et vérification des clippers », lot 3) :
// chaque clipper est « en attente d'examen » dès son inscription et travaille tout de suite ; l'équipe (domaine
// Utilisateurs) le passe « en cours d'examen », le vérifie (badge « Vérifié »), le refuse avec un motif ou lui demande des
// informations, auxquelles il répond (texte et justificatifs privés). Chaque décision est notifiée au clipper, gardée dans
// l'historique et au journal d'audit. Aucun statut ne bloque l'activité ni l'argent du clipper. Inscription par Google et
// Discord : oauth.test.ts (même statut de départ, parcours complet jusqu'au premier gain).
import assert from "node:assert/strict";
import { test } from "node:test";
import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "../../lib/server/db";
import { CLIPPER_ANSWER_CLOSED, CLIPPER_INFO_REQUIRED, CLIPPER_ONLY, CLIPPER_REASON_REQUIRED, CLIPPER_SAME_STATUS } from "../../lib/server/clipper-review";
import { TEAM_FORBIDDEN } from "../../lib/server/team";
import { admin, fails, liveCampaign, ok, signup, state, submitClip, verifiedClipper, type Actor } from "./actors";
import { client, withTestDb, type Client } from "./harness";

withTestDb("cb-routes-clipper-review-");

type Note = { icon: string; text: string; link: string | null };
type Step = { kind: string; status: string; message: string | null; files: string[]; at: string; authorName?: string | null };
type Review = { status: string; note: string | null; history: Step[] };

// PNG 4×4 rouge et PNG 1×1 : deux justificatifs valables.
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAEAQMAAACTPww9AAAAA1BMVEX/AAAZ4gk3AAAAC0lEQVQI12NgQAcAABQAAWo9jqcAAAAASUVORK5CYII=";
const PNG2 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const ANSWER = "Voici la capture de mon tableau de bord TikTok, avec mes statistiques du mois.";

const decide = (team: Client, id: string, status: string, message?: string) => team("POST", `/api/admin/clippers/${id}/verification`, { status, message });
const reviewOf = async (team: Client, id: string) => ok(await team("GET", `/api/admin/clippers/${id}/verification`), "fiche d'examen").data as Review;
/** Compte tel que l'équipe le reçoit (liste des utilisateurs, demandé par son identifiant). */
const viewOf = async (team: Client, id: string) => ok(await team("GET", `/api/admin/users?ids=${id}`), "compte").data.items[0];
/** Clippers d'un statut d'examen (page « Vérification des clippers »), parmi ceux du test. */
const listed = async (team: Client, status: string, among: Actor[]) => {
  const items = ok(await team("GET", `/api/admin/users?verification=${status}`), `liste « ${status} »`).data.items as { id: string }[];
  return among.filter((a) => items.some((u) => u.id === a.id)).map((a) => a.displayName);
};
const audits = async (id: string) => {
  const A = schema.auditLog;
  return (await (await getDb()).select().from(A).where(and(eq(A.targetId, id), inArray(A.action, ["clipper.examen", "clipper.verifie", "clipper.refuse", "clipper.infos"]))).orderBy(asc(A.at), asc(A.id)))
    .map((a) => ({ action: a.action, actor: a.actorId, type: a.targetType, reason: a.reason, details: a.details }));
};
const notesOf = async (c: Client) => (await state(c)).notifications as Note[];
const userRow = async (id: string) => (await (await getDb()).select().from(schema.users).where(eq(schema.users.id, id)))[0];

test("inscription par email : le clipper est « en attente d'examen » et travaille tout de suite ; une agence n'est pas concernée", async () => {
  const team = await admin(), agency = await signup("agence");
  const live = await liveCampaign(agency, team);
  const clipper = await verifiedClipper(["TikTok"]);
  let { me } = await state(clipper);
  assert.deepEqual({ verification: me.verification, note: me.verificationNote, verified: me.verified, history: me.verificationHistory }, { verification: "pending", note: null, verified: false, history: [] });
  assert.equal((await userRow(clipper.id)).verification, "pending", "statut enregistré dès la création du compte");
  assert.equal((await state(agency)).me.verification, "none", "badge des agences : aucune demande");
  assert.equal((await state(agency)).me.verificationHistory, undefined);

  // Avant tout examen : campagne rejointe, clip envoyé, vues relevées, clip validé, gain calculé.
  const [clip] = await submitClip(clipper, live, ["TikTok"]);
  ok(await team("POST", `/api/clips/${clip}/views`, { views: 10_000, likes: 300 }), "vues relevées");
  ok(await team("POST", `/api/clips/${clip}/review`, { approve: true }), "clip validé");
  ({ me } = await state(clipper));
  assert.ok(me.earned > 0, "gain calculé");
  assert.equal(me.earned, me.pending, "gain en rétention, comme pour tout clipper");
  assert.equal(me.verification, "pending", "la validation d'un clip ne touche pas à l'examen");
});

test("équipe : statuts, motif obligatoire, historique, notifications, badge « Vérifié » et journal d'audit ; aucun statut ne bloque le clipper", async () => {
  const team = await admin(), agency = await signup("agence");
  const live = await liveCampaign(agency, team, { budget: 200_000 });
  const [refused, asked, approved] = [await verifiedClipper(["TikTok"]), await verifiedClipper(["TikTok"]), await verifiedClipper(["TikTok"])];
  const all = [refused, asked, approved];
  assert.deepEqual(await listed(team, "pending", all), all.map((c) => c.displayName));
  const counts = (await state(team)).userCounts.clipperReviews;
  assert.deepEqual(Object.keys(counts).sort(), ["info", "pending", "rejected", "reviewing", "verified"]);
  assert.ok(counts.pending >= 3);

  // En cours d'examen : aucune notification au clipper.
  ok(await decide(team, refused.id, "reviewing"), "examen commencé");
  fails(await decide(team, refused.id, "reviewing"), 400, CLIPPER_SAME_STATUS);
  assert.deepEqual(await listed(team, "reviewing", all), [refused.displayName]);
  assert.deepEqual(await listed(team, "pending", all), [asked.displayName, approved.displayName]);
  assert.ok(!(await notesOf(refused)).some((n) => n.link === "#/clipper/profil/verification"), "pas de notification pour l'examen commencé");

  // Refus : motif obligatoire, notifié, gardé ; le clipper continue de travailler.
  fails(await decide(team, refused.id, "rejected"), 400, CLIPPER_REASON_REQUIRED);
  fails(await decide(team, refused.id, "rejected", "  ab "), 400, CLIPPER_REASON_REQUIRED);
  fails(await decide(team, refused.id, "rejected", "x".repeat(501)), 400, "Message trop long (500 caractères maximum)");
  ok(await decide(team, refused.id, "rejected", "Photo de profil et nom ne correspondent pas au compte TikTok"), "refus");
  fails(await decide(team, refused.id, "rejected", "Encore"), 400, CLIPPER_SAME_STATUS);
  let me = (await state(refused)).me;
  assert.deepEqual([me.verification, me.verificationNote, me.verified], ["rejected", "Photo de profil et nom ne correspondent pas au compte TikTok", false]);
  assert.deepEqual((await notesOf(refused)).filter((n) => n.link === "#/clipper/profil/verification").map((n) => [n.icon, n.text]),
    [["⚠️", "La vérification de votre profil a été refusée : Photo de profil et nom ne correspondent pas au compte TikTok."]]);
  const [clip] = await submitClip(refused, live, ["TikTok"]);
  ok(await team("POST", `/api/clips/${clip}/views`, { views: 8_000, likes: 100 }), "vues relevées");
  ok(await team("POST", `/api/clips/${clip}/review`, { approve: true }), "clip d'un profil refusé validé");
  assert.ok((await state(refused)).me.earned > 0, "gain d'un profil refusé");

  // Informations demandées : ce qui est demandé est obligatoire ; une nouvelle demande reste possible.
  fails(await decide(team, asked.id, "info", ""), 400, CLIPPER_INFO_REQUIRED);
  ok(await decide(team, asked.id, "info", "Envoyez une capture de vos statistiques TikTok"), "informations demandées");
  ok(await decide(team, asked.id, "info", "Ajoutez aussi votre ville"), "nouvelle demande");
  me = (await state(asked)).me;
  assert.deepEqual([me.verification, me.verificationNote], ["info", "Ajoutez aussi votre ville"]);
  assert.deepEqual((await notesOf(asked)).filter((n) => n.link === "#/clipper/profil/verification").map((n) => n.text).sort(), [
    "L'équipe demande des informations pour vérifier votre profil : Ajoutez aussi votre ville.",
    "L'équipe demande des informations pour vérifier votre profil : Envoyez une capture de vos statistiques TikTok.",
  ]);

  // Vérifié (directement depuis « en attente ») : badge public, motif effacé.
  ok(await decide(team, approved.id, "verified"), "profil vérifié");
  me = (await state(approved)).me;
  assert.deepEqual([me.verification, me.verificationNote, me.verified], ["verified", null, true]);
  assert.deepEqual((await notesOf(approved)).filter((n) => n.link === "#/clipper/profil/verification").map((n) => [n.icon, n.text]),
    [["✅", "Votre profil est vérifié : le badge « Vérifié » s'affiche à côté de votre nom."]]);
  assert.equal((await viewOf(team, approved.id)).verified, true, "badge vu par l'équipe");
  assert.equal((await state(approved)).users.find((u: { id: string }) => u.id === approved.id).verified, true, "profil public");
  assert.deepEqual(await listed(team, "verified", all), [approved.displayName]);
  assert.deepEqual(await listed(team, "rejected", all), [refused.displayName]);
  assert.deepEqual(await listed(team, "info", all), [asked.displayName]);
  assert.deepEqual(await listed(team, "pending", all), []);

  // Historique : décisions dans l'ordre, avec leurs auteurs pour l'équipe ; sans les noms de l'équipe pour le clipper.
  const review = await reviewOf(team, refused.id);
  assert.deepEqual([review.status, review.note], ["rejected", "Photo de profil et nom ne correspondent pas au compte TikTok"]);
  assert.deepEqual(review.history.map((h) => [h.kind, h.status, h.message, h.authorName]), [
    ["decision", "reviewing", null, team.displayName],
    ["decision", "rejected", "Photo de profil et nom ne correspondent pas au compte TikTok", team.displayName],
  ]);
  const own = (await state(refused)).me.verificationHistory as Step[];
  assert.deepEqual(own.map((h) => [h.kind, h.status, h.message]), review.history.map((h) => [h.kind, h.status, h.message]));
  assert.ok(own.every((h) => !("authorName" in h)), "le clipper ne voit pas qui a décidé");

  // Journal d'audit : chaque décision, avec son auteur, le statut avant et après, et le motif.
  assert.deepEqual(await audits(refused.id), [
    { action: "clipper.examen", actor: team.id, type: "compte", reason: null, details: { before: "pending", after: "reviewing" } },
    { action: "clipper.refuse", actor: team.id, type: "compte", reason: "Photo de profil et nom ne correspondent pas au compte TikTok", details: { before: "reviewing", after: "rejected" } },
  ]);
  assert.deepEqual((await audits(asked.id)).map((a) => [a.action, a.details]), [["clipper.infos", { before: "pending", after: "info" }], ["clipper.infos", { before: "info", after: "info" }]]);
  const journal = ok(await team("GET", `/api/admin/audit?target=${approved.id}`), "journal").data.items[0];
  assert.deepEqual([journal.action, journal.target.link], ["clipper.verifie", `#/admin/verification/${approved.id}`]);
  // Journal d'activité de l'équipe.
  const activity = ((await state(team)).activity as { text: string }[]).map((a) => a.text);
  assert.ok(activity.includes(`Profil de ${approved.displayName} vérifié par ${team.displayName}.`));
  assert.ok(activity.includes(`Vérification du profil de ${refused.displayName} refusée par ${team.displayName}.`));

  // Refusé puis vérifié après un nouvel examen : possible, le badge apparaît.
  ok(await decide(team, refused.id, "verified"), "vérifié après un refus");
  assert.deepEqual([(await state(refused)).me.verification, (await state(refused)).me.verificationNote], ["verified", null]);

  // Hors des profils de clippers : agence (badge à part), compte inconnu, décision inconnue.
  fails(await decide(team, agency.id, "verified"), 400, CLIPPER_ONLY);
  fails(await team("GET", `/api/admin/clippers/${agency.id}/verification`), 400, CLIPPER_ONLY);
  fails(await decide(team, "inconnu", "verified"), 404, "Utilisateur introuvable");
  fails(await decide(team, asked.id, "approve"), 400, "Décision invalide");
  fails(await decide(team, asked.id, "pending"), 400, "Décision invalide");
  fails(await team("GET", "/api/admin/users?verification=valide"), 400, "Statut de vérification invalide");
});

test("droits : seule l'équipe du domaine Utilisateurs examine ; le clipper ne change pas son propre statut", async () => {
  const full = await admin(), accounts = await admin({ rights: ["comptes"] }), moderators = await admin({ rights: ["clips"] });
  const clipper = await signup("clipper"), agency = await signup("agence");
  ok(await decide(accounts, clipper.id, "reviewing"), "membre Utilisateurs");
  assert.equal((await reviewOf(accounts, clipper.id)).history[0].authorName, accounts.displayName);
  fails(await decide(moderators, clipper.id, "verified"), 403, TEAM_FORBIDDEN);
  fails(await moderators("GET", `/api/admin/clippers/${clipper.id}/verification`), 403, TEAM_FORBIDDEN);
  fails(await moderators("GET", "/api/admin/users?verification=pending"), 403, TEAM_FORBIDDEN);
  for (const [who, c] of [["clipper", clipper], ["agence", agency]] as [string, Client][]) {
    fails(await decide(c, clipper.id, "verified"), 403, "Accès refusé");
    fails(await c("GET", `/api/admin/clippers/${clipper.id}/verification`), 403, "Accès refusé");
    assert.equal((await userRow(clipper.id)).verification, "reviewing", who);
  }
  fails(await client({ ip: "203.0.113.61" })("POST", `/api/admin/clippers/${clipper.id}/verification`, { status: "verified" }), 401, "Veuillez vous connecter");
  // Profil modifié avec un statut : champ ignoré.
  ok(await clipper("PATCH", "/api/me", { bio: "Monteur", verification: "verified", verificationNote: null }), "profil");
  assert.equal((await userRow(clipper.id)).verification, "reviewing");
  // Une agence ne répond pas à la place d'un clipper.
  fails(await agency("POST", "/api/me/verification", { message: ANSWER }), 403, "Accès refusé");
  ok(await decide(full, clipper.id, "verified"), "accès complet");
});

test("réponse à une demande d'informations : texte et justificatifs privés, profil de nouveau « en attente d'examen », équipe prévenue", async () => {
  const team = await admin(), accounts = await admin({ rights: ["comptes"] }), moderators = await admin({ rights: ["clips"] });
  const clipper = await signup("clipper"), stranger = await signup("clipper"), agency = await signup("agence");
  const answer = (c: Client, body: object) => c("POST", "/api/me/verification", body);
  fails(await answer(clipper, { message: ANSWER }), 400, CLIPPER_ANSWER_CLOSED);
  ok(await decide(team, clipper.id, "info", "Envoyez une capture de vos statistiques TikTok"), "informations demandées");

  fails(await answer(clipper, {}), 400, "Message manquant");
  fails(await answer(clipper, { message: "  Ma vidéo  " }), 400, "Répondez en 10 caractères au moins");
  fails(await answer(clipper, { message: "x".repeat(1001) }), 400, "Message trop long (1 000 caractères maximum)");
  fails(await answer(clipper, { message: ANSWER, files: [PNG, PNG, PNG, PNG] }), 400, "3 justificatifs au maximum");
  fails(await answer(clipper, { message: ANSWER, files: ["/api/media/abcdefabcdefabcd"] }), 400, "Image invalide (JPEG, PNG ou WebP)");
  fails(await answer(clipper, { message: ANSWER, files: ["data:image/png;base64,AAAAAAAAAAAAAAAA"] }), 400, "Image invalide (JPEG, PNG ou WebP)");
  fails(await answer(clipper, { message: ANSWER, files: "capture" }), 400, "Justificatifs invalides");
  fails(await answer(stranger, { message: ANSWER }), 400, CLIPPER_ANSWER_CLOSED);
  ok(await answer(clipper, { message: `  ${ANSWER}  `, files: [PNG, PNG2] }), "réponse envoyée");
  fails(await answer(clipper, { message: ANSWER }), 400, CLIPPER_ANSWER_CLOSED);

  const { me } = await state(clipper);
  assert.deepEqual([me.verification, me.verificationNote], ["pending", null]);
  const last = (me.verificationHistory as Step[]).at(-1)!;
  assert.deepEqual([last.kind, last.status, last.message, last.files.length], ["reponse", "pending", ANSWER, 2]);
  for (const url of last.files) assert.match(url, /^\/api\/media\/[a-z0-9]{16}$/);
  const review = await reviewOf(team, clipper.id);
  assert.deepEqual(review.history.map((h) => [h.kind, h.status, h.authorName]), [["decision", "info", team.displayName], ["reponse", "pending", clipper.displayName]]);
  assert.deepEqual(review.history[1].files, last.files);
  assert.match((await viewOf(team, clipper.id)).verificationAnsweredAt, /^\d{4}-\d{2}-\d{2}T/, "« Réponse reçue » dans la liste");

  // Équipe prévenue : accès complet et domaine Utilisateurs, pas la modération des clips.
  const text = `${clipper.displayName} a répondu à la demande d'informations sur son profil.`;
  for (const [who, c, expected] of [["accès complet", team, true], ["Utilisateurs", accounts, true], ["Modération", moderators, false]] as [string, Client, boolean][]) {
    const note = (await notesOf(c)).find((n) => n.text === text);
    assert.equal(!!note, expected, who);
    if (note) assert.deepEqual([note.icon, note.link], ["🪪", `#/admin/verification/${clipper.id}`], who);
  }

  // Justificatifs : le clipper et l'équipe du domaine Utilisateurs seulement, jamais gardés en cache.
  for (const url of last.files) {
    for (const [who, c] of [["clipper", clipper], ["accès complet", team], ["Utilisateurs", accounts]] as [string, Client][]) {
      const r = await c("GET", url);
      assert.deepEqual([r.status, r.headers.get("content-type"), r.headers.get("cache-control")], [200, "image/png", "private, no-store"], who);
    }
    for (const [who, c] of [["visiteur", client({ ip: "203.0.113.62" })], ["autre clipper", stranger], ["agence", agency], ["Modération", moderators]] as [string, Client][]) {
      const r = await c("GET", url);
      assert.deepEqual([r.status, r.data?.error], [404, "Image introuvable"], who);
    }
  }

  // Nouvelle décision : la réponse n'est plus la dernière étape.
  ok(await decide(team, clipper.id, "verified"), "profil vérifié après la réponse");
  assert.equal((await viewOf(team, clipper.id)).verificationAnsweredAt, null);
});

test("compte supprimé : historique de l'examen et justificatifs effacés, décisions gardées au journal d'audit, absent des listes", async () => {
  const team = await admin(), clipper = await signup("clipper");
  ok(await decide(team, clipper.id, "info", "Envoyez une capture de vos statistiques"), "informations demandées");
  ok(await clipper("POST", "/api/me/verification", { message: ANSWER, files: [PNG] }), "réponse");
  const [file] = (await reviewOf(team, clipper.id)).history[1].files;
  const db = await getDb();
  ok(await team("POST", `/api/admin/users/${clipper.id}/delete`, { reason: "Demande reçue par email" }), "compte supprimé");
  assert.equal((await db.select().from(schema.clipperReviews).where(eq(schema.clipperReviews.userId, clipper.id))).length, 0, "historique effacé");
  assert.equal((await db.select().from(schema.media).where(eq(schema.media.id, file.slice("/api/media/".length)))).length, 0, "justificatif effacé");
  assert.deepEqual((await audits(clipper.id)).map((a) => a.action), ["clipper.infos"], "décision gardée au journal d'audit");
  fails(await team("GET", `/api/admin/clippers/${clipper.id}/verification`), 404, "Utilisateur introuvable");
  fails(await decide(team, clipper.id, "verified"), 404, "Utilisateur introuvable");
  for (const status of ["pending", "info", "verified"]) {
    const items = ok(await team("GET", `/api/admin/users?verification=${status}`), status).data.items as { id: string }[];
    assert.ok(!items.some((u) => u.id === clipper.id), status);
  }
});
