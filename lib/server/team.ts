// Droits de l'équipe (écran « Équipe » de l'espace Admin). Un compte de l'équipe a l'accès complet (users.team_rights
// null : les comptes créés avant cet écran, dont celui de ADMIN_EMAIL) ou seulement certains domaines, choisis par un
// membre qui a l'accès complet (services/team.ts). Le serveur le contrôle sur chaque route (requireTeam, assertTeam :
// lib/server/auth.ts) et dans les données qu'il envoie (services/state.ts, comptes des clips : services/clip-pages.ts) ;
// l'interface ne montre que les pages et les actions permises (web/src/admin). Notifications de l'équipe : envoyées aux
// seuls membres du domaine concerné (notifyTeam, lib/server/events.ts).
// Module sans accès à la base : partagé avec la validation des requêtes.

/**
 * Domaines qu'un membre limité peut recevoir, et ce qu'ils permettent (en plus de « Mon compte » et du classement) :
 * - clips : modération des clips, recours, relevé des vues ;
 * - campagnes : examen des campagnes (approuver, refuser, pause, fin, mise en avant), campagnes de l'équipe ;
 * - argent : retraits, recharges, Finances (registre, écritures, exports) ;
 * - comptes : utilisateurs (fiche, suspension, badge, suppression) ;
 * - messages : conversations des campagnes de l'équipe ;
 * - academie : leçons de l'Académie.
 * Réservés à l'accès complet : vue d'ensemble, journal d'audit, réglages du site et équipe.
 */
export const TEAM_AREAS = ["clips", "campagnes", "argent", "comptes", "messages", "academie"] as const;
export type TeamArea = (typeof TEAM_AREAS)[number];
/** Ce qu'une route demande : l'un de ses domaines, ou « complet » (accès complet seulement). */
export type TeamAccess = TeamArea | "complet";
/** Droits d'un compte de l'équipe : null, accès complet ; sinon ses domaines (au moins un). */
export type TeamRights = TeamArea[] | null;

/** Le compte a l'accès complet, ou l'un de ces domaines (« complet » : l'accès complet seulement). */
export function teamCan(rights: readonly string[] | null | undefined, ...areas: TeamAccess[]): boolean {
  if (rights == null) return true;
  return areas.some((a) => a !== "complet" && rights.includes(a));
}

/** Refus d'une route hors des domaines du membre (403). */
export const TEAM_FORBIDDEN = "Vos droits dans l'équipe ne permettent pas cette action";
/** Validité du code d'une invitation dans l'équipe : 3 jours (code à 6 chiffres, 5 essais au plus comme les autres codes). */
export const INVITE_MINUTES = 3 * 24 * 60;
