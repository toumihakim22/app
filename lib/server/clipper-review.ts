// Vérification des clippers par l'équipe (« Vérification des clippers »), règles pures partagées par le serveur
// (services/clipper-review.ts), la version autonome (web/offline) et les tests.
// L'examen du profil est indépendant du droit de travailler : dès l'inscription (email, Google, Discord), le clipper est
// « en attente d'examen » et peut rejoindre une campagne, publier, soumettre ses liens, suivre ses statistiques et ses
// gains. Aucun statut ne bloque son activité, pas même « Refusé » : seule la suspension du compte le fait. Les retraits
// gardent leurs propres règles (seuil, rétention, contrôles antifraude), sans condition de vérification.
import type { AuditAction, Verification } from "./db/schema";
import { sentence } from "./rules";

/** Statuts de l'examen (users.verification d'un clipper), dans l'ordre des filtres de la page de l'équipe. */
export const CLIPPER_REVIEW_STATUSES = ["pending", "reviewing", "info", "verified", "rejected"] as const;
export type ClipperReviewStatus = (typeof CLIPPER_REVIEW_STATUSES)[number];
/** Décisions de l'équipe : le statut que prend le profil. */
export const CLIPPER_DECISIONS = ["reviewing", "verified", "rejected", "info"] as const;
export type ClipperDecision = (typeof CLIPPER_DECISIONS)[number];

/** Statut d'un clipper ; « none » (compte créé hors de l'inscription, par un script) compte comme « en attente d'examen ». */
export const clipperReviewStatus = (v: Verification): ClipperReviewStatus => (v === "none" ? "pending" : v);

/** Libellés des statuts (traduits à l'affichage). */
export const CLIPPER_REVIEW_LABELS: Record<ClipperReviewStatus, string> = {
  pending: "En attente d'examen",
  reviewing: "En cours d'examen",
  info: "Informations complémentaires demandées",
  verified: "Vérifié",
  rejected: "Refusé",
};

/** Opération du journal d'audit de chaque décision. */
export const CLIPPER_DECISION_AUDIT: Record<ClipperDecision, AuditAction> = {
  reviewing: "clipper.examen", verified: "clipper.verifie", rejected: "clipper.refuse", info: "clipper.infos",
};

/** Message d'une décision : obligatoire pour un refus (son motif) et une demande d'informations (ce qui est demandé). */
export const CLIPPER_MESSAGE_MIN = 3;
export const CLIPPER_MESSAGE_MAX = 500;
/** Réponse du clipper à une demande d'informations : texte de 10 à 1 000 caractères, 3 justificatifs (images) au plus. */
export const CLIPPER_ANSWER_MIN = 10;
export const CLIPPER_ANSWER_MAX = 1000;
export const CLIPPER_ANSWER_FILES = 3;

export const CLIPPER_REASON_REQUIRED = "Indiquez le motif du refus (3 caractères minimum)";
export const CLIPPER_INFO_REQUIRED = "Indiquez les informations demandées (3 caractères minimum)";
export const CLIPPER_SAME_STATUS = "Le profil a déjà ce statut";
export const CLIPPER_ONLY = "Seuls les profils des clippers sont examinés ici";
export const CLIPPER_ANSWER_CLOSED = "Aucune information ne vous est demandée pour le moment";

/** Erreur d'une décision impossible (null : permise). Une nouvelle demande d'informations reste possible en « info ». */
export function clipperDecisionError(current: ClipperReviewStatus, next: ClipperDecision, message: string): string | null {
  if (next === current && next !== "info") return CLIPPER_SAME_STATUS;
  if (next === "rejected" && message.length < CLIPPER_MESSAGE_MIN) return CLIPPER_REASON_REQUIRED;
  if (next === "info" && message.length < CLIPPER_MESSAGE_MIN) return CLIPPER_INFO_REQUIRED;
  return null;
}

/** Notification du clipper après une décision (aucune pour « en cours d'examen ») ; motifs traduits par I18N_RX. */
export function clipperDecisionNotice(next: ClipperDecision, message: string): { icon: string; text: string } | null {
  if (next === "verified") return { icon: "✅", text: "Votre profil est vérifié : le badge « Vérifié » s'affiche à côté de votre nom." };
  if (next === "rejected") return { icon: "⚠️", text: `La vérification de votre profil a été refusée : ${sentence(message)}` };
  if (next === "info") return { icon: "🪪", text: `L'équipe demande des informations pour vérifier votre profil : ${sentence(message)}` };
  return null;
}

/** Ligne du journal d'activité d'une décision. */
export function clipperDecisionActivity(next: ClipperDecision, name: string, adminName: string): string {
  return {
    reviewing: `Examen du profil de ${name} commencé par ${adminName}.`,
    verified: `Profil de ${name} vérifié par ${adminName}.`,
    rejected: `Vérification du profil de ${name} refusée par ${adminName}.`,
    info: `Informations demandées à ${name} par ${adminName} pour vérifier son profil.`,
  }[next];
}

/** Notification de l'équipe (domaine Utilisateurs) quand un clipper répond à une demande d'informations. */
export const clipperAnsweredText = (name: string) => `${name} a répondu à la demande d'informations sur son profil.`;
