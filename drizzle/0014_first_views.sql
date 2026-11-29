ALTER TABLE "publications" ADD COLUMN "first_views" integer;--> statement-breakpoint
-- Clips déjà relevés : vues de leur plus ancien relevé gardé (view_snapshots, un relevé par jour UTC). Le premier relevé
-- du jour a pu être remplacé par un relevé plus tardif du même jour : la référence est alors un peu plus haute (moins de
-- vues comptées au classement, jamais plus). Un clip jamais relevé la reçoit à son premier relevé (recordViews).
UPDATE "publications" SET "first_views" = (
  SELECT "views" FROM "view_snapshots" WHERE "view_snapshots"."publication_id" = "publications"."id" ORDER BY "recorded_at" ASC LIMIT 1
);
