// Suppression d'un compte (mission globale, phase 3 F) : le titulaire la demande dans Paramètres (POST /api/me/deletion,
// mot de passe actuel s'il en a un) ou l'annule (DELETE) ; l'équipe supprime le compte (POST /api/admin/users/[id]/delete)
// quand plus rien ne lui est dû ni n'est en cours, avec un motif s'il n'a rien demandé dans l'app. Supprimer, c'est
// anonymiser : les données personnelles sont effacées ou remplacées, la connexion devient impossible, et les opérations,
// factures, reçus et décisions restent pour la comptabilité. Retrait de clôture : tout le solde, même sous le minimum, en
// dernier ; il rend la demande définitive (plus d'annulation ni de nouveaux clips), sauf si l'équipe le refuse.
import assert from "node:assert/strict";
import { test } from "node:test";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "../../lib/server/db";
import { newId } from "../../lib/server/ids";
import { oauthSignIn } from "../../lib/server/services/accounts";
import { admin, fails, fund, liveCampaign, ok, PASSWORD, signup, state, submitClip, txOf, verifiedClipper, videoUrl, type Actor } from "./actors";
import { client, withTestDb } from "./harness";
import { requestJar } from "./next-headers";

withTestDb("cb-routes-deletion-");

type Note = { text: string };
type Blocker = { code: string; amount?: number; count?: number; until?: string };
const BARIDIMOB = "00799999000012345678";
const DAY = 86_400_000;
const codes = (blockers: Blocker[] | undefined) => (blockers ?? []).map((b) => b.code);
const remove = (team: Actor, id: string, body: object = {}) => team("POST", `/api/admin/users/${id}/delete`, body);
/** Ce qui empêche encore la suppression, tel que la fiche du compte le montre à l'équipe (GET, avant toute tentative). */
const blockersOf = async (team: Actor, id: string) => codes(ok(await team("GET", `/api/admin/users/${id}/delete`), "blocages").data.blockers);
const audits = async (id: string) => (await getDb()).select().from(schema.auditLog).where(and(eq(schema.auditLog.targetId, id), eq(schema.auditLog.action, "compte.anonymise")));
const userRow = async (id: string) => (await (await getDb()).select().from(schema.users).where(eq(schema.users.id, id)))[0];
const hex = (s: string) => Buffer.from(s, "latin1").toString("hex");

