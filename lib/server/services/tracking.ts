// Relevé automatique des vues, toutes les 6 heures : Vercel Cron (GET /api/cron/views, vercel.json), ou une crontab
// système (npm run cron:views, scripts/track-views.mts), ou le bouton « Relever les vues maintenant » de la modération
// (POST /api/admin/track-views). Chaque clip suivi est lu par l'API officielle de sa plateforme (lib/server/platforms.ts) ;
// une plateforme sans ses clés, ou sans API branchée (TikTok), est en mode simulé (simulatedStats, lib/server/rules.ts) en
// développement et dans les tests seulement : ailleurs, ses clips ne sont pas relevés (aucune vue inventée, rien n'est payé).
// Facebook, même avec ses clés, n'a pas d'API des vues : ses clips sont relevés à la main par l'équipe. Le relevé passe par
// recordViews (services/clips.ts) : historique du jour, score de risque, paiement des vues supplémentaires.
// La dernière exécution de chaque tâche est gardée dans job_runs (relevé des vues : « views »). Chaque relevé clôture
// aussi les semaines terminées du classement hebdomadaire (closeDueWeeks, services/leaderboard.ts).
// Les trois déclencheurs passent par runViewsJob : un seul relevé à la fois sur toutes les instances (verrou job_leases),
// et une tâche planifiée appelée plus souvent (toutes les heures, pour rattraper un passage manqué, ou en double) ne
// relève que lorsque le dernier relevé a 6 heures. Rejouer un relevé ne paie rien de plus : chaque relevé paie la
// différence entre les vues payables et ce qui a déjà été versé (recordViews), une semaine du classement n'est clôturée
// qu'une fois (closeWeek). Une API en erreur, un relevé non enregistré ou une clôture en échec sont suivis comme les autres
// erreurs du serveur (captureError, lib/server/monitoring.ts).
import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { getDb, schema } from "../db";
import { ApiError } from "../http";
import { captureError } from "../monitoring";
import { fetchClipsStats, platformConfigured, PlatformNotConfigured, platformsWithoutApi, platformsWithoutKeys, platformsWithoutStats, STATS_GROUPED, YOUTUBE_IDS_PER_CALL } from "../platforms";
import { simulatedStats } from "../rules";
import { simulationAllowed } from "../simulation";
import { getSettings } from "../settings";
import { recordViews } from "./clips";
import { closeDueWeeks } from "./leaderboard";
import { BRAND_NAME } from "../../brand";

/** Nom de la tâche du relevé des vues dans job_runs, et intervalle entre deux relevés (heures). */
export const VIEWS_JOB = "views";
export const TRACK_EVERY_HOURS = 6;
/**
 * Marge sur l'intervalle : une tâche planifiée qui arrive un peu en avance (décalage du planificateur) n'attend pas le
 * passage suivant. Le relevé est dû 6 heures moins cette marge après le début du dernier relevé terminé.
 */
export const DUE_MARGIN_MS = 15 * 60_000;
/**
 * Temps de lecture d'un relevé : passé ce délai, aucun nouveau lot de clips n'est lu, pour que le relevé se termine
 * (bilan enregistré, classement clôturé) avant la durée maximale de la fonction (maxDuration des routes : 300 s, le
 * maximum de l'offre Hobby de Vercel). Les clips restants sont lus en premier au relevé suivant (`deferred`).
 */
export const READ_BUDGET_MS = 200_000;
/** Durée du verrou d'un relevé : plus que sa plus longue exécution possible (lecture, dernier lot, clôture du classement). */
export const LEASE_MS = 10 * 60_000;
/** Bouton de l'équipe pendant un relevé en cours (verrou pris) : réponse 409. */
export const VIEWS_RUNNING = "Un relevé des vues est déjà en cours. Réessayez dans quelques minutes.";

/** Origine d'un relevé : tâche planifiée (Vercel Cron), script (crontab), bouton de l'admin ; « auto » : version autonome. */
export type TrackTrigger = "cron" | "script" | "admin" | "auto";
/**
 * Bilan d'un relevé : clips suivis, relevés enregistrés (dont simulés), clips passés (API en erreur, vidéo introuvable,
 * plateforme sans clés d'API hors développement), dont `unconfigured` : clips passés faute de clés d'API ou d'API des vues
 * (Facebook) ; `deferred` : clips pas lus faute de temps (READ_BUDGET_MS), lus en premier au relevé suivant.
 */
