// Relevé des vues pour une crontab système (hors Vercel), toutes les 6 heures :
//   0 */6 * * *  cd /chemin/vers/clipboost && npm run cron:views >> /var/log/clipboost-views.log 2>&1
// Même relevé que GET /api/cron/views (lib/server/services/tracking.ts), avec la clôture des semaines terminées du
// classement hebdomadaire, sur la base de DATABASE_URL (PGlite sans elle :
// arrêtez alors `npm run dev`, PGlite n'accepte qu'un processus à la fois).
// Le mode simulé (plateformes sans clés d'API) n'est permis qu'avec NODE_ENV=development ou test : lancé sans NODE_ENV,
// comme depuis une crontab, le script ne relève que les plateformes configurées (lib/server/simulation.ts).
import { trackViews } from "../lib/server/services/tracking";

try {
  const s = await trackViews("script");
  console.log(`${s.at} : ${s.updated}/${s.total} clips relevés (${s.simulated} en mode simulé), ${s.failed} en erreur${s.unconfigured ? ` (dont ${s.unconfigured} faute de clés d'API)` : ""}.`);
  if (s.closedWeeks.length) console.log(`Classement clôturé : ${s.closedWeeks.join(", ")}.`);
  process.exit(0);
} catch (err) {
  console.error("Relevé des vues impossible :", err);
  process.exit(1);
}
