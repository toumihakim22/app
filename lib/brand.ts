// Nom de la plateforme, lu par tout le site : accueil, application /espace, serveur, PDF, emails et version autonome.
// Pour renommer la plateforme, modifiez seulement brand.json (à la racine du projet) :
//   - name : le nom affiché partout (« LOOP ») ;
//   - slug : la version en minuscules sans espace, utilisée dans les noms de fichiers exportés (« loop-transactions-….csv »).
// L'application /espace (web/src, JavaScript du navigateur) le reçoit de web/build.mjs dans la constante BRAND,
// et ses textes l'écrivent « {brand} » (remplacé par t() et tServer(), voir web/src/i18n.js).
//
// Restent volontairement à l'ancien nom (ClipBoost, avant LOOP), car les changer a des effets sans rien apporter
// à l'utilisateur, qui ne les voit pas :
//   - les cookies cb_session (session) et cb_device (appareil connu) : les renommer déconnecterait tout le monde ;
//   - le compte « clipboost » du registre comptable (lib/server/ledger.ts), enregistré dans la table ledger_entries ;
//   - les verrous de la base (clipboost-documents…, clipboost-weekly-leaderboard), window.__CLIPBOOST_OFFLINE__,
//     window.clipboostTheme, la clé des données de la version autonome (clipboost-offline-v…) ;
//   - l'adresse d'expédition par défaut no-reply@clipboost.dz (développement seulement : EMAIL_FROM est obligatoire
//     en production), en attendant le domaine de LOOP ;
//   - les migrations déjà appliquées (drizzle/0000 à 0027) : la migration 0028 met à jour le texte des leçons.
// Les préférences du navigateur (thème, langue, parrainage) sont passées des clés clipboost-… aux clés loop-…,
// recopiées au premier affichage (app/theme-init.ts, web/index.html).
import brand from "../brand.json";

export const BRAND_NAME: string = brand.name;
export const BRAND_SLUG: string = brand.slug;
/** Slogan du logo, affiché en petit sous le mot LOOP (même texte dans les trois langues). */
export const BRAND_SLOGAN: string = brand.slogan;
/**
 * Symbole du logo (deux boucles et le triangle « play », fourni par le propriétaire) : tracés SVG, boîte et couleur.
 * Les fichiers prêts à l'emploi (horizontal, vertical, blanc, noir, favicon, icône d'application) sont dans
 * public/brand/ (scripts/brand/generate.py).
 */
export const BRAND_MARK: { color: string; viewBox: string; paths: string[] } = brand.mark;
