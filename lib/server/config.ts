// Configuration de production. Sans elle, le site tournerait sans pouvoir envoyer les codes email (inscription et mot de
// passe oublié impossibles) ni relever les vues (clips jamais payés). Elle est donc vérifiée deux fois :
// - au démarrage de chaque instance du serveur (instrumentation.ts) : une instance mal configurée refuse de démarrer ;
// - sur Vercel, dès la construction d'un déploiement de production (next.config.ts) : il échoue, l'ancienne version
//   reste en ligne.
// Aucune dépendance au serveur : ce module est aussi lu par next.config.ts.

type Env = Record<string, string | undefined>;

/** Expéditeur accepté par Resend : « Nom <adresse@domaine> » ou « adresse@domaine ». */
const SENDER = /^(?:[^<>@\r\n]+<[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)$/;
/** Adresse email simple (destinataires des alertes, ALERT_EMAIL). */
const ADDRESS = /^[^\s<>@,]+@[^\s<>@,]+\.[^\s<>@,]+$/;

/** Problèmes qui empêchent la production de fonctionner (liste vide : configuration valide). */
export function productionConfigErrors(env: Env = process.env): string[] {
  const errors: string[] = [];
  if (!env.DATABASE_URL) errors.push("DATABASE_URL manquante : adresse de la base PostgreSQL.");
  if (!env.RESEND_API_KEY) errors.push("RESEND_API_KEY manquante : clé de l'API Resend, sans laquelle aucun code email (inscription, mot de passe oublié) n'est envoyé.");
  else if (!/^re_[\w-]+$/.test(env.RESEND_API_KEY)) errors.push("RESEND_API_KEY invalide : une clé Resend commence par « re_ », sans espace ni guillemet.");
  if (!env.EMAIL_FROM) errors.push("EMAIL_FROM manquante : expéditeur des emails, par exemple « ClipBoost <no-reply@votre-domaine> », sur un domaine vérifié chez Resend.");
  else if (!SENDER.test(env.EMAIL_FROM)) errors.push("EMAIL_FROM invalide : « Nom <adresse@domaine> » ou « adresse@domaine ».");
  if (!env.CRON_SECRET || env.CRON_SECRET.length < 16) errors.push("CRON_SECRET manquante ou trop courte (16 caractères au moins) : secret de la tâche planifiée qui relève les vues.");
  if (env.ALERT_EMAIL?.trim() && !env.ALERT_EMAIL.split(",").every((a) => ADDRESS.test(a.trim()))) {
    errors.push("ALERT_EMAIL invalide : une ou plusieurs adresses email séparées par des virgules (alertes des erreurs du serveur).");
  }
  if (env.APP_URL) {
    let origin = "";
    try {
      const url = new URL(env.APP_URL);
      if (url.protocol === "https:") origin = url.origin;
    } catch {
      // Adresse illisible : refusée ci-dessous.
    }
    if (origin !== env.APP_URL) errors.push("APP_URL invalide : adresse publique du site en https, sans chemin ni / final (par exemple https://clipboost.dz).");
  }
  // Déploiement de production sur Vercel avec la clé de test de Chargily : une agence pourrait se créditer avec une
  // carte de test, sans rien payer.
  if (env.VERCEL_ENV === "production" && env.CHARGILY_SECRET_KEY?.trim().startsWith("test_")) {
    errors.push("CHARGILY_SECRET_KEY est une clé de test (« test_sk_… ») : en production, une recharge serait créditée sans paiement réel. Utilisez la clé « live_sk_… ».");
  }
  return errors;
}

/** Avertissements sans blocage : configuration valable pour un serveur de test, risquée pour la vraie production. */
export function productionConfigWarnings(env: Env = process.env): string[] {
  const warnings: string[] = [];
  if (!env.ALERT_EMAIL?.trim()) warnings.push("ALERT_EMAIL absente : les erreurs du serveur ne sont envoyées à personne par email (vue d'ensemble de l'espace Admin et journaux seulement).");
  if (env.VERCEL_ENV !== "production" && env.CHARGILY_SECRET_KEY?.trim().startsWith("test_")) {
    warnings.push("CHARGILY_SECRET_KEY est une clé de test : les recharges en ligne sont créditées sans paiement réel. À remplacer par « live_sk_… » sur le site public.");
  }
  return warnings;
}

/** Erreur listant chaque problème si la configuration de production est invalide. */
export function assertProductionConfig(env: Env = process.env) {
  const errors = productionConfigErrors(env);
  if (errors.length) throw new Error(`Configuration de production invalide :\n- ${errors.join("\n- ")}`);
}
