-- Limites de requêtes partagées par toutes les instances du serveur (lib/server/rate-limit.ts) : connexion, codes email,
-- inscription, mot de passe oublié, comptes sociaux, envoi de clips, actions financières. Une ligne par limite et par
-- sujet (adresse IP, compte, boîte mail), sous forme d'empreinte ; les fenêtres écoulées sont supprimées de temps en temps.
CREATE TABLE "rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer NOT NULL,
	"reset_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "rate_limits_reset_idx" ON "rate_limits" USING btree ("reset_at");