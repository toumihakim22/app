// Classement hebdomadaire (GET /api/state : classement en direct ; clôture des semaines par le relevé planifié GET
// /api/cron/views) : vues validées gagnées pendant la semaine, clippers suspendus et clips non validés écartés, primes du
// top 10 versées une seule fois même quand deux relevés se croisent, données publiques des clippers seulement, réglage
// des primes réservé à l'équipe.
import assert from "node:assert/strict";
import { test } from "node:test";
import { eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "../../lib/server/db";
import { weekKey, weekNumber, weekStart } from "../../lib/server/rules";
import { trackViews, VIEWS_JOB } from "../../lib/server/services/tracking";
import { admin, fails, liveCampaign, ok, signup, state, submitClip, verifiedClipper, type Actor } from "./actors";
import { avoidWeekStart } from "../clock";
import { client, setEnv, withTestDb, warmPool } from "./harness";

withTestDb("cb-routes-leaderboard-");
// La semaine du classement ne doit pas changer pendant ces tests (tests/clock.ts).
avoidWeekStart(0, 5);

type Tx = { type: string; amount: number; label: string };
type Note = { text: string };
const SECRET = "secret-du-classement";

/** Clip validé à son premier relevé (1 000 vues, sa référence), puis relevé à `views` vues : `views - 1 000` vues gagnées. */
async function clipWith(team: Actor, clipper: Actor & { handles: Record<string, string> }, campaignId: string, views: number, validate = true) {
  const [id] = await submitClip(clipper, campaignId, ["TikTok"]);
  ok(await team("POST", `/api/clips/${id}/views`, { views: 1_000, likes: 50 }), "premier relevé");
  if (validate) ok(await team("POST", `/api/clips/${id}/review`, { approve: true }), "validation");
  ok(await team("POST", `/api/clips/${id}/views`, { views, likes: Math.round(views / 20) }), "relevé");
  return id;
}

async function cron(times: number) {
  setEnv({ CRON_SECRET: SECRET });
  try {
    if (times > 1) await warmPool(times);
    return await Promise.all(Array.from({ length: times }, async () => ok(await client()("GET", "/api/cron/views", undefined, { headers: { authorization: `Bearer ${SECRET}` } }), "relevé planifié").data));
  } finally {
    setEnv({ CRON_SECRET: undefined });
  }
}

test("classement de la semaine en direct, puis primes de la semaine écoulée versées une seule fois à sa clôture", async () => {
  const team = await admin(), agency = await signup("agence");
  const live = await liveCampaign(agency, team);
  const [first, second, banned, idle] = [await verifiedClipper(["TikTok"]), await verifiedClipper(["TikTok"]), await verifiedClipper(["TikTok"]), await verifiedClipper(["TikTok"])];
  const ids = [
    await clipWith(team, first, live, 31_000), // 30 000 vues gagnées
    await clipWith(team, second, live, 21_000), // 20 000
    await clipWith(team, banned, live, 41_000), // 40 000, mais clipper suspendu
    await clipWith(team, idle, live, 45_000, false), // clip en attente : pas classé
  ];
  ok(await team("PATCH", `/api/admin/users/${banned.id}`, { status: "Suspendu", reason: "Fraude aux vues" }), "clipper suspendu");

  // Semaine en cours : top 10 en direct, données publiques seulement (nom, photo), place du clipper connecté.
  let board = (await state(second)).leaderboard;
  assert.deepEqual(board.top.map((r: { userId: string; rank: number; views: number; prize: number }) => [r.userId, r.rank, r.views, r.prize]), [[first.id, 1, 30_000, 10_000], [second.id, 2, 20_000, 7_000]]);
  assert.deepEqual(Object.keys(board.top[0]).sort(), ["avatar", "name", "prize", "rank", "userId", "views"]);
  assert.deepEqual(board.me, { rank: 2, views: 20_000 });
  assert.equal((await state(idle)).leaderboard.me.rank, null);
  assert.equal((await state(agency)).leaderboard, undefined);

  // Une semaine passe (simulé en base : les relevés reculent de 7 jours) ; deux relevés se croisent à la clôture, même
  // sans le verrou de la tâche (deux instances) : la semaine n'est clôturée qu'une fois.
  const V = schema.viewSnapshots, db = await getDb();
  await db.update(V).set({ recordedAt: sql`${V.recordedAt} - interval '7 days'`, day: sql`to_char(${V.day}::date - 7, 'YYYY-MM-DD')` }).where(inArray(V.publicationId, ids));
  const week = weekKey(weekStart(Date.now()) - 1), n = weekNumber(week);
  await warmPool(2);
  const runs = await Promise.all([trackViews("cron"), trackViews("admin")]);
  assert.deepEqual(runs.map((r) => r.closedWeeks).sort((a, b) => b.length - a.length), [[week], []]);
  // Six heures plus tard, la tâche planifiée appelée en double : un seul relevé, plus rien à clôturer.
  await db.update(schema.jobRuns).set({ lastRunAt: new Date(Date.now() - 7 * 3_600_000) }).where(eq(schema.jobRuns.name, VIEWS_JOB));
  const later = await cron(2);
  assert.deepEqual(later.filter((r) => r.skipped === undefined).map((r) => r.closedWeeks), [[]]);

  const prizes = async (c: Actor) => (await state(c)).transactions.filter((t: Tx) => t.type === "gain" && t.label.startsWith("Prime classement")).map((t: Tx) => [t.amount, t.label]);
  assert.deepEqual(await prizes(first), [[10_000, `Prime classement · semaine ${n} (1er)`]]);
  assert.deepEqual(await prizes(second), [[7_000, `Prime classement · semaine ${n} (2e)`]]);
  assert.deepEqual(await prizes(idle), []);
  assert.ok((await state(first)).notifications.some((x: Note) => x.text === `Vous êtes 1er du classement de la semaine ${n} : +10 000 DA`));
  const t = await state(team);
  assert.ok(t.activity.some((a: Note) => a.text === `Classement de la semaine ${n} clôturé : 2 primes versées (17 000 DA).`));
  assert.deepEqual(t.accounting.prizes, { amount: 17_000, count: 2 });
  assert.deepEqual(t.leaderboard.history.map((h: { week: string }) => h.week), [week]);
  board = (await state(second)).leaderboard;
  assert.equal(board.last.week, week);
  assert.deepEqual(board.last.winners.map((w: { userId: string; rank: number; views: number; amount: number }) => [w.userId, w.rank, w.views, w.amount]), [[first.id, 1, 30_000, 10_000], [second.id, 2, 20_000, 7_000]]);
  assert.equal(board.history, undefined);
  assert.deepEqual(board.top, []);
});

test("primes du classement : réglage de l'équipe seulement, dix primes valides", async () => {
  const team = await admin(), clipper = await signup("clipper"), agency = await signup("agence");
  const prizes = [20_000, 10_000, 5_000, 0, 0, 0, 0, 0, 0, 0];
  fails(await clipper("PATCH", "/api/admin/settings", { weeklyPrizes: prizes }), 403);
  fails(await agency("PATCH", "/api/admin/settings", { weeklyPrizes: prizes }), 403);
  fails(await team("PATCH", "/api/admin/settings", { weeklyPrizes: [1_000, 500] }), 400, "Indiquez les 10 primes du classement");
  fails(await team("PATCH", "/api/admin/settings", { weeklyPrizes: [-1, 0, 0, 0, 0, 0, 0, 0, 0, 0] }), 400, "Prime du classement invalide");
  ok(await team("PATCH", "/api/admin/settings", { weeklyPrizes: prizes }), "primes modifiées");
  assert.deepEqual((await state(clipper)).leaderboard.prizes, prizes);
  assert.ok((await state(team)).activity.some((a: Note) => a.text === "Réglages modifiés par Équipe : weeklyPrizes."));
});