export type TrackSummary = { by: TrackTrigger; total: number; updated: number; simulated: number; failed: number; unconfigured: number; deferred: number };
/** Relevé terminé : bilan, heure du relevé et semaines du classement clôturées. */
export type TrackResult = TrackSummary & { at: string; closedWeeks: string[] };
/**
 * Relevé écarté par runViewsJob : un autre relevé est en cours (`running`), ou le dernier relevé terminé est trop récent
 * (`not_due`, tâche planifiée seulement : il est dû à partir de `dueAt`).
 */
export type TrackSkip = { by: TrackTrigger; skipped: "running" } | { by: TrackTrigger; skipped: "not_due"; lastRunAt: string; dueAt: string };

/** Dernière exécution d'une tâche planifiée, null si elle n'a jamais tourné. */
export async function lastJobRun(name: string) {
  const db = await getDb();
  const [row] = await db.select().from(schema.jobRuns).where(eq(schema.jobRuns.name, name));
  return row ?? null;
}

/** Enregistre l'exécution d'une tâche planifiée (date et bilan). */
export async function saveJobRun(name: string, summary: Record<string, unknown>, at = new Date()) {
  const db = await getDb();
  await db.insert(schema.jobRuns).values({ name, lastRunAt: at, summary }).onConflictDoUpdate({ target: schema.jobRuns.name, set: { lastRunAt: at, summary } });
}

export type Lease = { name: string; owner: string };

/**
 * Prend le verrou d'une tâche pour `ms` millisecondes, sur toutes les instances (table job_leases, heure de la base) :
 * null s'il est déjà pris et pas encore expiré. Un verrou expiré (exécution interrompue) est repris. L'insertion ou la
 * reprise est une seule requête : de deux demandes simultanées, une seule obtient le verrou.
 */
export async function acquireLease(name: string, ms: number): Promise<Lease | null> {
  const db = await getDb(), L = schema.jobLeases, owner = randomUUID();
  const [row] = await db.insert(L)
    .values({ name, owner, lockedUntil: sql`now() + ${ms}::integer * interval '1 millisecond'` })
    .onConflictDoUpdate({ target: L.name, set: { owner, lockedUntil: sql`excluded.locked_until` }, setWhere: sql`${L.lockedUntil} <= now()` })
    .returning({ owner: L.owner });
  return row?.owner === owner ? { name, owner } : null;
}

/** Rend le verrou, s'il est toujours à cette exécution (un verrou expiré puis repris par une autre n'est pas touché). */
export async function releaseLease(lease: Lease) {
  const db = await getDb(), L = schema.jobLeases;
  await db.delete(L).where(and(eq(L.name, lease.name), eq(L.owner, lease.owner)));
}

/** Plateformes sans leurs clés d'API (ou sans API) dont les vues sont simulées : développement et tests seulement (montré dans la modération). */
export const simulatedPlatforms = () => (simulationAllowed() ? platformsWithoutKeys() : []);
/** Plateformes sans leurs clés d'API hors développement : ni vérification des comptes ni relevé des vues (montré dans la modération). */
export const unconfiguredPlatforms = () => (simulationAllowed() ? [] : platformsWithoutKeys().filter((p) => !platformsWithoutApi().includes(p)));
/** Plateformes sans API branchée (TikTok) hors développement : aucune clé à ajouter, ni vérification ni relevé (montré dans la modération). */
export const unavailablePlatforms = () => (simulationAllowed() ? [] : platformsWithoutApi());
/** Plateformes avec leurs clés dont l'API ne donne pas les vues (Facebook) : vues relevées à la main (montré dans la modération). */
export const manualViewsPlatforms = () => platformsWithoutStats();

/**
 * Clips suivis : en attente, ou validés depuis moins de earningDays (ils rapportent encore), dont la campagne est active
 * ou en pause (une campagne terminée ne paie plus, ses clips en attente ne peuvent plus qu'être refusés).
 * Avec le compte vérifié du clipper sur la plateforme du clip (Instagram : la Business Discovery passe par ce compte).
 * Les doublons de vidéo (duplicateOf) ne sont pas suivis : ils ne sont ni validés ni payés.
 * Les clips jamais relevés d'abord, puis du plus ancien relevé au plus récent : un relevé interrompu faute de temps
 * (READ_BUDGET_MS) reprend au suivant par les clips qu'il n'a pas lus.
 */
