ALTER TABLE "publications" ADD COLUMN "video_key" text;--> statement-breakpoint
ALTER TABLE "publications" ADD COLUMN "duplicate_of" text;--> statement-breakpoint
-- Clé de la vidéo des clips déjà enregistrés, « Plateforme:identifiant » : même règle que videoIdOf (lib/server/rules.ts),
-- vérifiée par tests/video-key-db.test.ts. Le lien enregistré est déjà normalisé (URL.toString : hôte en minuscules).
-- Un lien sans identifiant reconnaissable garde une clé nulle (il reste protégé par l'index unique sur le lien).
WITH "u" AS (
  SELECT "id", "platform",
    lower(regexp_replace(regexp_replace(coalesce(substring("url" from '^[^:/?#]+://([^/?#]*)'), ''), '^.*@', ''), ':[0-9]*$', '')) AS "host",
    coalesce(substring("url" from '^[^:/?#]+://[^/?#]*(/[^?#]*)'), '') AS "path",
    '&' || coalesce(substring("url" from '\?([^#]*)'), '') AS "query"
  FROM "publications"
), "s" AS (
  SELECT "id", "platform", "host", "path",
    -- Paramètre « v » : présent (même vide) ou non, et sa première valeur.
    "query" ~ '&v(=|&|$)' AS "has_v",
    coalesce(substring("query" from '&v=([^&]*)'), '') AS "v",
    "path" ~* '^/+share(/|$)' AS "shared",
    substring("path" from '^/+([^/]+)') AS "first",
    substring("path" from '(?i)/(?:shorts|live|embed|v)/+([^/]+)') AS "yt_seg",
    substring("path" from '(?i)/(?:video|photo)/+([^/]+)') AS "tt_seg",
    regexp_replace(substring("path" from '(?i)/v/+([^/]+)'), '\.html$', '', 'i') AS "tt_old",
    substring("path" from '(?i)/(?:reel|reels|p|tv)/+([^/]+)') AS "ig_seg",
    substring("path" from '(?i)/(?:videos|reel|reels)/+([^/]+)') AS "fb_seg",
    substring("path" from '(?i)/(?:videos|reel|reels)/+[^/]+/+([^/]+)') AS "fb_seg2"
  FROM "u"
), "k" AS (
  SELECT "id", "platform", CASE "platform"
    WHEN 'YouTube' THEN (SELECT x FROM (SELECT CASE WHEN "host" ~ '(^|\.)youtu\.be$' THEN "first" WHEN "has_v" THEN "v" ELSE "yt_seg" END AS x) y WHERE x ~ '^[A-Za-z0-9_-]{11}$')
    WHEN 'TikTok' THEN (SELECT x FROM (SELECT coalesce("tt_seg", "tt_old") AS x) y WHERE x ~ '^[0-9]{6,25}$')
    WHEN 'Instagram' THEN CASE WHEN "shared" THEN NULL ELSE (SELECT x FROM (SELECT "ig_seg" AS x) y WHERE x ~ '^[A-Za-z0-9_-]{5,40}$') END
    WHEN 'Facebook' THEN CASE
      WHEN "shared" THEN NULL
      WHEN "has_v" THEN (SELECT x FROM (SELECT "v" AS x) y WHERE x ~ '^[0-9]{5,25}$')
      WHEN "fb_seg" ~ '^[0-9]{5,25}$' THEN "fb_seg"
      WHEN "fb_seg2" ~ '^[0-9]{5,25}$' THEN "fb_seg2"
    END
  END AS "vid"
  FROM "s"
)
UPDATE "publications" SET "video_key" = "k"."platform" || ':' || "k"."vid" FROM "k" WHERE "k"."id" = "publications"."id" AND "k"."vid" IS NOT NULL;--> statement-breakpoint
-- Doublons historiques (même vidéo soumise sous plusieurs liens) : le premier clip envoyé garde la vidéo ; les suivants
-- sont gardés tels quels (vues, gains déjà versés) mais marqués doublons (duplicate_of), signal « Vidéo déjà soumise »
-- et risque 100 : ils ne peuvent plus être validés ni payés.
WITH "r" AS (
  SELECT "id", first_value("id") OVER (PARTITION BY "video_key" ORDER BY "created_at", "id") AS "first_id"
  FROM "publications" WHERE "video_key" IS NOT NULL
)
UPDATE "publications" SET "duplicate_of" = "r"."first_id", "risk_score" = 100,
  "risk_flags" = CASE WHEN "publications"."risk_flags" @> '["Vidéo déjà soumise"]'::jsonb THEN "publications"."risk_flags" ELSE '["Vidéo déjà soumise"]'::jsonb || "publications"."risk_flags" END
FROM "r" WHERE "r"."id" = "publications"."id" AND "r"."first_id" <> "publications"."id";--> statement-breakpoint
CREATE UNIQUE INDEX "publications_video_key_idx" ON "publications" USING btree ("video_key") WHERE "publications"."duplicate_of" is null;