test("clipper : demande avec son mot de passe, blocages jusqu'au retrait de clôture, suppression par l'équipe ; ce qui est effacé et ce qui reste", async () => {
  const team = await admin(), agency = await signup("agence");
  const campaign = await liveCampaign(agency, team);
  // Parrain, et son filleul qui gagne 1 500 DA (sous le retrait minimum de 2 000 DA) avec un clip validé.
  const referrer = await signup("clipper");
  const clipper = await verifiedClipper(["TikTok"], { ref: (await state(referrer)).referral.code });
  const [clip] = await submitClip(clipper, campaign, ["TikTok"]);
  ok(await team("POST", `/api/clips/${clip}/views`, { views: 7_500, likes: 400 }), "relevé");
  ok(await team("POST", `/api/clips/${clip}/review`, { approve: true }), "clip validé");
  ok(await clipper("PATCH", "/api/me", { payoutMethod: "BaridiMob", payoutAccount: BARIDIMOB }), "moyen de retrait");
  ok(await clipper("PATCH", "/api/me", { avatar: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" }), "photo");
  const avatar = (await state(clipper)).me.avatar as string;

  // Demande : case cochée et mot de passe actuel exigés ; une seule demande à la fois.
  fails(await clipper("POST", "/api/me/deletion", { password: PASSWORD }), 400, "Confirmez la demande de suppression");
  fails(await clipper("POST", "/api/me/deletion", { confirm: true }), 400, "Mot de passe incorrect");
  fails(await clipper("POST", "/api/me/deletion", { confirm: true, password: "mauvais" }), 400, "Mot de passe incorrect");
  const before = Date.now();
  const { requestedAt } = ok(await clipper("POST", "/api/me/deletion", { confirm: true, password: PASSWORD }), "suppression demandée").data;
  assert.ok(Date.parse(requestedAt) >= before - 1000);
  fails(await clipper("POST", "/api/me/deletion", { confirm: true, password: PASSWORD }), 409, "La suppression de votre compte est déjà demandée");

  // Le compte reste utilisable ; il voit ce qui empêche encore la suppression : gain en rétention, clip qui peut encore rapporter.
  const s = await state(clipper);
  assert.equal(s.me.deletionRequestedAt, requestedAt);
  assert.deepEqual(codes(s.me.deletionBlockers), ["retention", "gains"]);
  assert.equal(s.me.deletionBlockers[0].amount, 1_500);
  assert.ok(s.notifications.some((x: Note) => x.text.startsWith("Votre demande de suppression est enregistrée.")));
  // L'équipe : la demande à traiter (compteur, compte avec ses blocages), sa notification et le journal d'activité.
  let t = await state(team);
  assert.equal(t.userCounts.deletionRequests, 1);
  assert.deepEqual(codes(t.users.find((u: { id: string }) => u.id === clipper.id)?.deletionBlockers), ["retention", "gains"]);
  assert.ok(t.notifications.some((x: Note) => x.text === `${clipper.displayName} demande la suppression de son compte.`));
  assert.ok(t.activity.some((x: Note) => x.text === `${clipper.displayName} a demandé la suppression de son compte.`));
  fails(await remove(team, clipper.id), 409, "Ce compte ne peut pas encore être supprimé : de l'argent lui est dû ou des opérations sont en cours.");
  fails(await remove(clipper, clipper.id), 403);

  // Les jours passent (simulé en base) : rétention écoulée, fenêtre de gains du clip fermée. Reste le solde retirable.
  const db = await getDb();
  await db.update(schema.transactions).set({ availableAt: new Date(Date.now() - 1_000) }).where(eq(schema.transactions.userId, clipper.id));
  await db.update(schema.publications).set({ approvedAt: new Date(Date.now() - 8 * DAY) }).where(eq(schema.publications.id, clip));
  assert.deepEqual((await state(clipper)).me.deletionBlockers, [{ code: "solde", amount: 1_500 }]);

  // Retrait de clôture : sous le minimum, seulement tout le solde ; libellé qui le signale à l'équipe.
  fails(await clipper("POST", "/api/withdrawals", { amount: 1_000, instant: false }), 400, "Sous le retrait minimum, retirez tout votre solde disponible (1 500 DA) avant la suppression de votre compte");
  ok(await clipper("POST", "/api/withdrawals", { amount: 1_500, instant: false }), "retrait de clôture");
  const closing = await txOf(team, clipper.id, "retrait");
  assert.deepEqual([closing.amount, closing.status, (closing as { label?: string }).label], [-1_500, "En cours", "Retrait de clôture vers BaridiMob"]);
  assert.deepEqual((await state(clipper)).me.deletionBlockers, [{ code: "retrait", amount: 1_500 }]);
  ok(await team("POST", `/api/transactions/${closing.id}/review`, { approve: true, expectedAmount: 1_500 }), "retrait de clôture payé");
  // Premier retrait du filleul, de clôture sous le minimum : pas de prime de parrainage.
  t = await state(team);
  assert.ok(t.activity.some((x: Note) => x.text === `Prime de parrainage non versée : le premier retrait de ${clipper.displayName}, filleul de ${referrer.displayName}, est un retrait de clôture sous le minimum.`));
  assert.equal((await state(referrer)).referral.stats.bonus, 0);
  assert.deepEqual((await state(clipper)).me.deletionBlockers, []);

  // Suppression par l'équipe : sans motif (le titulaire l'a demandée), une seule fois ; jamais réactivé ensuite.
  ok(await remove(team, clipper.id), "compte supprimé");
  fails(await remove(team, clipper.id), 409, "Ce compte a déjà été supprimé");
  fails(await team("PATCH", `/api/admin/users/${clipper.id}`, { status: "Actif" }), 400, "Ce compte a été supprimé : il ne peut plus être réactivé");

  // Données personnelles effacées ou remplacées ; connexion impossible ; l'adresse email est libérée.
  const u = await userRow(clipper.id);
  assert.deepEqual(
    { name: u.name, email: u.email, passwordHash: u.passwordHash, payoutMethod: u.payoutMethod, payoutAccount: u.payoutAccount, handles: u.handles, bio: u.bio, avatar: u.avatar, referralCode: u.referralCode, status: u.status },
    { name: "Compte supprimé", email: `${clipper.id.toLowerCase()}@supprime.invalid`, passwordHash: "", payoutMethod: null, payoutAccount: null, handles: {}, bio: "", avatar: null, referralCode: null, status: "Suspendu" },
  );
  assert.ok(u.anonymizedAt && u.deletionRequestedAt);
  assert.equal((await clipper("GET", "/api/state")).data.user, null, "session fermée");
  fails(await client()("POST", "/api/auth/login", { email: clipper.email, password: PASSWORD }), 400, "Email ou mot de passe incorrect");
  const gone = async (table: typeof schema.sessions | typeof schema.socialAccounts | typeof schema.notifications | typeof schema.knownDevices) =>
    (await db.select().from(table).where(eq(table.userId, clipper.id))).length;
  assert.deepEqual([await gone(schema.sessions), await gone(schema.socialAccounts), await gone(schema.notifications), await gone(schema.knownDevices)], [0, 0, 0, 0]);
  assert.equal((await db.select().from(schema.media).where(eq(schema.media.id, avatar.slice("/api/media/".length)))).length, 0, "photo supprimée");
  // Son nom ne figure plus dans le journal d'activité ni dans les notifications des autres comptes.
  t = await state(team);
  assert.ok(!t.activity.some((x: Note) => x.text.includes(clipper.displayName)));
  assert.ok(t.activity.some((x: Note) => x.text === "Compte supprimé a demandé la suppression de son compte."));
  assert.ok(t.activity.some((x: Note) => x.text === "Un compte clipper a été supprimé par Équipe."));
  assert.ok(!(await db.select().from(schema.notifications)).some((x) => x.text.includes(clipper.displayName)));
  assert.equal(t.userCounts.deletionRequests, 0);
  // Gardé : ses opérations et son reçu (client figé à l'émission), son clip, ses acceptations ; la décision au journal d'audit.
  const ops = await db.select().from(schema.transactions).where(eq(schema.transactions.userId, clipper.id));
  assert.deepEqual(ops.map((x) => [x.type, x.amount, x.status]).sort(), [["gain", 1_500, "Validé"], ["retrait", -1_500, "Validé"]]);
  const [receipt] = await db.select().from(schema.documents).where(eq(schema.documents.transactionId, closing.id));
  assert.deepEqual(receipt.customer, { name: clipper.displayName, email: clipper.email, contact: null });
  const pdf = ok(await team("GET", `/api/transactions/${closing.id}/document`), "reçu");
  assert.ok((pdf.data as Buffer).toString("latin1").includes(hex(clipper.displayName)), "reçu au nom de l'émission");
  assert.equal((await db.select().from(schema.publications).where(eq(schema.publications.userId, clipper.id))).length, 1);
  assert.equal((await db.select().from(schema.consents).where(eq(schema.consents.userId, clipper.id))).length, 1);
  const [entry, ...more] = await audits(clipper.id);
  assert.deepEqual(more, []);
  assert.deepEqual([entry.actorId, entry.reason, entry.details], [team.id, null, { role: "clipper", requestedAt }]);
  // Son parrain le voit comme « Compte supprimé ».
  assert.deepEqual((await state(referrer)).referral.referees.map((r: { name: string }) => r.name), ["Compte supprimé"]);
  // L'adresse n'appartient plus à aucun compte : elle peut servir à une nouvelle inscription.
  assert.equal((await db.select().from(schema.users).where(eq(schema.users.email, clipper.email))).length, 0);
});

test("retrait de clôture : en dernier seulement ; il rend la demande définitive (ni annulation ni nouveau clip), sauf refusé par l'équipe", async () => {
  const team = await admin(), agency = await signup("agence");
  const campaign = await liveCampaign(agency, team);
  const clipper = await verifiedClipper(["TikTok"]);
  const [clip] = await submitClip(clipper, campaign, ["TikTok"]);
  ok(await team("POST", `/api/clips/${clip}/views`, { views: 7_500, likes: 400 }), "relevé");
  ok(await team("POST", `/api/clips/${clip}/review`, { approve: true }), "clip validé");
  ok(await clipper("PATCH", "/api/me", { payoutMethod: "BaridiMob", payoutAccount: BARIDIMOB }), "moyen de retrait");
  ok(await clipper("POST", "/api/me/deletion", { confirm: true, password: PASSWORD }), "suppression demandée");

  // Rétention écoulée, mais le clip peut encore rapporter : pas de retrait de clôture tant qu'il reste autre chose que le solde.
  const db = await getDb();
  await db.update(schema.transactions).set({ availableAt: new Date(Date.now() - 1_000) }).where(eq(schema.transactions.userId, clipper.id));
  let s = await state(clipper);
  assert.deepEqual([codes(s.me.deletionBlockers), s.me.deletionFinal], [["solde", "gains"], false]);
  const lastStep = "Sous le retrait minimum, votre solde se retire en entier une fois tout le reste terminé (gains en rétention, clips et contestations en cours)";
  fails(await clipper("POST", "/api/withdrawals", { amount: 1_500, instant: false }), 400, lastStep);
  fails(await clipper("POST", "/api/withdrawals", { amount: 1_000, instant: false }), 400, lastStep);

  // Fenêtre de gains fermée : reste le solde, qui se retire en entier ; la demande devient définitive.
  await db.update(schema.publications).set({ approvedAt: new Date(Date.now() - 8 * DAY) }).where(eq(schema.publications.id, clip));
  ok(await clipper("POST", "/api/withdrawals", { amount: 1_500, instant: false }), "retrait de clôture");
  s = await state(clipper);
  assert.deepEqual([codes(s.me.deletionBlockers), s.me.deletionFinal], [["retrait"], true]);
  fails(await clipper("DELETE", "/api/me/deletion"), 400, "Votre retrait de clôture est demandé : la suppression de votre compte ne peut plus être annulée");
  const noClips = "Votre retrait de clôture est demandé : votre compte va être supprimé et n'accepte plus de nouveaux clips";
  fails(await clipper("POST", "/api/clips", { campaignId: campaign, title: "Après la clôture", links: [{ platform: "TikTok", url: videoUrl(clipper, "TikTok") }] }), 400, noClips);

  // L'équipe refuse le retrait de clôture (compte de retrait erroné…) : le solde revient, la demande peut de nouveau être annulée.
  const closing = await txOf(team, clipper.id, "retrait");
  ok(await team("POST", `/api/transactions/${closing.id}/review`, { approve: false, reason: "Compte BaridiMob introuvable" }), "retrait de clôture refusé");
  s = await state(clipper);
  assert.deepEqual([s.me.deletionBlockers, s.me.deletionFinal], [[{ code: "solde", amount: 1_500 }], false]);
  ok(await clipper("DELETE", "/api/me/deletion"), "demande annulée");
  // Sans demande, plus de retrait sous le minimum, et les clips sont de nouveau acceptés.
  fails(await clipper("POST", "/api/withdrawals", { amount: 1_500, instant: false }), 400, "Le retrait minimum est de 2 000 DA");
  ok(await clipper("POST", "/api/clips", { campaignId: campaign, title: "Après l'annulation", links: [{ platform: "TikTok", url: videoUrl(clipper, "TikTok") }] }), "clip accepté");
  assert.equal((await state(clipper)).me.deletionFinal, undefined);
});

test("agence : crédit, recharge et campagnes en cours bloquent ; motif exigé sans demande ; marque des campagnes et facture gardée", async () => {
  const team = await admin(), agency = await signup("agence");
  const campaign = await liveCampaign(agency, team);
  // Sans demande dans l'app : motif obligatoire, puis refus tant que la campagne est en cours.
  fails(await remove(team, agency.id), 400, "Indiquez le motif de la suppression (3 caractères minimum) : le titulaire ne l'a pas demandée dans l'application");
  fails(await remove(team, agency.id, { reason: "Demande par email" }), 409, "Ce compte ne peut pas encore être supprimé : de l'argent lui est dû ou des opérations sont en cours.");
  // La fiche du compte montre à l'équipe ce qui l'empêche, demande ou pas.
  assert.deepEqual(await blockersOf(team, agency.id), ["campagnes"]);
  ok(await agency("POST", "/api/credit", { amount: 20_000, method: "virement bancaire" }), "recharge annoncée");
  ok(await agency("POST", "/api/me/deletion", { confirm: true, password: PASSWORD }), "suppression demandée");
  assert.deepEqual(codes((await state(agency)).me.deletionBlockers), ["recharge", "campagnes"]);
  assert.deepEqual(await blockersOf(team, agency.id), ["recharge", "campagnes"]);

  // L'équipe termine la campagne (budget rendu au crédit), refuse la recharge, rend le crédit hors de l'app puis le retire
  // par une correction du registre.
  ok(await team("PATCH", `/api/campaigns/${campaign}`, { status: "Terminée" }), "campagne terminée");
  const recharge = await txOf(team, agency.id, "recharge");
  ok(await team("POST", `/api/transactions/${recharge.id}/review`, { approve: false, reason: "Virement non reçu" }), "recharge refusée");
  const s = await state(agency);
  assert.deepEqual(s.me.deletionBlockers, [{ code: "credit", amount: s.me.credit }]);
  ok(await team("POST", "/api/admin/finance/entries", { kind: "correction", agencyId: agency.id, direction: "debit", amount: s.me.credit, note: "Crédit rendu par virement avant la suppression du compte" }), "crédit retiré");
  assert.deepEqual((await state(agency)).me.deletionBlockers, []);
  const invoices = await (await getDb()).select().from(schema.documents).where(eq(schema.documents.userId, agency.id));
  assert.ok(invoices.length > 0);

  ok(await remove(team, agency.id, { reason: "Demande confirmée par email" }), "agence supprimée");
  assert.deepEqual(await blockersOf(team, agency.id), []);
  const u = await userRow(agency.id);
  assert.deepEqual([u.name, u.contact, u.credit, u.verification], ["Compte supprimé", null, 0, "none"]);
  const db = await getDb();
  assert.deepEqual((await db.select({ brand: schema.campaigns.brand }).from(schema.campaigns).where(eq(schema.campaigns.ownerId, agency.id))).map((c) => c.brand), ["Compte supprimé"]);
  // Factures gardées, au nom et au contact de l'émission.
  for (const doc of await db.select().from(schema.documents).where(eq(schema.documents.userId, agency.id))) {
    assert.deepEqual(doc.customer, { name: agency.displayName, email: agency.email, contact: "Contact" });
  }
  const [entry] = await audits(agency.id);
  assert.equal(entry.reason, "Demande confirmée par email");
  // Un clipper voit la campagne terminée sous la marque « Compte supprimé ».
  const viewer = await signup("clipper");
  assert.equal((await state(viewer)).campaigns.find((c: { id: string }) => c.id === campaign)?.brand, "Compte supprimé");
});

test("annulation de la demande ; compte Google sans mot de passe, avant d'accepter les conditions ; jamais un compte de l'équipe ; minimum de retrait sans demande", async () => {
  const team = await admin(), clipper = await signup("clipper");
  fails(await clipper("DELETE", "/api/me/deletion"), 400, "Aucune demande de suppression en cours");
  ok(await clipper("POST", "/api/me/deletion", { confirm: true, password: PASSWORD }), "demande");
  ok(await clipper("DELETE", "/api/me/deletion"), "demande annulée");
  assert.equal((await state(clipper)).me.deletionRequestedAt, null);
  assert.ok((await state(team)).activity.some((x: Note) => x.text === `${clipper.displayName} a annulé sa demande de suppression.`));
  assert.equal((await state(team)).userCounts.deletionRequests, 0);
  // Sans demande, le retrait minimum s'applique toujours.
  ok(await clipper("PATCH", "/api/me", { payoutMethod: "CCP", payoutAccount: "0021234567 clé 89" }), "moyen de retrait");
  fails(await clipper("POST", "/api/withdrawals", { amount: 500, instant: false }), 400, "Le retrait minimum est de 2 000 DA");

  // Compte créé avec Google (sans mot de passe ni acceptation des conditions) : la case suffit, et quitter le service reste
  // possible avant d'accepter les conditions.
  const google = client({ ip: "198.51.100.77" });
  const created = await requestJar.run(google.jar, () => oauthSignIn({ provider: "google", subject: `g-${newId()}`, email: `google-${newId().slice(0, 6)}@test.dz`, name: "Yanis Google" }, "signup", "clipper"));
  ok(await google("POST", "/api/me/deletion", { confirm: true }), "suppression demandée sans mot de passe");
  ok(await remove(team, created.id), "compte Google supprimé");
  assert.equal((await (await getDb()).select().from(schema.oauthAccounts).where(eq(schema.oauthAccounts.userId, created.id))).length, 0, "compte Google délié");

  fails(await remove(team, team.id, { reason: "Essai" }), 400, "Un compte de l'équipe ne peut pas être supprimé");
  fails(await remove(team, "inconnu", { reason: "Essai" }), 404, "Utilisateur introuvable");
  fails(await team("GET", "/api/admin/users/inconnu/delete"), 404, "Utilisateur introuvable");
  assert.deepEqual(await blockersOf(team, team.id), []);
  fails(await team("POST", "/api/me/deletion", { confirm: true, password: PASSWORD }), 403);
  // Fonds d'une agence pas encore utilisés : rien de supprimé tant que le crédit reste.
  const agency = await signup("agence");
  await fund(agency, team, 10_000);
  assert.deepEqual(await blockersOf(team, agency.id), ["credit"]);
  fails(await remove(team, agency.id, { reason: "Demande par email" }), 409);
});
