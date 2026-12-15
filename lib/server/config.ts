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

/** Déploiement preview ou development de Vercel (le staging en est un) : ni la production, ni un serveur hors de Vercel. */
const onVercelPreview = (env: Env) => env.VERCEL_ENV === "preview" || env.VERCEL_ENV === "development";

/**
 * Boîte unique du staging (EMAIL_REDIRECT_TO) : reçoit tous les emails du site à la place de leurs destinataires, qui
 * sont rappelés dans l'objet (lib/server/email.ts). Indispensable avec l'expéditeur de test de Resend
 * (onboarding@resend.dev), qui n'envoie qu'à l'adresse du compte Resend, et pratique pour tester plusieurs comptes avec
 * une seule boîte. Seulement sur un déploiement de test de Vercel (le staging) ou en développement ; en production,
 * null : chaque email part à son destinataire (et le serveur refuse de démarrer, voir productionConfigErrors).
 */
export function emailRedirect(env: Env = process.env): string | null {
  const to = env.EMAIL_REDIRECT_TO?.trim();
  if (!to || !ADDRESS.test(to) || env.VERCEL_ENV === "production") return null;
  if (!onVercelPreview(env) && env.NODE_ENV === "production") return null;
  return to;
}

/**
 * Double authentification de l'équipe facultative (ADMIN_2FA_OPTIONAL=1), pour le staging : un compte de l'équipe qui ne
 * l'a pas activée se connecte avec son seul mot de passe, sans clé proposée ; un compte qui l'a activée donne toujours
 * son code (lib/server/auth.ts, secondFactorRequired). Seulement sur un déploiement de test de Vercel (le staging) ou en
 * développement et dans les tests ; en production, false : elle reste obligatoire (et le serveur refuse de démarrer,
 * voir productionConfigErrors).
 */
export function adminTwoFactorOptional(env: Env = process.env): boolean {
  if (env.ADMIN_2FA_OPTIONAL?.trim() !== "1" || env.VERCEL_ENV === "production") return false;
  return onVercelPreview(env) || env.NODE_ENV === "development" || env.NODE_ENV === "test";
}

/** Problèmes qui empêchent la production de fonctionner (liste vide : configuration valide). */
export function productionConfigErrors(env: Env = process.env): string[] {
  const errors: string[] = [];
  if (!env.DATABASE_URL) errors.push("DATABASE_URL manquante : adresse de la base PostgreSQL.");
  if (!env.RESEND_API_KEY) errors.push("RESEND_API_KEY manquante : clé de l'API Resend, sans laquelle aucun code email (inscription, mot de passe oublié) n'est envoyé.");
  else if (!/^re_[\w-]+$/.test(env.RESEND_API_KEY)) errors.push("RESEND_API_KEY invalide : une clé Resend commence par « re_ », sans espace ni guillemet.");
  if (!env.EMAIL_FROM) errors.push("EMAIL_FROM manquante : expéditeur des emails, par exemple « LOOP <no-reply@votre-domaine> », sur un domaine vérifié chez Resend.");
  else if (!SENDER.test(env.EMAIL_FROM)) errors.push("EMAIL_FROM invalide : « Nom <adresse@domaine> » ou « adresse@domaine ».");
  // Boîte unique du staging : jamais en production, où chaque email (codes, alertes) doit partir à son destinataire.
  if (env.EMAIL_REDIRECT_TO?.trim()) {
    if (!onVercelPreview(env)) errors.push("EMAIL_REDIRECT_TO est réservée au staging : en production, chaque email doit partir à son destinataire. Supprimez cette variable.");
    else if (!ADDRESS.test(env.EMAIL_REDIRECT_TO.trim())) errors.push("EMAIL_REDIRECT_TO invalide : une seule adresse email, la boîte qui reçoit tous les emails du staging.");
  }
  // Double authentification de l'équipe facultative : jamais en production, où elle reste obligatoire.
  const optional2fa = env.ADMIN_2FA_OPTIONAL?.trim();
  if (optional2fa) {
    if (!onVercelPreview(env)) errors.push("ADMIN_2FA_OPTIONAL est réservée au staging : en production, la double authentification de l'équipe reste obligatoire. Supprimez cette variable.");
    else if (optional2fa !== "1" && optional2fa !== "0") errors.push("ADMIN_2FA_OPTIONAL invalide : 1 (double authentification de l'équipe facultative sur le staging) ou 0 (obligatoire).");
  }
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
  // Clé de test de Chargily : une agence pourrait se créditer avec une carte de test, sans rien payer. Ces contrôles ne
  // tournent qu'au démarrage d'un serveur de production (instrumentation.ts) et au build de production de Vercel. Sur
  // Vercel, seuls les déploiements preview et development (dont le staging) gardent la clé de test ; hors de Vercel
  // (VERCEL_ENV absent), un serveur de production est la production : la clé de test y est refusée aussi (audit du
  // 14 décembre : avant, seul VERCEL_ENV=production la refusait).
  if (!onVercelPreview(env) && env.CHARGILY_SECRET_KEY?.trim().startsWith("test_")) {
    errors.push("CHARGILY_SECRET_KEY est une clé de test (« test_sk_… ») : en production, une recharge serait créditée sans paiement réel. Utilisez la clé « live_sk_… ».");
  }
  // Clé des codes envoyés par email (lib/server/codes.ts) : facultative (vide : dérivée de CRON_SECRET), longue si donnée.
  if (env.CODE_SECRET?.trim() && env.CODE_SECRET.trim().length < 32) {
    errors.push("CODE_SECRET trop courte (32 caractères au moins) : clé des codes envoyés par email. Supprimez-la pour utiliser une clé dérivée de CRON_SECRET.");
  }
  // Proxys de confiance devant le serveur hors de Vercel (lib/server/http.ts, clientIp) : un nombre de 1 à 5.
  if (env.TRUSTED_PROXY_HOPS?.trim() && !/^[1-5]$/.test(env.TRUSTED_PROXY_HOPS.trim())) {
    errors.push("TRUSTED_PROXY_HOPS invalide : nombre de proxys de confiance devant le serveur, de 1 à 5 (1 si absente).");
  }
  return errors;
}

/** Avertissements sans blocage : configuration valable pour un serveur de test, risquée pour la vraie production. */
export function productionConfigWarnings(env: Env = process.env): string[] {
  const warnings: string[] = [];
  if (!env.ALERT_EMAIL?.trim()) warnings.push("ALERT_EMAIL absente : les erreurs du serveur ne sont envoyées à personne par email (vue d'ensemble de l'espace Admin et journaux seulement).");
  if (onVercelPreview(env) && env.CHARGILY_SECRET_KEY?.trim().startsWith("test_")) {
    warnings.push("CHARGILY_SECRET_KEY est une clé de test : les recharges en ligne sont créditées sans paiement réel. À remplacer par « live_sk_… » sur le site public.");
  }
  if (onVercelPreview(env) && emailRedirect(env)) warnings.push("EMAIL_REDIRECT_TO : tous les emails partent vers une seule boîte (staging), pas à leurs destinataires.");
  if (onVercelPreview(env) && adminTwoFactorOptional(env)) {
    warnings.push("ADMIN_2FA_OPTIONAL : double authentification de l'équipe facultative (staging) ; un compte de l'équipe qui ne l'a pas activée n'est protégé que par son mot de passe.");
  }
  return warnings;
}

/** Erreur listant chaque problème si la configuration de production est invalide. */
export function assertProductionConfig(env: Env = process.env) {
  const errors = productionConfigErrors(env);
  if (errors.length) throw new Error(`Configuration de production invalide :\n- ${errors.join("\n- ")}`);
}
