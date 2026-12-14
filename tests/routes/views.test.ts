// Relevé des vues (GET /api/cron/views : tâche planifiée ; POST /api/admin/track-views : bouton de l'équipe) : accès
// contrôlé (secret de la tâche, rôle, limite de requêtes), clips suivis (en attente, ou validés dans la fenêtre de gains
// d'une campagne qui paie encore), vues supplémentaires payées une seule fois même quand deux relevés se croisent, aucune
// vue inventée hors développement, bilan enregistré pour l'équipe. Intervalle, verrou et rattrapage de la tâche :
// views-job.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { eq, inArray } from "drizzle-orm";
import { getDb, schema } from "../../lib/server/db";
import { trackViews, VIEWS_JOB } from "../../lib/server/services/tracking";
import { admin, agencyClip, fails, liveCampaign, ok, signup, state, submitClip, teamClip, verifiedClipper, type Actor } from "./actors";
import { client, setEnv, withTestDb, warmPool } from "./harness";

withTestDb("cb-routes-views-");

const SECRET = "secret-du-releve-planifie";
const cron = (authorization?: string) => client()("GET", "/api/cron/views", undefined, { headers: authorization ? { authorization } : {} });
/** Relevé planifié avec le bon secret (CRON_SECRET défini le temps de l'appel). */
async function cronRun(times = 1) {
  setEnv({ CRON_SECRET: SECRET });
  try {
    if (times > 1) await warmPool(times);
    return await Promise.all(Array.from({ length: times }, async () => ok(await cron(`Bearer ${SECRET}`), "relevé planifié").data));
  } finally {
    setEnv({ CRON_SECRET: undefined });
  }
}

type Pub = { id: string; views: number; paid: number };
// Clip tel qu'un rôle le voit : dans son état (clipper) ; l'équipe et l'agence le demandent par son identifiant (teamClip,
// agencyClip).
const pubOf = async (c: Actor, id: string): Promise<Pub> => {
  const s = await state(c);
  return s.me.role === "admin" ? teamClip(c, id) : s.me.role === "agence" ? agencyClip(c, id) : s.publications.find((p: Pub) => p.id === id);
};
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);
/** Six heures passent (simulé en base) : le dernier relevé a 7 heures, la tâche planifiée relève de nouveau. */
const sixHoursLater = async () => (await getDb()).update(schema.jobRuns).set({ lastRunAt: hoursAgo(7) }).where(eq(schema.jobRuns.name, VIEWS_JOB));

/** Clip relevé à 10 000 vues puis validé par l'équipe : 2 000 DA (200 DA les 1 000 vues). */
async function validated(team: Actor, id: string) {
  ok(await team("POST", `/api/clips/${id}/views`, { views: 10_000, likes: 500 }), "relevé");
  ok(await team("POST", `/api/clips/${id}/review`, { approve: true }), "validation");
}

test("tâche planifiée : secret exigé, désactivée en production sans secret, bilan enregistré", async () => {
  const team = await admin();
  setEnv({ CRON_SECRET: SECRET });
  try {
    fails(await cron(), 401, "Accès refusé");
    fails(await cron("Bearer mauvais-secret"), 401, "Accès refusé");
    fails(await cron(SECRET), 401, "Accès refusé");
  } finally {
    setEnv({ CRON_SECRET: undefined });
  }
  const [summary] = await cronRun();
  assert.equal(summary.by, "cron");
  const { tracking } = await state(team);
  assert.equal(tracking.summary.by, "cron");
  assert.equal(tracking.lastRunAt, summary.at);
  setEnv({ NODE_ENV: "production" });
  try {
    fails(await cron(), 503, "Relevé planifié désactivé : définissez CRON_SECRET");
  } finally {
    setEnv({ NODE_ENV: "test" });
  }
});

test("bouton de l'équipe : équipe seulement, cinq relevés par quart d'heure, tracé au journal", async () => {
  const team = await admin(), clipper = await signup("clipper"), agency = await signup("agence");
  fails(await client()("POST", "/api/admin/track-views"), 401);
  fails(await clipper("POST", "/api/admin/track-views"), 403);
  fails(await agency("POST", "/api/admin/track-views"), 403);
  for (let i = 0; i < 5; i++) assert.equal(ok(await team("POST", "/api/admin/track-views"), "relevé").data.by, "admin");
  fails(await team("POST", "/api/admin/track-views"), 429, "Trop de tentatives");
  assert.ok((await state(team)).activity.some((a: { text: string }) => a.text.startsWith("Vues relevées par Équipe :")), "relevé tracé au journal");
});

