-- Suppression des comptes (mission globale, phase 3 F). 1. Les factures et les reçus gardent le client tel qu'il était à
-- leur émission (customer : nom, email, contact d'une agence) : avant, le PDF relisait le compte à chaque téléchargement,
-- si bien qu'un changement de nom, ou la suppression du compte, aurait changé un document déjà émis. Les documents
-- existants reprennent le compte tel qu'il est à la migration. 2. Demande de suppression par le titulaire, puis compte
-- supprimé (anonymisé) par l'équipe : dates de l'une et de l'autre sur le compte.
ALTER TABLE "documents" ADD COLUMN "customer" jsonb;--> statement-breakpoint
UPDATE "documents" AS d SET "customer" = jsonb_build_object('name', u."name", 'email', u."email", 'contact', CASE WHEN u."role" = 'agence' THEN u."contact" END) FROM "users" AS u WHERE u."id" = d."user_id";--> statement-breakpoint
ALTER TABLE "documents" ALTER COLUMN "customer" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "deletion_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "anonymized_at" timestamp with time zone;
