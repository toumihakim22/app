-- Journal d'audit (mission globale, phase 3 D) : une ligne par opération sensible (décision de l'équipe, écriture au
-- registre, réglages, export, budget d'une campagne), avec son auteur, sa date, l'élément visé, le motif et les valeurs
-- utiles. Les lignes ne se modifient pas et ne s'effacent pas : le déclencheur « audit_log_immuable » refuse UPDATE et
-- DELETE (TRUNCATE reste possible pour vider une base de test ou de démonstration). Table nouvelle : aucune donnée
-- existante ne change ; les opérations d'avant cette migration restent dans le journal d'activité.
CREATE TABLE "audit_log" (
	"id" text PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_id" text,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"reason" text,
	"details" jsonb
);
--> statement-breakpoint
CREATE INDEX "audit_log_at_idx" ON "audit_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "audit_log_actor_idx" ON "audit_log" USING btree ("actor_id","at");--> statement-breakpoint
CREATE INDEX "audit_log_target_idx" ON "audit_log" USING btree ("target_type","target_id");
--> statement-breakpoint
CREATE FUNCTION "audit_log_immuable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Journal d''audit : une ligne ne se modifie pas et ne s''efface pas';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "audit_log_immuable" BEFORE UPDATE OR DELETE ON "audit_log" FOR EACH ROW EXECUTE FUNCTION "audit_log_immuable"();
