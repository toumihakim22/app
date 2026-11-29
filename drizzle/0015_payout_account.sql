ALTER TABLE "transactions" ADD COLUMN "payout_account" text;--> statement-breakpoint
-- Retraits déjà demandés : compte du profil du clipper au moment de la migration, le compte que l'équipe voyait et payait
-- jusqu'ici. Les retraits en cours sont ainsi figés : un changement de compte dans le profil ne les modifie plus. Le compte
-- réel d'un ancien retrait déjà traité n'était pas enregistré : c'est la meilleure valeur connue.
UPDATE "transactions" SET "payout_account" = (
  SELECT "payout_account" FROM "users" WHERE "users"."id" = "transactions"."user_id"
) WHERE "type" = 'retrait';
