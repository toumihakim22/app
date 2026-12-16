// Données d'exemple uniquement : examen des profils des clippers d'exemple (lib/server/clipper-review.ts), partagé par
// scripts/seed.mts et la version autonome (web/offline/seed.ts). Yacine est vérifié, l'examen d'Amira est en cours et
// l'équipe demande des informations à Lina ; les autres clippers attendent leur examen. Aucun ne voit son activité limitée.
import type { ClipperDecision } from "./clipper-review";

/** Ce que l'équipe demande à Lina pour vérifier son profil. */
export const DEMO_CLIPPER_INFO = "Envoyez une capture d'écran des statistiques de votre compte TikTok @lina.lol (onglet « Analyses »), pour confirmer votre audience.";

/** Décisions d'exemple : clipper (adresse email), il y a combien de jours, statut donné, message. */
export const DEMO_CLIPPER_REVIEWS: { email: string; days: number; status: ClipperDecision; message: string | null }[] = [
  { email: "yacine@loop.demo", days: 150, status: "verified", message: null },
  { email: "amira@loop.demo", days: 1, status: "reviewing", message: null },
  { email: "lina@loop.demo", days: 2, status: "info", message: DEMO_CLIPPER_INFO },
];
