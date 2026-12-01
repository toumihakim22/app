-- Verrou des tâches planifiées (lib/server/services/tracking.ts) : un seul relevé des vues à la fois sur toutes les
-- instances (tâche planifiée appelée en double, bouton de l'équipe pendant un relevé). Le verrou expire de lui-même
-- (locked_until) : une exécution interrompue ne bloque pas les suivantes.
CREATE TABLE "job_leases" (
	"name" text PRIMARY KEY NOT NULL,
	"owner" text NOT NULL,
	"locked_until" timestamp with time zone NOT NULL
);
