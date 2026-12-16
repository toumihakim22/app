-- Vérification des clippers par l'équipe : historique de l'examen du profil (décisions de l'équipe, réponses du clipper
-- et leurs justificatifs). Ajout seulement, rien n'est effacé. Les clippers existants passent « en attente d'examen »
-- (users.verification 'none' → 'pending'), comme un nouvel inscrit : leur activité ne change pas. Les agences gardent
-- leur badge tel quel ; les comptes supprimés (anonymisés) ne sont pas concernés.
CREATE TABLE "clipper_reviews" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"author_id" text,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"message" text,
	"files" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "clipper_reviews" ADD CONSTRAINT "clipper_reviews_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clipper_reviews" ADD CONSTRAINT "clipper_reviews_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clipper_reviews_user_idx" ON "clipper_reviews" USING btree ("user_id","created_at");--> statement-breakpoint
UPDATE "users" SET "verification" = 'pending' WHERE "role" = 'clipper' AND "verification" = 'none' AND "anonymized_at" IS NULL;
