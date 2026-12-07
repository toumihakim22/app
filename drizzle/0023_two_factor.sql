-- Double authentification de l'équipe (audit final, I1) : clé de l'application d'authentification de chaque compte de
-- l'équipe (two_factor) et session marquée quand le code a été vérifié (second_factor). Les sessions déjà ouvertes par
-- l'équipe n'ont pas ce code : elles ne donnent plus accès, l'équipe se reconnecte une fois. Aucune autre donnée ne change.
CREATE TABLE "two_factor" (
	"user_id" text PRIMARY KEY NOT NULL,
	"secret" text NOT NULL,
	"last_step" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "second_factor" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "two_factor" ADD CONSTRAINT "two_factor_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;