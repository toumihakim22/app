// Tâche du relevé des vues (runViewsJob, lib/server/services/tracking.ts) appelée par la tâche planifiée GET
// /api/cron/views, la crontab ou le bouton de l'équipe : un relevé toutes les 6 heures même si le planificateur appelle
// toutes les heures ou en double, passage manqué ou en échec rattrapé à l'appel suivant, un seul relevé à la fois sur
// toutes les instances (verrou partagé, repris s'il a expiré), relevé trop long arrêté à temps et repris au suivant par
// les clips qu'il n'a pas lus.
import assert from "node:assert/strict";
import { test } from "node:test";
import { eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "../../lib/server/db";
import { acquireLease, DUE_MARGIN_MS, releaseLease, runViewsJob, trackViews, VIEWS_JOB, VIEWS_RUNNING } from "../../lib/server/services/tracking";
import { admin, fails, liveCampaign, ok, signup, state, submitClip, verifiedClipper } from "./actors";
import { client, setEnv, withTestDb, warmPool } from "./harness";

withTestDb("cb-routes-views-job-");

const SECRET = "secret-de-la-tache-des-vues";
const HOUR = 3_600_000;
const L = schema.jobLeases;

/** Appels simultanés de la tâche planifiée, avec le bon secret : réponses (200 attendu). */
async function cron(times = 1) {
  setEnv({ CRON_SECRET: SECRET });
  try {
    if (times > 1) await warmPool(times);
    return await Promise.all(Array.from({ length: times }, async () => (await client()("GET", "/api/cron/views", undefined, { headers: { authorization: `Bearer ${SECRET}` } }))));
  } finally {
    setEnv({ CRON_SECRET: undefined });
  }
}
const cronData = async (times = 1) => (await cron(times)).map((r) => ok(r, "tâche planifiée").data);
/** Le dernier relevé terminé a commencé il y a `hours` heures (le temps passe, simulé en base). */
async function lastRunHoursAgo(hours: number) {
  const lastRunAt = new Date(Date.now() - hours * HOUR);
  await (await getDb()).insert(schema.jobRuns).values({ name: VIEWS_JOB, lastRunAt }).onConflictDoUpdate({ target: schema.jobRuns.name, set: { lastRunAt } });
}
const lastRun = async () => (await (await getDb()).select().from(schema.jobRuns).where(eq(schema.jobRuns.name, VIEWS_JOB)))[0];
const leases = async () => (await getDb()).select().from(L).where(eq(L.name, VIEWS_JOB));

/** Campagne en ligne et `count` clips en attente d'un clipper vérifié (suivis par le relevé). */
async function trackedClips(count: number) {
  const team = await admin(), agency = await signup("agence");
  const live = await liveCampaign(agency, team);
  const clipper = await verifiedClipper(["TikTok"]);
  const ids: string[] = [];
  for (let i = 0; i < count; i++) ids.push(...(await submitClip(clipper, live, ["TikTok"])));
  return { team, ids };
}

test("appelée toutes les heures, la tâche planifiée relève toutes les 6 heures ; un appel en double ne relève qu'une fois", async () => {
  await trackedClips(1);
  const [first] = await cronData();
  assert.equal(first.by, "cron");
  assert.ok(first.total >= 1 && first.skipped === undefined, JSON.stringify(first));
  // Une heure après, ou appelée en double : rien n'est relevé, la réponse dit à partir de quand le relevé est dû.
  const [early] = await cronData();
  assert.deepEqual(early, { ok: true, by: "cron", skipped: "not_due", lastRunAt: first.at, dueAt: new Date(Date.parse(first.at) + 6 * HOUR - DUE_MARGIN_MS).toISOString() });
  await lastRunHoursAgo(5);
  assert.equal((await cronData())[0].skipped, "not_due");
  // 5 h 46 après : dû (marge de 15 minutes pour un planificateur un peu en avance).
  await lastRunHoursAgo(5 + 46 / 60);
  const [due] = await cronData();
  assert.equal(due.skipped, undefined);
  assert.equal((await lastRun()).lastRunAt.toISOString(), due.at);
  // Passages manqués (dernier relevé il y a 13 heures), puis deux appels simultanés : un seul relève.
  await lastRunHoursAgo(13);
  const both = await cronData(2);
  const ran = both.filter((r) => r.skipped === undefined), skipped = both.filter((r) => r.skipped !== undefined);
  assert.equal(ran.length, 1, JSON.stringify(both));
  assert.ok(["running", "not_due"].includes(skipped[0].skipped), JSON.stringify(skipped));
  assert.equal((await lastRun()).lastRunAt.toISOString(), ran[0].at);
  assert.deepEqual(await leases(), [], "verrou rendu");
});

test("un relevé en cours bloque les autres sur toutes les instances ; un verrou expiré (relevé interrompu) est repris", async () => {
  const { team } = await trackedClips(1);
  await lastRunHoursAgo(7);
  // Huit instances demandent le verrou en même temps : une seule l'obtient.
  await warmPool(8);
  const tries = (await Promise.all(Array.from({ length: 8 }, () => acquireLease(VIEWS_JOB, 60_000)))).filter((l) => l !== null);
  assert.equal(tries.length, 1);
  const [other] = tries;
  // Un relevé tourne sur une autre instance (verrou pris) : tâche planifiée, crontab et bouton de l'équipe écartés.
  assert.equal(await acquireLease(VIEWS_JOB, 60_000), null, "verrou déjà pris");
  assert.deepEqual((await cronData())[0], { ok: true, by: "cron", skipped: "running" });
  assert.deepEqual(await runViewsJob("script"), { by: "script", skipped: "running" });
  fails(await team("POST", "/api/admin/track-views"), 409, VIEWS_RUNNING);
  assert.ok(Date.now() - (await lastRun()).lastRunAt.getTime() > 6 * HOUR, "aucun relevé enregistré");
  // Fin du relevé de l'autre instance : verrou rendu, la tâche suivante relève.
  await releaseLease(other);
  assert.equal((await cronData())[0].skipped, undefined);

  // Relevé interrompu (durée maximale dépassée, serveur arrêté) : son verrou expiré est repris par le relevé suivant.
  await lastRunHoursAgo(7);
  await (await getDb()).insert(L).values({ name: VIEWS_JOB, owner: "instance-arretee", lockedUntil: new Date(Date.now() - 1_000) });
  assert.equal((await cronData())[0].skipped, undefined);
  assert.deepEqual(await leases(), [], "verrou rendu");
  // Le verrou expiré d'une exécution, repris par une autre, n'est pas rendu par la première quand elle finit enfin.
  const stale = await acquireLease(VIEWS_JOB, 60_000);
  await (await getDb()).update(L).set({ lockedUntil: new Date(Date.now() - 1_000) }).where(eq(L.name, VIEWS_JOB));
  const next = await acquireLease(VIEWS_JOB, 60_000);
  assert.ok(stale && next && next.owner !== stale.owner);
  await releaseLease(stale);
  assert.deepEqual((await leases()).map((l) => l.owner), [next.owner]);
  await releaseLease(next);
});

test("relevé en échec : verrou rendu, rien d'enregistré, la tâche suivante le refait", async () => {
  await trackedClips(1);
  await lastRunHoursAgo(7);
  const before = (await lastRun()).lastRunAt.toISOString();
  const db = await getDb();
  // Base indisponible pendant le relevé (table des campagnes introuvable) : erreur 500, journalisée par le serveur.
  await db.execute(sql`alter table campaigns rename to campaigns_hors_service`);
  try {
    assert.equal((await cron())[0].status, 500);
  } finally {
    await db.execute(sql`alter table campaigns_hors_service rename to campaigns`);
  }
  assert.deepEqual(await leases(), [], "verrou rendu malgré l'erreur");
  assert.equal((await lastRun()).lastRunAt.toISOString(), before, "relevé en échec non enregistré");
  const [retry] = await cronData();
  assert.equal(retry.skipped, undefined);
  assert.equal((await lastRun()).lastRunAt.toISOString(), retry.at);
});

test("relevé trop long : arrêté à temps, bilan enregistré, les clips pas lus le sont en premier au relevé suivant", async () => {
  const { team, ids } = await trackedClips(6);
  const db = await getDb(), P = schema.publications;
  // Clips des autres tests relevés à l'instant ; ceux-ci : deux jamais relevés, quatre relevés il y a 10, 9, 8 et 7 heures.
  await db.update(P).set({ checkedAt: new Date() });
  await db.update(P).set({ checkedAt: null }).where(inArray(P.id, ids.slice(0, 2)));
  for (const [i, id] of ids.slice(2).entries()) await db.update(P).set({ checkedAt: new Date(Date.now() - (10 - i) * HOUR) }).where(eq(P.id, id));
  const checked = async () => new Map((await db.select({ id: P.id, checkedAt: P.checkedAt }).from(P).where(inArray(P.id, ids))).map((p) => [p.id, p.checkedAt?.getTime() ?? null]));
  const start = Date.now();

  // Temps de lecture épuisé dès le premier lot (4 clips) : les 4 plus anciens relevés sont lus, les autres reportés.
  const first = await trackViews("script", { budgetMs: 0 });
  assert.deepEqual([first.updated, first.deferred, first.failed], [4, first.total - 4, 0]);
  let at = await checked();
  assert.ok(ids.slice(0, 4).every((id) => at.get(id)! >= start), "jamais relevés et plus anciens relevés lus en premier");
  assert.ok(ids.slice(4).every((id) => at.get(id)! < start), "les plus récents attendent");
  const { tracking } = await state(team);
  assert.deepEqual([tracking.lastRunAt, tracking.summary.deferred], [first.at, first.total - 4]);

  // Relevé suivant : les deux clips reportés passent en premier.
  const second = await trackViews("script", { budgetMs: 0 });
  assert.equal(second.updated, 4);
  at = await checked();
  assert.ok(ids.slice(4).every((id) => at.get(id)! >= Date.parse(second.at)), "clips reportés lus au relevé suivant");
  // Sans limite atteinte, aucun clip n'est reporté.
  const full = await trackViews("script");
  assert.deepEqual([full.updated, full.deferred], [full.total, 0]);
});
