-- Nouveau nom de la plateforme : ClipBoost devient LOOP. Les leçons de l'Académie sont du contenu en base (migration
-- 0011, puis modifiées par l'équipe depuis l'espace Admin) : leur texte en français, anglais et arabe est mis à jour
-- ici, mot pour mot, sans toucher à rien d'autre (aucune table ni colonne renommée, dates de modification gardées).
-- Les notifications, messages et journaux déjà écrits restent tels quels : c'est un historique.
UPDATE "lessons" SET
  "title" = replace("title"::text, 'ClipBoost', 'LOOP')::jsonb,
  "summary" = replace("summary"::text, 'ClipBoost', 'LOOP')::jsonb,
  "body" = replace("body"::text, 'ClipBoost', 'LOOP')::jsonb
WHERE "title"::text LIKE '%ClipBoost%' OR "summary"::text LIKE '%ClipBoost%' OR "body"::text LIKE '%ClipBoost%';
