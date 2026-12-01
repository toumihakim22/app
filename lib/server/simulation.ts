// Modes simulés du serveur : plateformes sociales sans clés d'API (lib/server/platforms.ts : vérification des comptes et
// relevé des vues) et paiement en ligne sans clé Chargily (services/payments.ts : page de paiement simulée).
// Ils ne sont permis qu'en développement (`next dev` fixe NODE_ENV à « development ») et dans les tests (NODE_ENV
// « test »), et jamais sur un déploiement Vercel de production (VERCEL_ENV « production »), quel que soit NODE_ENV.
// Partout ailleurs (`next start`, build de production, script lancé sans NODE_ENV depuis une crontab…), ils sont
// refusés : aucune vérification accordée, aucune vue inventée, aucun paiement simulé. Aucune variable d'environnement ne
// permet de les activer en production. La version autonome (web/offline) a ses propres simulations, dans le navigateur.

export const simulationAllowed = () =>
  (process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test") && process.env.VERCEL_ENV !== "production";
