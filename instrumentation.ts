// Démarrage du serveur : Next.js appelle register() une fois par instance, avant la première requête. Une instance de
// production dont la configuration est invalide (lib/server/config.ts : base, Resend, expéditeur, secret de la tâche
// planifiée…) refuse de démarrer au lieu de servir un site qui ne peut ni envoyer les codes email ni relever les vues.
// La construction (next build) n'est pas concernée : les variables de production n'y sont pas toujours définies.
import type { Instrumentation } from "next";

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "production" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { assertProductionConfig, productionConfigWarnings } = await import("./lib/server/config");
  for (const warning of productionConfigWarnings()) console.warn(`[config] ${warning}`);
  try {
    assertProductionConfig();
  } catch (err) {
    console.error(`[config] ${(err as Error).message}\nLe serveur ne démarre pas.`);
    // Arrêt du processus : l'hébergeur voit un démarrage en échec au lieu d'un serveur qui répond 500 à tout.
    process.exit(1);
  }
}

/**
 * Erreur qu'aucune route n'a rattrapée (rendu d'une page, route sans l'enveloppe route() de lib/server/http.ts) : suivie
 * comme les autres (lib/server/monitoring.ts). Nommée par le modèle de sa route (« /api/x/[id] »), jamais par l'adresse
 * demandée, qui peut contenir des paramètres. Côté serveur Node.js seulement (le suivi écrit en base).
 */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  // Import dans le bloc conditionnel : Next.js remplace NEXT_RUNTIME à la compilation, et la version edge de ce fichier
  // (compilée par next dev) ne doit pas contenir le suivi, qui dépend de modules de Node.js (pg, fs).
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { captureError } = await import("./lib/server/monitoring");
    await captureError(`${request.method} ${context.routePath}`, err);
  }
};
