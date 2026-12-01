-- Classement hebdomadaire (lib/server/services/leaderboard.ts) : le dernier relevé de chaque clip avant le début et avant la
-- fin de la semaine est lu par cet index, une lecture par clip, au lieu de trier tout l'historique des relevés à chaque
-- chargement de l'espace Clipper et de l'espace Admin. Aucune donnée ne change.
CREATE INDEX "view_snapshots_publication_recorded_idx" ON "view_snapshots" USING btree ("publication_id","recorded_at");
