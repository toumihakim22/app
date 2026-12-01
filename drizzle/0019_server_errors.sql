-- Suivi des erreurs du serveur (lib/server/monitoring.ts) : une ligne par sorte d'erreur, avec le dernier message,
-- le nombre d'occurrences et la dernière alerte envoyée par email. Affiché à l'équipe (erreurs des dernières 24 heures).
CREATE TABLE "server_errors" (
	"fingerprint" text PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"message" text NOT NULL,
	"stack" text,
	"count" integer DEFAULT 1 NOT NULL,
	"first_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"alerted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "server_errors_last_seen_idx" ON "server_errors" USING btree ("last_seen");