// Journal d'audit (mission globale, phase 3 D) : chaque opération sensible y laisse une ligne (table audit_log), avec son
// auteur, sa date, l'élément visé, le motif donné et les valeurs utiles. L'écriture se fait par audit() (lib/server/events.ts),
// dans la transaction SQL de l'opération : la ligne existe si et seulement si l'opération est enregistrée. Les lignes ne se
// modifient pas et ne s'effacent pas (déclencheur de la migration 0025). Lecture : GET /api/admin/audit
// (services/audit-pages.ts). Le journal d'activité (table activity, phrases en français) reste le fil d'actualité de la vue
// d'ensemble ; le journal d'audit est l'archive structurée et contrôlable des décisions.
// Module sans accès à la base : partagé avec la validation des requêtes et la version autonome.
import type { AuditAction, AuditTarget } from "./db/schema";

export type { AuditAction, AuditTarget };

/** Familles d'opérations, filtres de la page « Journal d'audit » (paramètre group de GET /api/admin/audit). */
export const AUDIT_GROUPS = {
  clips: ["clip.valide", "clip.refuse", "clip.vues", "clip.propriete", "recours.accepte", "recours.refuse"],
  campagnes: ["campagne.publiee", "campagne.approuvee", "campagne.refusee", "campagne.pause", "campagne.reprise", "campagne.terminee", "campagne.budget"],
  argent: ["retrait.verse", "retrait.refuse", "recharge.confirmee", "recharge.refusee", "registre.correction", "registre.frais"],
  comptes: ["compte.suspendu", "compte.reactive", "compte.anonymise", "badge.accorde", "badge.refuse", "badge.retire", "2fa.reinitialisee",
    "clipper.examen", "clipper.verifie", "clipper.refuse", "clipper.infos",
    "equipe.invitation", "equipe.droits", "equipe.suspendu", "equipe.reactive"],
  site: ["reglages.modifies", "export.transactions", "export.registre"],
} as const satisfies Record<string, readonly AuditAction[]>;
export type AuditGroup = keyof typeof AUDIT_GROUPS;
export const AUDIT_GROUP_NAMES = Object.keys(AUDIT_GROUPS) as [AuditGroup, ...AuditGroup[]];
/** Opérations du journal par page (GET /api/admin/audit). */
export const AUDIT_PAGE_SIZE = 50;

/** Motif d'une suspension de compte ou du refus d'un retrait ou d'une recharge (obligatoire) : 3 à 300 caractères. */
export const AUDIT_REASON_MIN = 3;
export const AUDIT_REASON_MAX = 300;
