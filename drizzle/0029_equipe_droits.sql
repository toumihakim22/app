-- Écran « Équipe » (lib/server/team.ts) : droits d'un compte de l'équipe. NULL : accès complet, la valeur de tous les
-- comptes existants (aucun changement pour eux) ; sinon les domaines de l'espace Admin permis au membre.
ALTER TABLE "users" ADD COLUMN "team_rights" text[];
