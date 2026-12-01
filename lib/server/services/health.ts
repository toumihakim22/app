// État du service pour une surveillance extérieure (GET /api/health, appelée toutes les quelques minutes par un service de
// surveillance : UptimeRobot, Better Stack, cron-job.org…) : base de données joignable, relevé des vues à l'heure, envoi
// des emails sans échecs répétés. Réponse 503 dès qu'un contrôle échoue : le service de surveillance prévient l'équipe,
// y compris quand le serveur ou ses emails sont en panne (les alertes par email de lib/server/monitoring.ts ne partent
// alors plus). Route publique : aucun message d'erreur, aucune donnée personnelle.
import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "../db";
import { EMAIL_FAILURES, withTimeout } from "../monitoring";
import { eventsInWindow } from "../rate-limit";
import { TRACK_EVERY_HOURS, VIEWS_JOB } from "./tracking";

/** Relevé des vues en retard : aucun relevé commencé depuis TRACK_EVERY_HOURS + LATE_MARGIN_HOURS heures. */
export const LATE_MARGIN_HOURS = 2;
/** Emails en panne : au moins EMAIL_FAILING_AT échecs d'envoi dans la fenêtre de EMAIL_FAILURES (15 minutes). */
export const EMAIL_FAILING_AT = 3;
/** Délai de chaque contrôle : une base qui ne répond plus donne « down », pas une requête bloquée. */
const CHECK_TIMEOUT_MS = 3_000;

export type Health = {
  ok: boolean;
  /** Base PostgreSQL joignable. */
  database: "ok" | "down";
  /** Relevé des vues : à l'heure, en retard, jamais lancé (nouvelle installation), ou inconnu (base injoignable). */
  views: "ok" | "late" | "never" | "unknown";
  /** Envoi des emails : sans échecs répétés, en échec, ou inconnu (base injoignable). */
  email: "ok" | "failing" | "unknown";
  /** Début du dernier relevé des vues terminé. */
  lastViewsRunAt: string | null;
};

/** État du service. « never » (aucun relevé encore) n'est pas une panne : le premier passage de la tâche le corrige. */
export async function health(): Promise<Health> {
  const out: Health = { ok: false, database: "down", views: "unknown", email: "unknown", lastViewsRunAt: null };
  try {
    const db = await withTimeout(getDb(), CHECK_TIMEOUT_MS), J = schema.jobRuns;
    await withTimeout(db.execute(sql`select 1`), CHECK_TIMEOUT_MS);
    out.database = "ok";
    const [run] = await withTimeout(db.select({ lastRunAt: J.lastRunAt }).from(J).where(eq(J.name, VIEWS_JOB)), CHECK_TIMEOUT_MS);
    out.lastViewsRunAt = run?.lastRunAt.toISOString() ?? null;
    out.views = !run ? "never" : Date.now() - run.lastRunAt.getTime() > (TRACK_EVERY_HOURS + LATE_MARGIN_HOURS) * 3_600_000 ? "late" : "ok";
    const failures = await withTimeout(eventsInWindow(EMAIL_FAILURES.name, EMAIL_FAILURES.subject), CHECK_TIMEOUT_MS);
    out.email = failures >= EMAIL_FAILING_AT ? "failing" : "ok";
  } catch (err) {
    // Détail dans les journaux du serveur seulement ; la réponse dit ce qui n'a pas pu être vérifié.
    console.error("[health]", err instanceof Error ? err.message : err);
  }
  out.ok = out.database === "ok" && (out.views === "ok" || out.views === "never") && out.email === "ok";
  return out;
}