test("clips suivis, vues supplémentaires payées une seule fois même quand deux relevés se croisent", async () => {
  const team = await admin(), agency = await signup("agence");
  const live = await liveCampaign(agency, team), ended = await liveCampaign(agency, team);
  const clipper = await verifiedClipper(["TikTok"]);
  const [paying] = await submitClip(clipper, live, ["TikTok"]);
  const [waiting] = await submitClip(clipper, live, ["TikTok"]);
  const [refused] = await submitClip(clipper, live, ["TikTok"]);
  const [old] = await submitClip(clipper, live, ["TikTok"]);
  const [closed] = await submitClip(clipper, ended, ["TikTok"]);
  for (const id of [paying, old, closed]) await validated(team, id);
  ok(await team("POST", `/api/clips/${refused}/review`, { approve: false, reason: "Hors sujet" }), "refus");
  ok(await team("PATCH", `/api/campaigns/${ended}`, { status: "Terminée" }), "campagne terminée");
  // Le temps passe (simulé en base) : clips envoyés il y a 30 heures, dernier relevé il y a 12 heures ; « old » validé il y
  // a 8 jours, hors de la fenêtre de gains (earningDays : 7 jours).
  const db = await getDb(), P = schema.publications;
  await db.update(P).set({ createdAt: hoursAgo(30), checkedAt: hoursAgo(12) }).where(inArray(P.id, [paying, waiting, refused, old, closed]));
  await db.update(P).set({ createdAt: hoursAgo(9 * 24), approvedAt: hoursAgo(8 * 24) }).where(eq(P.id, old));

  // Deux relevés en même temps, même sans le verrou de la tâche (deux instances, views-job.test.ts) : chaque clip est
  // payé une fois (verrou de la ligne du clip, paiement de la différence avec ce qui a déjà été versé).
  await warmPool(2);
  await Promise.all([trackViews("cron"), trackViews("admin")]);
  const gainsOf = async (id: string) => (await db.select({ amount: schema.transactions.amount }).from(schema.transactions)
    .where(eq(schema.transactions.publicationId, id))).reduce((sum, t) => sum + t.amount, 0);
  const p = await pubOf(team, paying);
  assert.ok(p.views > 10_000, `${p.views} vues relevées`);
  assert.equal(p.paid, Math.floor((p.views * 200) / 1000));
  assert.equal(await gainsOf(paying), p.paid);
  // La tâche planifiée appelée en double six heures plus tard : un seul relevé, qui ne paie que les vues de plus.
  await sixHoursLater();
  const runs = await cronRun(2);
  assert.equal(runs.filter((r) => r.skipped === undefined).length, 1, JSON.stringify(runs));
  const again = await pubOf(team, paying);
  assert.equal(again.paid, Math.floor((again.views * 200) / 1000));
  assert.equal(await gainsOf(paying), again.paid);

  // En attente : relevé, rien payé. Refusé, hors fenêtre de gains, campagne terminée : ni relevés ni payés.
  const w = await pubOf(team, waiting);
  assert.ok(w.views > 0 && w.paid === 0, `${w.views} vues, ${w.paid} DA`);
  assert.equal((await pubOf(team, refused)).views, 0);
  for (const id of [old, closed]) {
    const q = await pubOf(team, id);
    assert.deepEqual([q.views, q.paid], [10_000, 2_000]);
  }
});

test("hors développement, une plateforme sans clés d'API n'est pas relevée : aucune vue inventée, rien payé", async () => {
  const team = await admin(), agency = await signup("agence");
  const live = await liveCampaign(agency, team);
  const clipper = await verifiedClipper(["TikTok"]);
  const [id] = await submitClip(clipper, live, ["TikTok"]);
  await validated(team, id);
  const db = await getDb();
  await db.update(schema.publications).set({ createdAt: hoursAgo(30), checkedAt: hoursAgo(12) }).where(eq(schema.publications.id, id));
  await sixHoursLater();
  setEnv({ NODE_ENV: "production" });
  let summary;
  try {
    [summary] = await cronRun();
  } finally {
    setEnv({ NODE_ENV: "test" });
  }
  assert.ok(summary.total >= 1 && summary.unconfigured === summary.total && summary.failed === summary.total, JSON.stringify(summary));
  assert.equal(summary.updated, 0);
  const p = await pubOf(team, id);
  assert.deepEqual([p.views, p.paid], [10_000, 2_000]);
});