async function trackedClips() {
  const db = await getDb();
  const settings = await getSettings();
  const P = schema.publications, C = schema.campaigns, S = schema.socialAccounts;
  const since = new Date(Date.now() - settings.earningDays * 86_400_000);
  return db.select({ id: P.id, platform: P.platform, url: P.url, views: P.views, likes: P.likes, checkedAt: P.checkedAt, createdAt: P.createdAt, handle: S.handle })
    .from(P)
    .innerJoin(C, eq(C.id, P.campaignId))
    .leftJoin(S, and(eq(S.userId, P.userId), eq(S.platform, P.platform), eq(S.status, "verified")))
    .where(and(inArray(C.status, ["Active", "En pause"]), isNull(P.duplicateOf), or(eq(P.status, "En attente"), and(eq(P.status, "Validée"), gt(P.approvedAt, since)))))
    .orderBy(sql`${P.checkedAt} asc nulls first`, P.id);
}

type Tracked = Awaited<ReturnType<typeof trackedClips>>[number];
/** Lecture d'un clip : vues et likes (simulés en développement et dans les tests), null (vidéo introuvable ou API en erreur), ou "unconfigured". */
type Reading = { views: number; likes: number | null; simulated: boolean } | null | "unconfigured";

/**
 * Paquets de lecture d'un relevé, dans l'ordre des clips (le paquet prend la place de son premier clip) : quand la
 * plateforme a ses clés, les clips YouTube par paquets de YOUTUBE_IDS_PER_CALL (un appel à videos.list, une unité de
 * quota, par paquet) et les clips Instagram d'un même compte vérifié ensemble (une Business Discovery) ; les autres clips
 * un par un (lecture simulée, plateforme sans clés ou sans API, compte inconnu : aucun appel à économiser).
 */
function readingUnits(clips: Tracked[]): Tracked[][] {
  const units: Tracked[][] = [], open = new Map<string, Tracked[]>();
  for (const p of clips) {
    const grouped = STATS_GROUPED.includes(p.platform) && platformConfigured(p.platform) && (p.platform !== "Instagram" || !!p.handle);
    if (!grouped) {
      units.push([p]);
      continue;
    }
    const key = p.platform === "Instagram" ? `Instagram:${p.handle}` : p.platform;
    let unit = open.get(key);
    if (!unit || (p.platform === "YouTube" && unit.length >= YOUTUBE_IDS_PER_CALL)) {
      unit = [];
      open.set(key, unit);
      units.push(unit);
    }
    unit.push(p);
  }
  return units;
}

/**
 * Lecture d'un paquet de clips d'une même plateforme : par son API, en un appel (fetchClipsStats), ou simulée
 * (développement et tests) ; null pour une vidéo introuvable (rien n'est inventé). Une API en erreur rend null pour chaque
 * clip du paquet et est suivie pour chacun (lib/server/monitoring.ts) ; une plateforme sans clés, ou sans API des vues
 * (PlatformNotConfigured, StatsUnavailable), rend "unconfigured" pour chacun.
 */
async function readUnit(unit: Tracked[], now: number): Promise<Reading[]> {
  const { platform, handle } = unit[0];
  try {
    const stats = await fetchClipsStats(platform, unit.map((p) => p.url), { handle });
    return unit.map((p, i) => {
      const s = stats[i];
      if (s.status === "found") return { views: s.views, likes: s.likes, simulated: false };
      if (s.status === "not_found") return null;
      const hours = (at: number) => (at - p.createdAt.getTime()) / 3_600_000;
      return { ...simulatedStats(p.id, hours(now), { views: p.views, likes: p.likes, lastAgeHours: p.checkedAt ? hours(p.checkedAt.getTime()) : null }), simulated: true };
    });
  } catch (err) {
    if (err instanceof PlatformNotConfigured) return unit.map(() => "unconfigured" as const);
    const message = err instanceof Error ? err.message : String(err);
    await Promise.all(unit.map((p) => captureError(`relevé des vues (${platform})`, new Error(`Clip ${p.id} : ${message}`))));
    return unit.map(() => null);
  }
}

/**
 * Relève les vues (et les likes) de chaque clip suivi. Les API sont interrogées par paquets (readingUnits : jusqu'à 50
 * clips YouTube par appel, les clips Instagram d'un même compte en un appel), 4 paquets à la fois ; chaque relevé est
 * ensuite enregistré dans sa propre transaction (recordViews). Un clip dont l'API échoue ou dont la vidéo est
 * introuvable est passé pour ce tour (compté dans `failed` ; une API en erreur est suivie par lib/server/monitoring.ts :
 * journaux, vue d'ensemble de l'espace Admin, alerte) : aucune vue inventée.
 * Un clip d'une plateforme sans clés d'API hors développement est passé aussi (TikTok compris, compté dans `failed` et
 * `unconfigured`, signalé une seule fois par plateforme dans les journaux) : rien n'est enregistré ni payé. De même pour
 * un clip d'une plateforme dont l'API ne donne pas les vues (Facebook, StatsUnavailable), même avec ses clés.
 * Passé `budgetMs` (READ_BUDGET_MS), aucun nouveau lot de paquets n'est lu (au moins un l'est) : les clips restants sont
 * comptés dans `deferred` et lus en premier au relevé suivant.
 * Ensuite, les semaines terminées du classement sont clôturées (`closedWeeks`).
 * Sans verrou ni contrôle de l'intervalle : les déclencheurs passent par runViewsJob.
 */
