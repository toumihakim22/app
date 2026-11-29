ALTER TABLE "campaigns" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "publications" ADD COLUMN "ownership" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "publications" ADD COLUMN "ownership_note" text;--> statement-breakpoint
ALTER TABLE "publications" ADD COLUMN "ownership_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "external_id" text;--> statement-breakpoint
-- Campagnes déjà en ligne (ou qui l'ont été) : la date d'approbation n'était pas enregistrée ; leur date de création, plus
-- tôt, sert de mise en ligne. Aucune vidéo publiée pendant la campagne n'est donc refusée à tort.
UPDATE "campaigns" SET "started_at" = "created_at" WHERE "status" IN ('Active', 'En pause', 'Terminée');--> statement-breakpoint
-- Clips déjà enregistrés (validés compris) : propriété jamais contrôlée par une API. Ils passent en vérification manuelle
-- (valeur par défaut de la colonne) avec cette note, même texte que OWNERSHIP_LEGACY_NOTE (lib/server/rules.ts) : un clip
-- validé ne reçoit plus de paiement de vues supplémentaires tant que l'équipe n'a pas confirmé sa propriété.
UPDATE "publications" SET "ownership_note" = 'Clip soumis avant le contrôle de propriété : propriété à vérifier par l''équipe';
