// Relevé des vues pour une crontab système (hors Vercel), lancé toutes les heures : le relevé n'a lieu que toutes les
// 6 heures (dernier relevé terminé il y a 6 heures), et un passage manqué ou en échec est rattrapé l'heure suivante.
//   17 * * * *  cd /chemin/vers/clipboost && npm run cron:views >> /var/log/clipboost-views.log 2>&1
// Même relevé que GET /api/cron/views (runViewsJob, lib/server/services/tracking.ts) : un seul à la fois avec la tâche
// planifiée et le bouton de l'équipe (verrou partagé), avec la clôture des semaines terminées du classement hebdomadaire,
// sur la base de DATABASE_URL (PGlite sans elle : arrêtez alors `npm run dev`, PGlite n'accepte qu'un processus à la fois).
// `npm run cron:views -- --force` relève tout de suite, sans attendre les 6 heures.
// Le mode simulé (plateformes sans clés d'API) n'est permis qu'avec NODE_ENV=development ou test : lancé sans NODE_ENV,
// comme depuis une crontab, le script ne relève que les plateformes configurées (lib/server/simulation.ts).
import { runViewsJob } from "../lib/server/services/tracking";

try {
  const s = await runViewsJob("script", { force: process.argv.includes("--force") });
  if ("skipped" in s) {
    console.log(s.skipped === "running"
      ? "Un relevé est déjà en cours : rien à faire."
      : `Dernier relevé le ${s.lastRunAt} : le suivant est dû à partir du ${s.dueAt} (--force pour relever tout de suite).`);
    process.exit(0);
  }
  console.log(`${s.at} : ${s.updated}/${s.total} clips relevés (${s.simulated} en mode simulé), ${s.failed} en erreur${s.unconfigured ? ` (dont ${s.unconfigured} faute de clés d'API ou d'API branchée)` : ""}${s.deferred ? `, ${s.deferred} reportés au relevé suivant faute de temps` : ""}.`);
  if (s.closedWeeks.length) console.log(`Classement clôturé : ${s.closedWeeks.join(", ")}.`);
  process.exit(0);
} catch (err) {
  console.error("Relevé des vues impossible :", err);
  process.exit(1);
}
