// Classement hebdomadaire sur une base PGlite neuve dans un dossier temporaire : les vues qu'une vidéo avait avant sa
// soumission ne comptent jamais (publications.first_views, migration 0014).
// - migration 0014 : vues au premier relevé des clips déjà relevés (leur plus ancien relevé gardé), aucune pour un clip
//   jamais relevé, rien d'autre de modifié ;
// - services (services/clips.ts, services/leaderboard.ts) : le premier relevé fixe la référence, jamais modifiée ensuite ;
//   classement en direct et primes de la clôture ne comptent que les vues gagnées depuis.
import assert from "node:assert/strict";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { and, desc, eq, lt } from "drizzle-orm";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { getDb, schema } from "../lib/server/db";
import { prizeLabel, utcDay, weekBounds, weekKey, weekStart } from "../lib/server/rules";
import { DEFAULT_SETTINGS } from "../lib/server/settings";
import { recordViews } from "../lib/server/services/clips";
import { closeWeek, lastReadingsBefore, leaderboardState } from "../lib/server/services/leaderboard";
import { addCampaign, addPublication, addUser, setEnv, tempPglite } from "./fixtures";

after(tempPglite("clipboost-leaderboard-"));
for (const k of ["DATABASE_URL", "VERCEL_ENV"]) delete process.env[k];
setEnv({ NODE_ENV: "test" });

const P = schema.publications, V = schema.viewSnapshots, DAY = 86_400_000, HOUR = 3_600_000;

test("migration 0014 : vues au premier relevé des clips déjà relevés, aucune pour un clip jamais relevé, rien d'autre de modifié", async () => {
  // Base au schéma d'avant (migrations 0000 à 0013), avec un clip validé relevé trois jours et un clip jamais relevé.
  const old = join(dirname(process.env.PGLITE_DIR!), "drizzle-0013");
  cpSync("drizzle", old, { recursive: true });
  const journal = JSON.parse(readFileSync(join(old, "meta/_journal.json"), "utf8"));
  journal.entries = journal.entries.filter((e: { idx: number }) => e.idx <= 13);
  writeFileSync(join(old, "meta/_journal.json"), JSON.stringify(journal));
  const client = new PGlite(process.env.PGLITE_DIR);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: old });
  await client.query(`insert into users (id, role, email, password_hash, name) values ('cl', 'clipper', 'cl@test.dz', '', 'Clipper'), ('ag', 'agence', 'ag@test.dz', '', 'Agence')`);
  await client.query(`insert into campaigns (id, owner_id, title, brand, category, rate, budget, min_payout, max_payout, status, gradient, platforms, rules)
    values ('c', 'ag', 'Campagne', 'Marque', 'Humour', 100, 1000000, 0, 50000, 'Active', 'g', '["YouTube"]', '[]')`);
  // Propriété à vérifier (valeur par défaut) : ces clips ne sont pas classés dans le test suivant, sur la même base.
  await client.query(`insert into publications (id, user_id, campaign_id, title, platform, url, video_key, views, status, paid, approved_at)
    values ('relevé', 'cl', 'c', 'Relevé', 'YouTube', 'https://youtu.be/releve00001', 'YouTube:releve00001', 9000, 'Validée', 900, now()),
           ('jamais', 'cl', 'c', 'Jamais relevé', 'YouTube', 'https://youtu.be/jamais00001', 'YouTube:jamais00001', 0, 'En attente', 0, null)`);
  // Relevés insérés dans le désordre : le plus ancien (19 novembre) est la référence.
  await client.query(`insert into view_snapshots (publication_id, day, views, recorded_at) values
    ('relevé', '2026-11-20', 4000, '2026-11-20T22:00:00Z'), ('relevé', '2026-11-19', 1500, '2026-11-19T22:00:00Z'), ('relevé', '2026-11-21', 9000, '2026-11-21T22:00:00Z')`);

  await migrate(db, { migrationsFolder: "drizzle" });
  const pubs = await db.select().from(P).orderBy(P.id);
  assert.deepEqual(pubs.map((p) => [p.id, p.firstViews, p.views, p.paid, p.status]), [["jamais", null, 0, 0, "En attente"], ["relevé", 1500, 9000, 900, "Validée"]]);
  assert.equal((await db.select().from(V)).length, 3);
  // Relancée : rien ne change.
  await migrate(db, { migrationsFolder: "drizzle" });
  assert.deepEqual((await db.select().from(P).orderBy(P.id)).map((p) => p.firstViews), [null, 1500]);
  await client.close();
});

