-- Appareils connus (lib/server/auth.ts, cookie cb_device) : un navigateur qui s'est déjà connecté à un compte n'est
-- plus bloqué quand un tiers essaie des mots de passe sur ce compte depuis beaucoup d'adresses IP (audit final, I1).
-- Seule l'empreinte du jeton du cookie est gardée. Aucune donnée existante ne change.
CREATE TABLE "known_devices" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "known_devices" ADD CONSTRAINT "known_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "known_devices_user_idx" ON "known_devices" USING btree ("user_id");