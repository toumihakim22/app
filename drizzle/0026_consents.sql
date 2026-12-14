-- Acceptations des conditions d'utilisation et de la politique de confidentialité (mission globale, phase 3 F) : une ligne
-- par acceptation, avec la version des textes, l'âge minimum attesté, la façon (inscription ou écran des conditions), la
-- langue et la date. Les comptes existants n'en ont aucune : l'application leur demande d'accepter à leur visite suivante.
CREATE TABLE "consents" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"version" text NOT NULL,
	"min_age" integer NOT NULL,
	"method" text NOT NULL,
	"locale" text NOT NULL,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "consents" ADD CONSTRAINT "consents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "consents_user_idx" ON "consents" USING btree ("user_id","accepted_at");