test("services : le premier relevé fixe la référence ; les vues d'avant la soumission ne comptent ni en direct ni aux primes", async () => {
  const db = await getDb();
  const admin = await addUser(db, "admin", { name: "Samia Admin" });
  const vieux = await addUser(db, "clipper", { name: "Vieille Vidéo", createdAt: new Date(Date.now() - 300 * DAY) });
  const neuf = await addUser(db, "clipper", { name: "Clip Neuf", createdAt: new Date(Date.now() - 200 * DAY) });
  const campaign = await addCampaign(db, { budget: 10_000_000, maxPayout: 50_000 });
  const clip = (userId: string, key: string, extra: Partial<typeof P.$inferInsert> = {}) =>
    addPublication(db, userId, campaign.id, { platform: "YouTube", url: `https://youtu.be/${key}`, videoKey: `YouTube:${key}`, status: "Validée", approvedAt: new Date(), ownership: "verified", ...extra });
  const row = async (id: string) => (await db.select().from(P).where(eq(P.id, id)))[0];
  const top = async () => (await leaderboardState(admin, [10_000, 7_000])).top.map((r) => [r.name, r.views]);

  // Semaine en cours : vieille vidéo à 1 000 000 de vues soumise aujourd'hui, clip neuf à 200 vues.
  const old = await clip(vieux.id, "vieille0001"), fresh = await clip(neuf.id, "neufclip001");
  assert.deepEqual([old.firstViews, fresh.firstViews], [null, null]);
  await recordViews(old.id, 1_000_000);
  await recordViews(fresh.id, 200);
  assert.deepEqual([(await row(old.id)).firstViews, (await row(fresh.id)).firstViews], [1_000_000, 200]);
  assert.deepEqual(await top(), [], "aucune vue gagnée depuis le premier relevé");
  // Relevés suivants du même jour : ils remplacent le relevé du jour (une ligne par jour UTC), pas la référence.
  await recordViews(old.id, 1_000_400);
  await recordViews(fresh.id, 5_000);
  assert.deepEqual([(await row(old.id)).firstViews, (await row(fresh.id)).firstViews], [1_000_000, 200]);
  assert.equal((await db.select().from(V).where(eq(V.publicationId, fresh.id))).length, 1);
  assert.deepEqual(await top(), [["Clip Neuf", 4_800], ["Vieille Vidéo", 400]]);

  // Semaine écoulée : relevés datés (le premier de chaque clip remplacé par un relevé plus tardif du même jour), puis clôture.
  const lastWeek = weekKey(weekStart(Date.now()) - 1), { start } = weekBounds(lastWeek)!;
  const at = (days: number, hours: number) => new Date(start + days * DAY + hours * HOUR);
  const a = await clip(vieux.id, "vieille0002", { approvedAt: at(1, 2), views: 2_000_300, firstViews: 2_000_000 });
  const b = await clip(neuf.id, "neufclip002", { approvedAt: at(1, 2), views: 9_100, firstViews: 100 });
  const reading = (publicationId: string, views: number, when: Date) => ({ publicationId, day: utcDay(when.getTime()), views, recordedAt: when });
  await db.insert(V).values([reading(a.id, 2_000_100, at(1, 12)), reading(a.id, 2_000_300, at(5, 12)), reading(b.id, 500, at(1, 12)), reading(b.id, 9_100, at(5, 12))]);
  assert.deepEqual(await closeWeek(lastWeek), { week: lastWeek, closed: true, winners: 2, paid: DEFAULT_SETTINGS.weeklyPrizes[0] + DEFAULT_SETTINGS.weeklyPrizes[1] });
  const awards = await db.select().from(schema.weeklyAwards).where(eq(schema.weeklyAwards.week, lastWeek)).orderBy(schema.weeklyAwards.rank);
  // Avant la correction, la vieille vidéo aurait pris la 1re place avec 2 000 300 vues.
  assert.deepEqual(awards.map((w) => [w.rank, w.userId, w.views, w.amount]), [[1, neuf.id, 9_000, DEFAULT_SETTINGS.weeklyPrizes[0]], [2, vieux.id, 300, DEFAULT_SETTINGS.weeklyPrizes[1]]]);
  const prize = await db.select().from(schema.transactions).where(and(eq(schema.transactions.userId, neuf.id), eq(schema.transactions.label, prizeLabel(lastWeek, 1))));
  assert.deepEqual(prize.map((t) => [t.type, t.amount, t.status]), [["gain", DEFAULT_SETTINGS.weeklyPrizes[0], "Validé"]]);
  // Les clips de la semaine écoulée ne gagnent rien cette semaine (aucun relevé depuis) : le direct ne change pas.
  assert.deepEqual(await top(), [["Clip Neuf", 4_800], ["Vieille Vidéo", 400]]);
});

