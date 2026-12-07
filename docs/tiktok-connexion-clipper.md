# Connexion du compte TikTok par le clipper : étude

Étude de décembre 2026 (audit final, ligne 5 du tableau des corrections, constat C1). **Rien de ce qui suit n'est développé.** Les faits viennent de la documentation publique de TikTok pour les développeurs, lue le 7 décembre 2026 dans des copies d'octobre 2026 (sources en fin de document) ; elle peut changer.

## Pourquoi

Le code lisait TikTok par l'**API Research**, dès que ses clés étaient définies : bio du compte pour la vérification, vues et likes pour le relevé. TikTok la réserve à des chercheurs qualifiés (États-Unis, Europe, Canada, Brésil) qui doivent être « indépendants de tout intérêt commercial » ; sa FAQ répond « non » à la question de l'éligibilité d'un créateur, d'un annonceur ou d'un utilisateur commercial. Un service qui paie des clippers à la vue n'entre pas dans ce cadre : l'API a été retirée du code.

Depuis, TikTok n'a **aucune API branchée** (`PLATFORM_ENV.TikTok` vide, `lib/server/platforms.ts`) :

| | Développement et tests | Ailleurs, production comprise |
|---|---|---|
| Vérification du compte | Simulée (réussit) | Refusée, compte en attente (503 « la connexion à cette plateforme n'est pas encore configurée ») |
| Propriété d'un clip | Simulée | À vérifier par l'équipe |
| Relevé des vues | Simulé | Aucun relevé, aucune vue inventée ni payée (`unconfigured` dans le bilan) |
| Modération | Mode simulé indiqué | Alerte « Pas d'API branchée pour TikTok » |

Conséquence : en production, un clipper ne peut pas faire vérifier son compte TikTok, donc ne peut pas envoyer de clip TikTok. Les agences peuvent toujours créer des campagnes TikTok ; à décider : les refuser à l'examen, ou masquer TikTok tant qu'il n'est pas connecté.

## La voie autorisée : Login Kit et Display API

Le clipper connecte lui-même son compte TikTok à ClipBoost (OAuth). ClipBoost lit alors, avec le jeton de ce clipper et les autorisations qu'il a accordées, ses informations et ses vidéos publiques.

| Autorisation (scope) | Ce qu'elle donne | Usage pour ClipBoost |
|---|---|---|
| `user.info.basic` | Identifiant `open_id`, avatar, nom affiché | Identifier le compte connecté |
| `user.info.profile` | `profile_web_link` (adresse du profil), `profile_deep_link`, `bio_description`, `is_verified` | Retrouver le `@compte` montré aux agences (tiré de l'adresse du profil : à confirmer en bac à sable, aucune autorisation ne liste de champ « username ») |
| `video.list` | Lecture des vidéos publiques du compte | Propriété et relevé des vues |
| `user.info.stats` | Likes, abonnés, abonnements, nombre de vidéos | Pas nécessaire |

- **Vérification du compte** : la connexion elle-même prouve que le clipper contrôle le compte. Le code `CB-XXXX` dans la bio n'est plus nécessaire pour TikTok.
- **Propriété d'un clip** : `POST https://open.tiktokapis.com/v2/video/query/` avec l'identifiant de la vidéo (`filters.video_ids`, 20 au plus par requête). Selon TikTok, cet appel « vérifie que les vidéos appartiennent à l'utilisateur » : une vidéo renvoyée est donc celle du compte connecté, et `create_time` se compare à la mise en ligne de la campagne. Une vidéo non renvoyée reste à vérifier par l'équipe, comme aujourd'hui.
- **Relevé des vues** : le même appel renvoie notamment `view_count`, `like_count`, `comment_count`, `share_count`, `share_url`, `duration` et `title`. Les clips d'un même clipper se lisent par paquets de 20.
- `POST https://open.tiktokapis.com/v2/video/list/` liste les vidéos publiques du compte, des plus récentes aux plus anciennes (20 par page au plus, avec un curseur) : pas nécessaire si le clipper colle le lien complet de sa vidéo, comme aujourd'hui.

L'autorisation `video.list` porte sur les vidéos publiques ; ce que `video/query` renvoie pour une vidéo privée n'est pas précisé. Une vidéo non renvoyée ne serait ni vérifiée ni relevée : rien n'est inventé.

## Parcours proposé

1. **Profil → Comptes sociaux → TikTok** : bouton « Connecter avec TikTok » à la place du code dans la bio. Le serveur crée un `state` aléatoire lié à la session (protection contre la falsification de requête) et redirige vers `https://www.tiktok.com/v2/auth/authorize/` avec `client_key`, `scope` (`user.info.basic,user.info.profile,video.list`), `redirect_uri`, `state` et `response_type=code`. Pour un site web, PKCE n'est pas exigé (seulement pour les applications mobiles et de bureau).
2. **Retour sur ClipBoost** (par exemple `/api/social/tiktok/callback`) : `state` contrôlé, puis échange du code contre les jetons (`POST https://open.tiktokapis.com/v2/oauth/token/`, `grant_type=authorization_code`). Le jeton d'accès vaut 24 heures, le jeton de renouvellement 365 jours ; le renouvellement se fait sans redemander l'accord du clipper, et le jeton de renouvellement peut changer à chaque fois (toujours garder le dernier).
3. **Compte vérifié** : `open_id` gardé comme identifiant externe (`social_accounts.external_id`), `@compte` tiré de `profile_web_link`, mêmes règles qu'aujourd'hui (un compte vérifié par un seul clipper, `users.handles` mis à jour, journal).
4. **Envoi d'un clip TikTok** : identifiant de la vidéo tiré du lien (`videoIdOf`, inchangé), puis `video/query` avec le jeton du clipper. Les décisions actuelles restent (`ownershipDecision`) : vérifiée, refusée (publiée avant la campagne) ou à vérifier par l'équipe.
5. **Relevé toutes les 6 heures** : jetons renouvelés au besoin, vidéos lues par paquets de 20. Un clipper qui a retiré l'accès dans TikTok (renouvellement refusé) : compte repassé en attente, clips non relevés et comptés en erreur, rien d'inventé ni de payé.
6. **Déconnexion** (retrait du compte dans ClipBoost) : `POST https://open.tiktokapis.com/v2/oauth/revoke/`, puis jetons effacés.

Les comptes TikTok déjà vérifiés par le code dans la bio devraient être reconnectés une fois.

## Ce que cela demande

**Chez TikTok** (démarches de l'équipe) :

- Un compte développeur et une application avec les produits **Login Kit** et **Display API** ; selon TikTok, la Display API exige l'approbation des deux produits et les autorisations `user.info.basic` et `video.list`.
- L'examen de l'application : adresses du site, des conditions d'utilisation et de la politique de confidentialité vérifiées (exigé des applications créées après le 9 septembre 2024), vidéo de démonstration du parcours complet, explication de chaque autorisation demandée.
- Une adresse de retour déclarée : 10 au plus, absolues, en `https`, fixes, moins de 512 caractères.
- Le **bac à sable** (jusqu'à 5, 10 comptes de test chacun, sans examen) permet de développer et de tester avant l'examen.

**Dans ClipBoost** :

- Une table des jetons TikTok (chiffrés au repos avec une clé du serveur) et sa migration.
- Les variables `TIKTOK_CLIENT_KEY` et `TIKTOK_CLIENT_SECRET` reviendraient, pour Login Kit cette fois.
- Trois routes (début de connexion, retour, déconnexion), le bouton dans Comptes sociaux (fr, en, ar), la lecture par `video/query` dans `fetchVideoInfo` et `fetchClipStats`, le renouvellement des jetons dans le relevé, et des tests avec l'API de TikTok simulée.
- La politique de confidentialité à compléter (données lues et jetons gardés) : à faire valider par le juriste.

## Ce qui reste incertain

- **Conditions d'utilisation de TikTok pour les développeurs** : pas lues pour cette étude. Qu'elles permettent d'utiliser la Display API pour vérifier et rémunérer des clippers est à faire vérifier par un juriste avant de développer.
- **Approbation** : l'examen de TikTok peut refuser l'application ou certaines autorisations ; rien ne garantit l'accès.
- **Limites de débit de la Display API** : non indiquées dans les pages lues (page « Rate limits » de l'API v2 non lue). À vérifier avant de dimensionner le relevé.
- **Disponibilité en Algérie** des produits pour développeurs de TikTok : non vérifiée.

## Sources

Documentation de TikTok pour les développeurs, lue le 7 décembre 2026 (copies d'octobre 2026) :

- Autorisations : https://developers.tiktok.com/docs/en/tiktok-api-scopes
- Display API : https://developers.tiktok.com/docs/en/display-api-overview, https://developers.tiktok.com/docs/en/display-api-get-started
- Vidéos : https://developers.tiktok.com/docs/en/tiktok-api-v2-video-list, https://developers.tiktok.com/docs/en/tiktok-api-v2-video-query
- Login Kit pour le web : https://developers.tiktok.com/docs/en/login-kit-web
- Jetons : https://developers.tiktok.com/docs/en/oauth-user-access-token-management
- Application et examen : https://developers.tiktok.com/docs/en/getting-started-create-an-app, https://developers.tiktok.com/docs/en/add-a-sandbox
- API Research : https://developers.tiktok.com/products/research-api/, https://developers.tiktok.com/docs/en/research-api-faq
- Non lue : https://developers.tiktok.com/docs/en/tiktok-api-v2-rate-limit (limites de débit)
