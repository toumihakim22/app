-- Portée du plafond de gain, choisie par l'agence : 'clip' (une seule fois pour le clip entier, toutes plateformes
-- confondues : les liens d'un même envoi se le partagent) ou 'platform' (chaque lien a son propre plafond). Les campagnes
-- existantes reçoivent la valeur par défaut, par clip.
ALTER TABLE "campaigns" ADD COLUMN "cap_scope" text DEFAULT 'clip' NOT NULL;
