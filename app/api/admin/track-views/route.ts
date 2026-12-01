import { ApiError, route, json } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rate-limit";
import { requireUser } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { logActivity } from "@/lib/server/events";
import { runViewsJob, VIEWS_RUNNING } from "@/lib/server/services/tracking";
import { viewsTrackedText } from "@/lib/server/rules";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Bouton « Relever les vues maintenant » de la modération : même relevé que la tâche planifiée, tout de suite (sans
 * attendre les 6 heures), bilan renvoyé. Pendant un relevé en cours (tâche planifiée, autre membre de l'équipe) : 409.
 */
export const POST = route(async () => {
  const admin = await requireUser("admin");
  // Chaque relevé interroge les API des plateformes pour tous les clips suivis (quotas) : 5 par quart d'heure.
  await rateLimit("trackViews", admin.id);
  const run = await runViewsJob("admin", { force: true });
  if ("skipped" in run) throw new ApiError(409, VIEWS_RUNNING);
  await logActivity(await getDb(), "📈", viewsTrackedText(admin.name, run.updated, run.failed));
  return json({ ok: true, ...run });
});