test("dernier relevé avant une date : mêmes lignes que l'ancienne requête DISTINCT ON, autour des bornes de semaine", async () => {
  const db = await getDb();
  // Ancienne lecture (jusqu'à la migration 0021) : tout l'historique des clips validés trié, le premier relevé de chaque clip.
  const legacy = async (bound: number) => (await db.selectDistinctOn([V.publicationId], { publicationId: V.publicationId, views: V.views, at: V.recordedAt })
    .from(V).innerJoin(P, eq(P.id, V.publicationId)).where(and(eq(P.status, "Validée"), lt(V.recordedAt, new Date(bound)))).orderBy(V.publicationId, desc(V.recordedAt)))
    .map((r) => ({ publicationId: r.publicationId, views: r.views, at: r.at.getTime() }));
  const sorted = <R extends { publicationId: string }>(rows: R[]) => [...rows].sort((a, b) => a.publicationId.localeCompare(b.publicationId));

  // 60 clips (validés, en attente, refusés), relevés pseudo-aléatoires sur cinq semaines (un par jour UTC au plus), dont des
  // relevés juste avant, à et juste après le début de chaque semaine (lundi 00:00 à Alger, dimanche 23:00 UTC).
  const clipper = await addUser(db, "clipper"), campaign = await addCampaign(db);
  let seed = 20261201;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const thisWeek = weekStart(Date.now()), starts = [0, 1, 2, 3, 4].map((k) => thisWeek - k * 7 * DAY);
  const statuses = ["Validée", "Validée", "Validée", "En attente", "Refusée"] as const;
  const rows: (typeof V.$inferInsert)[] = [];
  for (let i = 0; i < 60; i++) {
    const p = await addPublication(db, clipper.id, campaign.id, { status: statuses[i % statuses.length] });
    const times = new Set<number>();
    for (const s of starts) for (const t of [s - 1, s, s + 1, s + 30 * 60_000]) if (random() < 0.3) times.add(t);
    for (let k = 0; k < 10; k++) times.add(thisWeek - Math.floor(random() * 35 * DAY));
    const byDay = new Map<string, number>();
    for (const t of [...times].filter((t) => t < Date.now()).sort((a, b) => a - b)) byDay.set(utcDay(t), t);
    for (const [day, t] of byDay) rows.push({ publicationId: p.id, day, views: Math.floor(random() * 100_000), recordedAt: new Date(t) });
  }
  await db.insert(V).values(rows);

  const bounds = [...starts.flatMap((s) => [s - 1, s, s + 1, s + 7 * DAY]), Date.now(), thisWeek + 30 * DAY, 0];
  for (const bound of bounds) {
    const expected = sorted(await legacy(bound));
    assert.deepEqual(sorted(await lastReadingsBefore(db, bound)), expected, `borne ${new Date(bound).toISOString()}`);
  }
  assert.ok((await legacy(Date.now())).length >= 36, "les clips validés relevés sont bien comparés");
});