export async function trackViews(by: TrackTrigger, { budgetMs = READ_BUDGET_MS } = {}): Promise<TrackResult> {
  const clips = await trackedClips();
  const now = new Date();
  const summary: TrackSummary = { by, total: clips.length, updated: 0, simulated: 0, failed: 0, unconfigured: 0, deferred: 0 };
  const units = readingUnits(clips);
  let read = 0;
  for (let i = 0; i < units.length; i += 4) {
    if (i > 0 && Date.now() - now.getTime() >= budgetMs) {
      summary.deferred = clips.length - read;
      console.warn(`[${BRAND_NAME}] Relevé des vues arrêté faute de temps : ${summary.deferred} clips seront lus en premier au relevé suivant.`);
      break;
    }
    const batch = units.slice(i, i + 4);
    const readings = (await Promise.all(batch.map((unit) => readUnit(unit, now.getTime())))).flat();
    const batchClips = batch.flat();
    read += batchClips.length;
    for (const [j, reading] of readings.entries()) {
      if (!reading || reading === "unconfigured") {
        summary.failed++;
        if (reading === "unconfigured") summary.unconfigured++;
        continue;
      }
      try {
        await recordViews(batchClips[j].id, reading.views, reading.likes, { auto: true });
        summary.updated++;
        if (reading.simulated) summary.simulated++;
      } catch (err) {
        // Clip supprimé entre-temps (campagne supprimée, 404) : passé. Une autre erreur est suivie.
        summary.failed++;
        if (err instanceof ApiError) console.warn(`[${BRAND_NAME}] Relevé des vues du clip ${batchClips[j].id} non enregistré : ${err.message}`);
        else await captureError("relevé des vues (enregistrement)", err);
      }
    }
  }
  await saveJobRun(VIEWS_JOB, summary, now);
  // Classement : semaines terminées clôturées après le relevé (primes du top 10). Une erreur ne fait pas échouer le relevé :
  // la semaine reste à clôturer au relevé suivant.
  let closedWeeks: string[] = [];
  try {
    closedWeeks = await closeDueWeeks(now.getTime());
  } catch (err) {
    await captureError("clôture du classement hebdomadaire", err);
  }
  return { ...summary, at: now.toISOString(), closedWeeks };
}

/**
 * Relevé des vues lancé par la tâche planifiée, la crontab ou le bouton de l'équipe : verrou pris pour LEASE_MS (un seul
 * relevé à la fois sur toutes les instances, sinon `skipped: "running"`), puis, sauf `force` (bouton de l'équipe, script
 * avec --force), relevé seulement s'il est dû : aucun relevé terminé, ou le dernier a commencé il y a au moins
 * TRACK_EVERY_HOURS heures moins DUE_MARGIN_MS (sinon `skipped: "not_due"`). Un relevé en échec ne compte pas : le
 * passage suivant de la tâche planifiée le refait. Le verrou est rendu à la fin, même en cas d'erreur.
 */
export async function runViewsJob(by: TrackTrigger, { force = false } = {}): Promise<TrackResult | TrackSkip> {
  const lease = await acquireLease(VIEWS_JOB, LEASE_MS);
  if (!lease) return { by, skipped: "running" };
  try {
    if (!force) {
      const last = await lastJobRun(VIEWS_JOB);
      const dueAt = last ? last.lastRunAt.getTime() + TRACK_EVERY_HOURS * 3_600_000 - DUE_MARGIN_MS : 0;
      if (last && Date.now() < dueAt) return { by, skipped: "not_due", lastRunAt: last.lastRunAt.toISOString(), dueAt: new Date(dueAt).toISOString() };
    }
    return await trackViews(by);
  } finally {
    await releaseLease(lease).catch((err: unknown) => console.error(`[${BRAND_NAME}] Verrou du relevé des vues non rendu (il expirera de lui-même) : ${err instanceof Error ? err.message : String(err)}`));
  }
}
