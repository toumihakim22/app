# ClipBoost

Plateforme de clipping payé à la vue pour le marché algérien. Les agences financent des campagnes, les clippers publient des clips sur leurs propres comptes et sont payés selon les vues validées.

- **Accueil** (`/`) : page publique en Next.js et React.
- **Application** (`/espace`) : connexion par email et mot de passe (inscription avec code par email) ou avec Google, Apple ou Discord, espaces Clipper, Agence et Administration, en français, anglais ou arabe, thème clair, sombre ou celui du système. C'est une page unique en JavaScript générée par `web/build.mjs` dans `public/espace.html`.
- **API** (`/api/...`) : routes Next.js avec base PostgreSQL (Drizzle ORM), comptes, sessions, images et règles de paiement.

## Prérequis

- Node.js 20.9 ou plus récent, et npm.
- Une base PostgreSQL pour la production. En développement, sans `DATABASE_URL`, une base PostgreSQL embarquée (PGlite) est créée dans `.data/` : rien à installer.

## Démarrer en local

```bash
npm install
cp .env.example .env.local       # facultatif en local
ADMIN_EMAIL=admin@clipboost.dz ADMIN_PASSWORD=… npm run db:seed:demo   # mot de passe de votre choix, 10 caractères minimum
npm run dev
```

Ouvrir http://localhost:3000 (accueil) et http://localhost:3000/espace (application).

`db:seed:demo` crée le compte administrateur et des données d'exemple. Il est refusé en production (`NODE_ENV` ou `VERCEL_ENV` à `production`) et, quand `DATABASE_URL` est définie, il ne fait rien sans `npm run db:seed:demo -- --confirm-demo` : un lancement par erreur sur la base de production n'y ajoute ni comptes au mot de passe connu ni crédits fictifs. Les comptes d'exemple ont tous le même mot de passe, affiché à la fin de `db:seed:demo` ; les mots de passe de démonstration sont refusés pour le vrai compte administrateur (`npm run db:seed` sans `--demo`) :

| Compte | Rôle | Ce qu'il montre |
|---|---|---|
| `yacine@clipboost.dz` | Clipper | Gains, un retrait versé avec son reçu PDF, un clip publié sur TikTok et Instagram en un seul envoi, comptes TikTok, Instagram et YouTube vérifiés ; Messages : réponse de Tassili Sport sur le derby pas encore lue, question sur « Kahwa du matin » répondue par l'équipe ; Parrainage : code `YACINE26` (lien `/espace?ref=YACINE26#/inscription`), trois filleuls (Amira, Lina, Karim), prime de 1 000 DA déjà reçue pour le premier retrait de Karim (en rétention) |
| `amira@clipboost.dz`, `lina@clipboost.dz` | Clipper | Filleules de Yacine : le premier retrait d'Amira attend l'équipe (le valider verse la prime de parrainage à Yacine) ; clips en attente, validés ou refusés ; Amira a aussi un compte TikTok en attente de vérification (code à coller dans sa bio) ; Lina conteste le refus de « Sketch du marché » (recours en cours, avec sa capture d'écran) ; chacune a posé une question qui attend sa réponse (Amira à Tassili Sport, Lina à l'équipe) |
| `sofiane@`, `nour@`, `karim@`, `imane@`, `rayan@clipboost.dz` | Clipper | Concurrents du classement hebdomadaire : un clip validé chacun, avec des vues gagnées cette semaine et la semaine dernière ; la semaine écoulée est déjà clôturée, ses primes versées (gains en rétention, notification « 🏆 ») ; Karim, filleul de Yacine, a déjà fait son premier retrait (versé, avec son reçu) |
| `admin@clipboost.dz` | Administration | Modération avec le score de risque de chaque clip : « Quand ta mère trouve ton bulletin » (Lina) a un pic de vues soudain et très peu de likes (risque élevé), l'Instagram du but de la 89e peu de likes (risque moyen) ; historique des vues sur 14 jours dans la fiche d'un clip, dernier relevé automatique il y a 2 heures ; onglet « Recours » avec le recours de Lina à accepter ou refuser ; Messages : la question de Lina sur « Les Sketchs du Bled » à laquelle répondre ; « Classement » : top 10 de la semaine en cours et primes versées pour la semaine écoulée ; « Académie » : les cinq leçons de départ publiées et un brouillon « Un clip, plusieurs plateformes » écrit en français seulement (invisible des clippers tant qu'il n'est pas publié) |
| `agence@clipboost.dz` | Agence (Tassili Sport) | Campagnes actives et en pause, une campagne refusée avec son motif (à modifier et relancer, ou à supprimer), une recharge payée en ligne par carte Edahabia (Chargily), avec sa facture PDF ; « Recharger le crédit » par Edahabia ou CIB ouvre la page de paiement simulée ; Messages : la question d'Amira sur le derby à laquelle répondre |
| `hoggar@clipboost.dz` | Agence (Hoggar Boissons) | Campagne en attente de vérification, recharge à confirmer, badge de vérification demandé |
| `djurdjura@clipboost.dz` | Agence (Djurdjura Médias) | Agence vérifiée (badge bleu), campagne active sur YouTube, Facebook et Instagram, recharge par virement confirmée par l'équipe (facture PDF) |

Pour une vraie installation, utilisez `npm run db:seed`, qui crée seulement l'administrateur. Les cinq leçons de départ de l'Académie n'ont pas besoin du seed : la migration 0011 les insère dans toute base, neuve ou déjà en service.

Avec la base embarquée, lancez le seed **avant** `npm run dev` : PGlite n'accepte qu'un processus à la fois.

Sans clé `RESEND_API_KEY`, les codes de vérification sont affichés dans le terminal du serveur, et aussi à l'écran en développement.

En local, le relevé automatique des vues se lance à la main (`npm run cron:views`, serveur arrêté avec la base embarquée) ou avec le bouton « Relever les vues maintenant » de la modération ; voir « Relevé automatique des vues ».

## Variables d'environnement

| Variable | Rôle |
|---|---|
| `DATABASE_URL` | Connexion PostgreSQL (`postgres://…`). **Obligatoire en production.** |
| `RESEND_API_KEY` | Envoi réel des emails (codes d'inscription et de réinitialisation) via [Resend](https://resend.com) : clé `re_…`. **Obligatoire en production.** Sans elle, en développement et dans les tests, l'email est affiché dans la console du serveur. |
| `EMAIL_FROM` | Expéditeur des emails, `Nom <adresse@domaine>` ou `adresse@domaine`, sur un domaine vérifié chez Resend (par exemple `ClipBoost <no-reply@clipboost.dz>`). **Obligatoire en production.** |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Compte administrateur créé par `npm run db:seed` (10 caractères minimum). |
| `PGLITE_DIR` | Dossier de la base embarquée en développement (par défaut `.data/pglite`). |
| `APP_URL` | Adresse publique du site en https, sans `/` final (par exemple `https://clipboost.dz`). Sert aux adresses de retour de Google, Apple et Discord ; à défaut, l'origine de la requête est utilisée (à éviter derrière un proxy). |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Connexion avec Google (facultatif). |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Connexion avec Discord (facultatif). |
| `APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` | Connexion avec Apple (facultatif) : Services ID, identifiant d'équipe, identifiant et contenu de la clé privée `.p8` (les retours à la ligne peuvent être écrits `\n`). |
| `YOUTUBE_API_KEY` | Vérification des comptes YouTube des clippers et relevé des vues de leurs clips : clé de l'API YouTube Data v3. |
| `INSTAGRAM_ACCESS_TOKEN`, `INSTAGRAM_BUSINESS_ID` | Vérification des comptes Instagram et relevé des vues : jeton d'accès de la Graph API de Meta et identifiant du compte Instagram professionnel de ClipBoost qui interroge la Business Discovery. |
| `FACEBOOK_ACCESS_TOKEN` | Vérification des pages Facebook et relevé des vues des vidéos : jeton d'accès de la Graph API de Meta. |
| `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | Vérification des comptes TikTok et relevé des vues : clé et secret d'une application TikTok qui a accès à l'API Research. |
| `CHARGILY_SECRET_KEY` | Paiement en ligne des recharges par carte Edahabia ou CIB via [Chargily Pay](https://chargily.com) : clé secrète `test_sk_…` (mode test de Chargily) ou `live_sk_…`. Elle signe aussi les webhooks. Sans elle, le paiement en ligne est simulé en développement et refusé ailleurs, production comprise (voir « Paiement en ligne des recharges »). |
| `COMPANY_NAME`, `COMPANY_ADDRESS`, `COMPANY_TAX_ID` | Mentions légales de l'émetteur sur les factures et reçus PDF (facultatives) : raison sociale, adresse (`\n` pour aller à la ligne), identifiant fiscal (NIF). Vides, elles sont omises (« ClipBoost » seul). |
| `CRON_SECRET` | Secret de la tâche planifiée du relevé des vues : `GET /api/cron/views` exige l'en-tête `Authorization: Bearer <CRON_SECRET>` (Vercel Cron l'envoie de lui-même ; un planificateur externe doit l'envoyer). **Obligatoire en production** (16 caractères au moins) ; facultatif en développement. |
| `ALERT_EMAIL` | Adresses qui reçoivent les alertes des erreurs du serveur, séparées par des virgules (voir « Suivi des erreurs et alertes »). Facultative : sans elle, les erreurs restent visibles dans la vue d'ensemble de l'espace Admin et dans les journaux (avertissement au démarrage de production) ; refusée si une adresse est mal écrite. |

**Configuration de production vérifiée** (`lib/server/config.ts`) : une instance de production (`NODE_ENV=production`) refuse de démarrer, avec la liste des problèmes dans ses journaux, s'il manque `DATABASE_URL`, `RESEND_API_KEY` ou `EMAIL_FROM`, si `CRON_SECRET` fait moins de 16 caractères, si l'une de ces valeurs, `APP_URL` ou `ALERT_EMAIL` est mal écrite, ou, pour un déploiement de production sur Vercel, si `CHARGILY_SECRET_KEY` est une clé de test (une recharge serait créditée sans paiement réel ; ailleurs, simple avertissement). Sur Vercel, un déploiement de production mal configuré échoue dès sa construction : la version en ligne reste en place. Les déploiements de prévisualisation de Vercel tournent aussi en `NODE_ENV=production` : donnez-leur ces variables.

**Emails** : un envoi qui échoue n'est jamais présenté comme réussi. Resend est appelé avec une clé d'idempotence propre à chaque code et un délai de 6 secondes ; une erreur passagère (réseau, délai, limite de débit de Resend, erreur de son serveur) est réessayée une fois avec la même clé, sans risque de doublon ; un refus (clé, expéditeur ou domaine non vérifié, quota du jour atteint) ne l'est pas. La personne voit « L'email n'a pas pu être envoyé. Réessayez dans quelques minutes. » (503), le code jamais reçu est effacé et le détail va dans les journaux du serveur (`[email] échec de l'envoi`, sans le contenu de l'email) ; l'échec est compté par le suivi des erreurs et `GET /api/health` le signale dès 3 échecs en 15 minutes. Un même formulaire n'est envoyé qu'une fois à la fois, et le serveur refuse un second code pour la même boîte mail dans la minute (« Un code vient d'être envoyé à cette adresse… »), que le compte existe ou non pour le mot de passe oublié.

Un bouton « Continuer avec … » n'apparaît que si les variables de son fournisseur sont toutes définies. Une plateforme sans toutes ses variables est vérifiée, et ses vues relevées, en **mode simulé** en développement seulement ; en production, ni ses comptes ni ses clips ne sont acceptés comme vérifiés ou relevés (voir ci-dessous).

## Connexion avec Google, Apple ou Discord

Le parcours (OAuth 2.0 / OpenID Connect, sans dépendance) est dans `lib/server/oauth.ts` : état à usage unique, PKCE (S256) pour Google et Discord, nonce pour Google et Apple, gardés dans un cookie `HttpOnly` de 10 minutes ; l'adresse email doit être vérifiée par le fournisseur. Le compte ClipBoost est retrouvé par le compte du fournisseur déjà relié, sinon par l'adresse email (il est alors relié), sinon créé à l'inscription avec le rôle choisi (Clipper ou Agence). Un compte créé ainsi n'a pas de mot de passe : il peut en définir un dans Paramètres, ou avec « Mot de passe oublié ». Les comptes administrateurs se connectent uniquement avec leur mot de passe ; la suspension, la maintenance et la fermeture des inscriptions s'appliquent comme pour la connexion par mot de passe. En cas d'échec, l'app reçoit `/espace?oauth_error=<code>` et affiche le message correspondant.

Adresses de retour (« redirect URI ») à déclarer chez chaque fournisseur, avec `APP_URL` = votre domaine :

| Fournisseur | Où la déclarer | Adresse de retour |
|---|---|---|
| Google | Google Cloud Console → API et services → Identifiants → ID client OAuth (application Web) | `https://<domaine>/api/auth/oauth/google/callback` |
| Discord | Discord Developer Portal → votre application → OAuth2 → Redirects | `https://<domaine>/api/auth/oauth/discord/callback` |
| Apple | Apple Developer → Identifiers → Services ID → Sign in with Apple → Configure (domaine et « Return URL ») | `https://<domaine>/api/auth/oauth/apple/callback` |

En local, Google et Discord acceptent `http://localhost:3000/api/auth/oauth/<fournisseur>/callback` ; Apple exige un domaine en HTTPS. Apple revient sur le site par un formulaire envoyé depuis `appleid.apple.com` : son cookie de parcours est `SameSite=None; Secure`. Le cookie de parcours est posé sur le domaine où l'utilisateur clique le bouton : servez le site sur le seul domaine de `APP_URL` (redirigez par exemple `www.` vers le domaine principal), sinon le retour du fournisseur ne le retrouve pas (« La connexion a expiré »).

## Vérification des comptes sociaux

Un clipper relie ses comptes dans Profil → Comptes sociaux : un compte par plateforme (TikTok, Instagram, YouTube, Facebook), saisi par son identifiant (`@compte`) ou l'adresse de son profil. ClipBoost lui donne un code `CB-XXXX` (4 signes sans ambiguïté : ni 0/O ni 1/I/L) ; il le colle dans la bio du compte, puis clique « Vérifier ». Le serveur lit la bio par l'API officielle de la plateforme (`lib/server/platforms.ts`) et y cherche le code, en majuscules ou en minuscules. Une fois le compte vérifié, le code peut être retiré de la bio.

| Plateforme | Appel | Ce qui est lu |
|---|---|---|
| YouTube | `GET googleapis.com/youtube/v3/channels?part=snippet&forHandle=@<compte>` | Description de la chaîne, et son identifiant (`UC…`), gardé pour le contrôle de propriété des clips |
| Instagram | `GET graph.facebook.com/v21.0/<INSTAGRAM_BUSINESS_ID>?fields=business_discovery.username(<compte>){biography}` | Biographie (comptes professionnels seulement : créateur ou entreprise) |
| Facebook | `GET graph.facebook.com/v21.0/<page>?fields=id,about,description` | « À propos » et description d'une page, et son identifiant, gardé pour le contrôle de propriété des clips |
| TikTok | jeton `POST open.tiktokapis.com/v2/oauth/token/` (client credentials), puis `POST …/v2/research/user/info/?fields=bio_description` | Bio du compte |

**Mode simulé** (développement et tests seulement) : une plateforme dont les variables ne sont pas toutes définies n'est pas interrogée et la vérification réussit toujours (l'app l'indique au clipper). Il n'est permis qu'avec `NODE_ENV` à `development` (`npm run dev`) ou `test`, et jamais avec `VERCEL_ENV=production` (`lib/server/simulation.ts`) ; aucune variable ne permet de l'activer en production. Partout ailleurs (`npm start`, script lancé sans `NODE_ENV`…), une plateforme sans ses variables refuse la vérification : le compte reste en attente avec un message clair (« Vérification TikTok impossible pour le moment : la connexion à cette plateforme n'est pas encore configurée… », erreur 503), le serveur le signale une fois par plateforme dans ses journaux et la modération affiche une alerte. La version autonome est toujours en mode simulé. Limites des API : la Business Discovery ne voit que les comptes Instagram professionnels ; la lecture d'une page Facebook demande l'accès « Page Public Metadata Access » (examen de l'application par Meta) ; l'API Research de TikTok est réservée par TikTok à la recherche non commerciale (chercheurs agréés). Une API en panne ou qui refuse la requête laisse le compte en attente avec un message clair (« Vérification TikTok indisponible pour le moment… ») ; le détail va dans les journaux du serveur.

Ces clients (jeton TikTok, Graph API de Meta, requête avec délai maximal) servent aussi au contrôle de propriété des vidéos et au relevé automatique des vues.

## Contrôle de propriété des vidéos

À l'envoi d'un clip, chaque vidéo est contrôlée par l'API officielle de sa plateforme (`checkOwnership`, `lib/server/services/ownership.ts` ; décision : `ownershipDecision`, `lib/server/rules.ts`) : son auteur est comparé au compte vérifié du clipper sur cette plateforme, et sa date de publication à la mise en ligne de la campagne (`campaigns.started_at` : création d'une campagne publiée par l'équipe, ou approbation d'une campagne d'agence).

- **Refusée** (rien n'est enregistré, le clipper voit la raison) : vidéo publiée par un autre compte (« Cette vidéo n'a pas été publiée par votre compte YouTube vérifié (@…) »), ou publiée avant la mise en ligne de la campagne (dates en heure d'Alger). Un seul lien refusé refuse tout l'envoi.
- **Vérifiée** (`verified`) : l'API confirme l'auteur et la date.
- **À vérifier par l'équipe** (`manual`) : l'API ne permet pas de conclure (plateforme sans contrôle possible, clés absentes hors développement, API en panne, vidéo introuvable, auteur non comparable, date non fournie). Rien n'est présumé : la raison est gardée dans la note du clip.
- **Simulée** (`simulated`) : mode simulé (développement, tests et version autonome) ; jamais payable en production.

La trace du contrôle est gardée sur chaque clip (`publications.ownership`, `ownership_note`, `ownership_checked_at`) et montrée à l'équipe seulement (fiche du clip, pastille « Propriété à vérifier » dans les listes). Un clip dont la propriété n'est ni vérifiée ni confirmée ne peut être validé, ni sur recours, que si l'admin coche « J'ai vérifié… » dans la fenêtre de validation (contrôle refait par le serveur : `confirmOwnership`, sinon erreur 400) ; la confirmation est enregistrée (`confirmed`, note « Confirmée par … après vérification manuelle », date, journal). Un clip validé non confirmé n'est plus payé pour ses vues supplémentaires et ne compte pas dans le classement hebdomadaire ; « Confirmer la propriété » sur sa fiche (`POST /api/clips/<id>/ownership`) le débloque.

| Plateforme | Appel (`fetchVideoInfo`, `lib/server/platforms.ts`) | Limites |
|---|---|---|
| YouTube | `GET googleapis.com/youtube/v3/videos?part=snippet&id=<vidéo>` : `channelId` comparé à la chaîne du compte vérifié, `publishedAt` | Chaîne d'un compte vérifié avant ce contrôle : lue une fois (`channels?part=id&forHandle=@<compte>`) puis gardée (`social_accounts.external_id`) |
| Instagram | Business Discovery du compte vérifié : `…?fields=business_discovery.username(<compte>){media.limit(50){permalink,timestamp}}`, publication retrouvée par son code | Comptes professionnels seulement, 50 dernières publications ; sinon, à vérifier par l'équipe |
| Facebook | `GET graph.facebook.com/v21.0/<vidéo>?fields=from,created_time` : `from.id` comparé à la page du compte vérifié | Le jeton doit pouvoir lire les vidéos publiques des pages des clippers (accès accordé par Meta après examen de l'application) ; sinon, à vérifier par l'équipe |
| TikTok | Aucun appel : à vérifier par l'équipe | L'API Research de TikTok est réservée à la recherche non commerciale ; elle n'est pas utilisée pour ce contrôle. Un contrôle automatique demanderait la connexion du clipper avec TikTok Login Kit (Display API, `video.list`) |

La migration 0013 a mis les clips déjà enregistrés, validés compris, en vérification par l'équipe (« Clip soumis avant le contrôle de propriété ») : rien n'est effacé ni repris, mais leurs vues supplémentaires ne sont plus payées et ils ne sont plus classés tant que l'équipe n'a pas confirmé leur propriété. Les campagnes déjà en ligne ont reçu leur date de création comme mise en ligne (la date d'approbation n'était pas enregistrée).

## Confirmations de l'équipe

Chaque décision de l'équipe qui touche à l'argent passe par une fenêtre de confirmation : valider ou refuser un clip, accepter ou refuser un recours, payer ou rejeter un retrait, confirmer ou rejeter une recharge annoncée, approuver ou terminer une campagne. Elle affiche l'action, la personne concernée (nom, lien vers sa fiche, identifiant du compte), le moyen de paiement, le compte (pour un retrait, celui enregistré avec la demande) et la référence, les montants (gain crédité ou non, montant demandé, frais et net à virer, crédit de l'agence avant et après, montant débité ou rendu) et les alertes de risque : risque du clip et ses signaux, propriété de la vidéo à vérifier, compte suspendu, clips validés à risque élevé du clipper, aucun compte de retrait enregistré avec la demande, compte de retrait changé dans le profil depuis la demande, premier retrait d'un filleul (prime du parrain), crédit de l'agence insuffisant, campagne modifiée par l'agence, clips encore en attente d'une campagne à terminer.

Le serveur refait les contrôles au moment de la décision, quel que soit l'écran qui l'envoie (règles dans `lib/server/rules.ts` : `isHighRisk`, `withdrawalRisks`) :

| Décision | Contrôle du serveur | Sinon |
|---|---|---|
| Valider un clip à risque élevé (score de 60 ou plus), ou l'accepter sur recours | `confirmRisk: true` (case « J'ai examiné les signaux de risque de ce clip… ») ; le risque accepté est noté au journal | 409 |
| Payer le retrait d'un clipper suspendu, ou dont des clips validés sont à risque élevé | `confirmRisk: true` (case « J'ai examiné ces alertes… ») ; l'alerte acceptée est notée au journal | 409 |
| Payer un retrait ou confirmer une recharge | `expectedAmount` : le montant affiché, égal à celui de l'opération | 400 s'il manque, 409 s'il diffère |
| Approuver la campagne d'une agence | `expectedCost` : budget et commission affichés, égal au montant débité (0 pour une campagne de ClipBoost) | 400 s'il manque, 409 s'il diffère (budget modifié par l'agence pendant l'examen) |

Une réponse 409 veut dire que l'état a changé depuis l'affichage : rien n'est validé, payé ni débité, l'app recharge les données et la fenêtre ouverte se met à jour (saisie gardée) avant une nouvelle confirmation. Refuser ou rejeter ne demande ni montant ni case. Les contrôles déjà en place restent : propriété de la vidéo (`confirmOwnership`), crédit suffisant, campagne active ou en pause, seuil et plafond, doublons.

## Relevé automatique des vues et score de risque

Toutes les 6 heures, le serveur relève les vues (et les likes) de chaque clip suivi : en attente, ou validé depuis moins de 7 jours (il rapporte encore), dont la campagne est active ou en pause. Chaque relevé (`recordViews`, `lib/server/services/clips.ts`) remplace celui du jour dans l'historique jour par jour (table `view_snapshots`, un relevé par clip et par jour UTC), recalcule le score de risque du clip et paie les vues supplémentaires d'un clip validé, comme une saisie de l'équipe. Les vues ne baissent jamais : un nombre inférieur lu sur une plateforme garde le dernier relevé. La dernière exécution et son bilan (clips suivis, mis à jour, simulés, en erreur) sont gardés dans la table `job_runs` (tâche `views`) et affichés dans la modération. Chaque relevé clôture aussi les semaines du classement hebdomadaire terminées et pas encore clôturées (`closeDueWeeks`, `lib/server/services/leaderboard.ts`, voir « Règles métier ») : le relevé du lundi verse les primes de la semaine écoulée, et le bilan liste les semaines clôturées (`closedWeeks`). Aucune tâche planifiée de plus n'est nécessaire.

**Une tâche appelée toutes les heures, un relevé toutes les 6 heures** (`runViewsJob`, `lib/server/services/tracking.ts`). Le planificateur appelle la tâche toutes les heures ; elle ne relève que si le dernier relevé terminé a commencé il y a au moins 6 heures (moins 15 minutes de marge pour un planificateur un peu en avance), sinon elle répond `skipped: "not_due"` sans rien faire. Ainsi :

- un passage manqué ou en échec (Vercel ne relance pas une tâche en échec) est rattrapé l'heure suivante : un relevé en échec n'est pas enregistré ;
- un seul relevé tourne à la fois, sur toutes les instances : verrou dans la table `job_leases` (migration 0018), pris par une seule requête SQL et rendu à la fin, même en cas d'erreur. Un appel en double, ou pendant un relevé en cours, répond `skipped: "running"`. Le verrou expire après 10 minutes : un relevé interrompu (durée maximale dépassée, serveur arrêté) ne bloque pas les suivants ;
- un relevé se termine toujours avant la durée maximale de la fonction (300 secondes, le maximum de l'offre Hobby de Vercel) : après 200 secondes de lecture, il ne lit plus de nouveau lot, enregistre son bilan et clôture le classement ; les clips pas lus (`deferred` dans le bilan, signalés dans la modération) passent en premier au relevé suivant, car les clips sont lus du plus ancien relevé au plus récent. Le nombre de clips lus en 200 secondes dépend du temps de réponse des API (4 clips à la fois) ; quand des clips sont reportés à chaque relevé, chacun est relevé moins souvent que toutes les 6 heures ;
- rejouer un relevé ne crédite jamais deux fois : chaque relevé paie la différence entre les vues payables et ce qui a déjà été versé au clip, sous le verrou de sa ligne (`recordViews`), et une semaine du classement n'est clôturée qu'une fois (`closeWeek`). Les tests le vérifient aussi pour deux relevés lancés en même temps sans le verrou de la tâche.

Les façons de la lancer :

- **Vercel Cron** (offre Pro) : `vercel.json` appelle `GET /api/cron/views` toutes les heures (`0 * * * *`), avec `CRON_SECRET`. L'offre gratuite Hobby de Vercel n'accepte qu'une tâche planifiée par jour : avec ce fichier, son déploiement échoue (c'était déjà le cas avec `0 */6 * * *`). Les conditions de Vercel réservent d'ailleurs l'offre Hobby à un usage personnel ou non commercial. Pour un déploiement de test sur Hobby, mettez un passage par jour (par exemple `0 3 * * *`) et ajoutez un planificateur externe.
- **Planificateur externe** (Vercel Hobby, hébergeur sans tâche planifiée) : tout service capable d'envoyer toutes les heures `GET <APP_URL>/api/cron/views` avec l'en-tête `Authorization: Bearer <CRON_SECRET>`. Recommandé : GitHub Actions (gratuit pour ce dépôt public, sans limite de 30 secondes), avec le fichier ci-dessous et les secrets `APP_URL` et `CRON_SECRET` du dépôt (Settings → Secrets and variables → Actions). Ses passages planifiés peuvent être retardés, voire sautés, aux heures chargées (l'appel toutes les heures et le rattrapage les absorbent), et GitHub désactive les tâches planifiées d'un dépôt public resté 60 jours sans activité (à réactiver dans l'onglet Actions). cron-job.org (gratuit, alerte par email) coupe la connexion après 30 secondes et désactive la tâche après plus de 25 échecs de suite : il ne convient que tant qu'un relevé dure moins de 30 secondes.
- **Crontab** d'un serveur Node.js : `17 * * * * cd /chemin/vers/clipboost && npm run cron:views` (`scripts/track-views.mts`, avec les mêmes variables d'environnement que le site ; avec la base embarquée PGlite, serveur arrêté). Même tâche, même verrou ; `npm run cron:views -- --force` relève tout de suite.
- **Bouton « Relever les vues maintenant »** de la modération (`POST /api/admin/track-views`, 5 fois par quart d'heure au plus) : relève tout de suite, sans attendre les 6 heures ; pendant un relevé en cours, il répond 409 (« Un relevé des vues est déjà en cours… »).

Fichier GitHub Actions proposé pour un planificateur externe (`.github/workflows/releve-des-vues.yml`, à n'ajouter que si la production n'a pas Vercel Cron : il appelle la production toutes les heures ; la réponse n'est pas affichée dans les journaux, publics pour un dépôt public) :

```yaml
name: Relevé des vues
on:
  schedule:
    - cron: "17 * * * *" # toutes les heures (la tâche ne relève que toutes les 6 heures)
  workflow_dispatch:
permissions: {}
jobs:
  releve:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
      - name: Appel de la tâche du relevé des vues
        env:
          APP_URL: ${{ secrets.APP_URL }}
          CRON_SECRET: ${{ secrets.CRON_SECRET }}
        run: |
          curl --fail --silent --show-error --max-time 320 -H "Authorization: Bearer $CRON_SECRET" \
            -o /dev/null -w "HTTP %{http_code}\n" "$APP_URL/api/cron/views"
```

| Plateforme | Appel (`fetchClipStats`, `lib/server/platforms.ts`) | Limites |
|---|---|---|
| YouTube | `GET googleapis.com/youtube/v3/videos?part=statistics&id=<vidéo>` (lien `/shorts/<id>`, `watch?v=<id>`, `youtu.be/<id>`) | Likes absents si la chaîne les masque |
| TikTok | `POST open.tiktokapis.com/v2/research/video/query/?fields=id,view_count,like_count`, vidéo cherchée par son identifiant (lien `/@compte/video/<id>`) parmi celles créées dans les 30 jours avant l'envoi | API Research réservée par TikTok à la recherche non commerciale (chercheurs agréés) ; liens courts `vm.tiktok.com` non lus (pas d'identifiant) |
| Instagram | Business Discovery du compte vérifié du clipper : `…?fields=business_discovery.username(<compte>){media.limit(50){permalink,like_count,view_count}}`, publication retrouvée par son code (`/reel/<code>`) | Comptes professionnels seulement, 50 dernières publications ; `view_count` n'est pas toujours fourni (clip alors compté en erreur) |
| Facebook | `GET graph.facebook.com/v21.0/<vidéo>?fields=views,likes.summary(true)` (lien `/videos/<id>`, `/reel/<id>`, `watch?v=<id>`) | Vidéos publiques de pages ; accès accordé par Meta après examen de l'application |

**Mode simulé** (développement et tests seulement, mêmes conditions que pour la vérification) : une plateforme sans toutes ses clés n'est pas interrogée ; ses vues suivent une croissance plausible et déterministe tirée de l'identifiant et de l'âge du clip (rapide au début puis de plus en plus lente, likes de 3 à 8 % des vues ; `simulatedStats`, `lib/server/rules.ts`). La modération indique les plateformes simulées. Ailleurs, production comprise, les clips d'une plateforme sans ses clés ne sont pas relevés : aucune vue inventée, rien n'est payé ; ils sont comptés en erreur (`failed`, dont `unconfigured` dans le bilan) et la modération affiche une alerte « Clés d'API manquantes ». Avec des clés, une API en panne ou une vidéo introuvable fait passer le clip pour ce tour : rien n'est inventé, le clip est compté en erreur et le détail va dans les journaux du serveur. La version autonome est toujours en mode simulé et lance le relevé à l'ouverture de l'app quand le dernier a plus de 6 heures.

**Score de risque de fraude** (0 à 100, `fraudRisk`, `lib/server/rules.ts`), recalculé à chaque relevé et dès l'envoi du clip, montré seulement à l'équipe (pastille dans les listes de clips, tri par risque dans la modération, détail et historique des 14 derniers jours dans la fiche d'un clip) :

| Signal | Condition | Poids |
|---|---|---|
| Pic de vues soudain | Entre deux relevés des 14 derniers jours, plus de 5 000 vues par jour et plus de 5 fois le rythme moyen des relevés précédents (rythme calculé sur l'heure réelle des relevés : un jour de publication à peine entamé ne compte pas pour un jour entier), ou plus de 50 000 vues par jour au premier relevé, fait moins de 48 heures après la publication | 45 |
| Beaucoup de vues, peu de likes | Au moins 5 000 vues et moins de 0,5 % de likes (likes connus seulement) | 35 |
| Compte récent | Compte ClipBoost du clipper, ou son compte vérifié sur la plateforme du clip, de moins de 7 jours à l'envoi du clip | 20 |

Niveaux : faible sous 30, moyen de 30 à 59, élevé à partir de 60. Le score aide l'équipe à choisir quoi vérifier et ne refuse rien seul ; à partir de 60, valider le clip, ou payer un retrait de son clipper, demande une confirmation de l'équipe (voir « Confirmations de l'équipe »).

## Paiement en ligne des recharges (Edahabia, CIB)

Une agence recharge son crédit par carte Edahabia ou CIB en ligne, via Chargily Pay (`lib/server/chargily.ts`, API v2 sans SDK ; parcours dans `lib/server/services/payments.ts`) :

1. « Recharger le crédit » → « Payer en ligne » : `POST /api/credit/checkout` crée la recharge « En cours » (colonnes `provider` = `chargily` et `provider_ref` = identifiant du paiement chez Chargily), puis `POST /checkouts` chez Chargily (montant en DA, `payment_method` `edahabia` ou `cib`, langue du compte, transaction dans `metadata`). L'agence est envoyée sur la page de paiement de Chargily.
2. Après le paiement (réussi ou non), Chargily ramène l'agence sur `<APP_URL>/espace#/agence/budget/<recharge>` : la recharge y est mise en évidence et son état relu toutes les 3 secondes pendant une minute.
3. Chargily appelle le webhook `POST <APP_URL>/api/payments/chargily/webhook`. L'en-tête `signature` (HMAC-SHA256 hexadécimal du corps brut avec `CHARGILY_SECRET_KEY`, comparé à temps constant) est vérifié, sinon 401. `checkout.paid` valide la recharge et ajoute le montant au crédit de l'agence (`settleOnlinePayment`, avec la même validation qu'une confirmation par l'équipe : `validateRecharge`, `services/wallet.ts`) ; l'agence et les admins sont prévenus. `checkout.failed`, `checkout.canceled` et `checkout.expired` la refusent (« Paiement en ligne annulé ou refusé »). Un webhook reçu deux fois ne crédite qu'une fois (200 sans effet) ; un montant différent de la recharge est refusé (400, détail dans les journaux).
4. Une recharge restée en cours (page de paiement quittée, webhook perdu) a un bouton « Reprendre le paiement » dans Budget (`POST /api/credit/checkout/<id>`) : l'état est relu chez Chargily (`GET /checkouts/<id>`) ; payé, annulé ou expiré, la recharge est réglée aussitôt, sinon l'agence retourne sur la page de paiement.

À déclarer dans le tableau de bord de Chargily Pay (Developers Corner) : l'adresse du webhook `https://<domaine>/api/payments/chargily/webhook`, en mode test comme en mode réel (`APP_URL` doit être l'adresse publique : elle sert aux adresses de retour et à celle du webhook ; en local, Chargily ne peut pas joindre `localhost`, passez par un tunnel HTTPS). Avec une clé `test_sk_…`, l'API de test de Chargily est utilisée (`https://pay.chargily.net/test/api/v2`) : aucune carte n'est débitée. Le crédit ajouté est toujours le montant de la recharge.

**Mode simulé** (sans `CHARGILY_SECRET_KEY` en développement, et toujours dans la version autonome) : aucune requête vers Chargily ; « Payer en ligne » ouvre une page de paiement simulée dans l'app (`#/agence/paiement/<recharge>`, bien signalée « Mode simulé ») avec « Payer » et « Annuler » (`POST /api/payments/simulate/<id>`, permis seulement sans clé et seulement à l'agence de la recharge). Le webhook répond 503 sans clé. Hors développement et tests (`NODE_ENV` autre que `development` ou `test`, dont `npm start`, ou `VERCEL_ENV=production` : `lib/server/simulation.ts`), le mode simulé permettrait à une agence de se créditer sans payer : sans clé, le paiement en ligne y est refusé (« Paiement en ligne non configuré ») ; virement et carte Visa / Mastercard restent possibles.

Les recharges payées en ligne apparaissent dans Paiements (onglet Recharges) avec la pastille « Chargily » ; l'équipe ne peut ni les confirmer ni les refuser à la main (« Paiement en ligne : confirmé automatiquement par Chargily »), ce qui évite de créditer deux fois le même paiement. Le virement bancaire et la carte Visa / Mastercard restent confirmés par l'équipe à réception du paiement ; `POST /api/credit` refuse désormais Edahabia et CIB (paiement en ligne).

## Factures, reçus et export CSV

Chaque recharge validée d'une agence a sa **facture** (`FAC-2026-00001`) et chaque retrait validé d'un clipper son **reçu** (`REC-2026-00001`) : une suite de numéros par type et par année (année d'émission, UTC), sans trou. Le document est créé dans la même transaction SQL que la validation : `validateRecharge` (confirmation par l'équipe ou paiement en ligne Chargily) et `reviewTransaction` pour un retrait (`issueDocument`, `lib/server/services/documents.ts`). Deux validations simultanées ne prennent pas le même numéro (verrou de transaction PostgreSQL par suite, index unique en dernier recours). La table `documents` garde le numéro, le type, la transaction (un document au plus par transaction), le titulaire, le montant (montant de la recharge, ou montant demandé du retrait) et la date d'émission ; la migration 0007 crée ceux des recharges et retraits déjà validés, numérotés dans l'ordre de leurs dates.

Le PDF est composé à chaque téléchargement (`GET /api/transactions/<id>/document`, titulaire ou équipe) par un petit générateur sans dépendance (`lib/server/pdf.ts`, aussi utilisé par la version autonome) et le gabarit de `lib/server/documents.ts` : bandeau ClipBoost, numéro, dates, émetteur (mentions `COMPANY_*` si elles sont définies), client (agence : nom, contact, email ; clipper : nom, email), lignes (recharge ; retrait et frais du retrait instantané), totaux, moyen de paiement, référence de la transaction. Il est dans la langue du titulaire en français ou en anglais ; un compte en arabe reçoit la version française, car les polices standard des PDF (Helvetica) n'ont pas de glyphes arabes (un nom écrit en arabe y apparaîtrait en « ? »).

Boutons : « Reçu PDF » sur les retraits versés du Portefeuille (clipper), « Facture PDF » sur les recharges validées de Budget et sur la page d'un paiement en ligne réglé (agence), document de chaque paiement validé dans Paiements et sur la fiche d'un utilisateur (admin). Dans Paiements, « Exporter en CSV » télécharge les transactions (gains compris) avec un type (celui de l'onglet ouvert, modifiable), un statut et une période facultatifs : `GET /api/admin/transactions/export?type=&status=&from=AAAA-MM-JJ&to=AAAA-MM-JJ`. Le fichier `clipboost-transactions-AAAA-MM-JJ.csv` est fait pour Excel en français (UTF-8 avec BOM, séparateur `;`) : Référence, Date, Heure (UTC), Type, Utilisateur, Email, Rôle, Libellé, Montant (DA), Frais (DA), Statut, Moyen, Document, Catégorie (pour un gain, qui le paie : « Gain de campagne d'agence », « Gain de campagne ClipBoost », « Prime du classement » ou « Prime de parrainage » ; sinon le type) ; un texte qui commence par `=`, `+`, `-` ou `@` est précédé d'une apostrophe (aucune formule exécutée par le tableur).

## Mettre en ligne

1. Créer une base PostgreSQL (Neon, Supabase ou un serveur PostgreSQL).
2. Appliquer le schéma et créer l'administrateur :
   ```bash
   DATABASE_URL=postgres://… npm run db:migrate
   DATABASE_URL=postgres://… ADMIN_EMAIL=… ADMIN_PASSWORD=… npm run db:seed
   ```
   À chaque mise à jour, relancez `npm run db:migrate` (migrations SQL de `drizzle/`, appliquées une seule fois). En développement avec la base embarquée, elles s'appliquent au démarrage.
3. Déployer (Vercel ou tout hébergeur Node.js) avec `DATABASE_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, `APP_URL`, `CRON_SECRET`, `ALERT_EMAIL`, `CHARGILY_SECRET_KEY` (et l'adresse du webhook déclarée chez Chargily), les clés des API des plateformes (vérification des comptes sociaux, relevé des vues) et, si besoin, les identifiants Google, Apple et Discord, puis `npm run build` et `npm start`.
4. Planifier la tâche du relevé des vues toutes les heures (elle ne relève que toutes les 6 heures) : sur Vercel Pro, `vercel.json` s'en charge ; sur Vercel Hobby ou ailleurs, un planificateur externe ou une crontab (voir « Relevé automatique des vues et score de risque »).
5. Faire surveiller `GET /api/health` par un service de surveillance extérieur (voir « Suivi des erreurs et alertes »).
6. Activer les sauvegardes de l'hébergeur de la base et planifier `npm run db:backup` vers un stockage privé (voir « Sauvegardes et restauration »).

## Images

Photos de profil (tous les comptes), photos de couverture (agences) et photos de campagne sont recadrées et compressées dans le navigateur ; les captures d'écran jointes à un recours sont seulement réduites (1 600 px au plus de côté), jamais recadrées. Toutes sont ensuite envoyées en data URL (JPEG, PNG ou WebP, 1,5 Mo au plus). Le serveur vérifie leur contenu (signature du format), les range dans la table `media` de PostgreSQL et les sert à l'adresse `/api/media/<id>`, publique et mise en cache indéfiniment (une image remplacée prend une nouvelle adresse ; l'ancienne est supprimée). Seule exception, la capture d'écran d'un recours : servie au clipper qui l'a envoyée et à l'équipe seulement (404 pour tout autre visiteur, agence de la campagne comprise), jamais gardée en cache. Pour un très gros volume, ce stockage pourra passer sur un stockage objet (S3, R2…) sans changer les adresses enregistrées.

## Fichier HTML autonome

```bash
npm run build:offline        # next build, puis web/dist/clipboost-site.html
```

Produit un seul fichier HTML (accueil, connexion, espaces Clipper, Agence et Admin) qui s'ouvre directement depuis le disque, sans serveur ni connexion internet : pratique pour une démonstration. L'API y est simulée dans le navigateur (`web/offline/`) avec les mêmes règles (`lib/server/rules.ts`) et les mêmes contrôles (`lib/server/validation.ts`) que le serveur ; les données sont enregistrées dans le `localStorage` du navigateur.

Au premier lancement, le fichier contient les données d'exemple de `db:seed:demo` et le compte `admin@clipboost.dz`, avec les mots de passe affichés sur son écran de connexion (ils ne sont que dans la version autonome, jamais dans l'application en ligne). Les codes de vérification sont affichés à l'écran. Les connexions Google, Apple et Discord y sont simulées (fenêtre de consentement fictive, aucun échange avec le fournisseur), avec les mêmes règles que sur le serveur ; les images sont gardées dans la base du navigateur, et une requête qui dépasserait la place disponible est refusée sans rien perdre des données déjà enregistrées. Le relevé des vues y est simulé et lancé à l'ouverture de l'app quand le dernier a plus de 6 heures (ou avec le bouton de la modération) ; à l'ouverture, une semaine du classement terminée et pas encore clôturée l'est aussitôt, primes versées une seule fois. Le paiement en ligne des recharges (Edahabia, CIB) y passe toujours par la page de paiement simulée. Factures, reçus PDF et export CSV y sont produits dans le navigateur (mêmes numéros et même mise en page, sans les mentions `COMPANY_*`) et se téléchargent aussi depuis le fichier ouvert depuis le disque. Le lien de parrainage y pointe vers le fichier lui-même (`clipboost-site.html?ref=<code>#/inscription`), et la connexion simulée transmet le code comme le cookie du serveur. « Réinitialiser la démo », dans les réglages de l'administration, efface les données du navigateur.

Si l'accueil a déjà été construit (`.next/`), `node web/build.mjs --offline [fichier]` suffit.

## Règles métier

Les réglages sont modifiables par l'administrateur (page « Réglages du site »). Valeurs par défaut :

- **Campagnes** : budget minimum 50 000 DA, commission de 15 % payée par l'agence en plus du budget, arrondie au dinar. À l'approbation, le budget et la commission sont débités du crédit de l'agence. **Un ajout de budget à une campagne financée est débité avec sa commission, calculée sur le budget total** (commission du nouveau budget moins celle de l'ancien) : découper un ajout en petits montants ne change rien. À la fin de la campagne, le budget non dépensé est rendu avec la commission prélevée au-delà de celle due sur le budget dépensé, **jamais plus que ce qui a été prélevé** : l'agence paie au final le budget dépensé et sa commission.
- **Vérification des campagnes** : une agence peut modifier ou annuler sa campagne tant que l'équipe ne l'a pas examinée. Une campagne refusée l'est avec un motif ; l'agence peut la modifier et la relancer (elle repasse en vérification) ou la supprimer. Une campagne en ligne ne se refuse plus : elle se termine, ce qui rend son budget.
- **Catégories** : 17 catégories proposées, ou « Autre » avec la catégorie précisée par l'agence.
- **Comptes sociaux** : un compte par plateforme et par clipper, vérifié par le code `CB-XXXX` collé dans sa bio (voir « Vérification des comptes sociaux »). Un compte en attente peut changer d'identifiant (il garde son code) ; un compte vérifié doit être retiré avant d'en relier un autre sur la même plateforme. Un même compte n'est vérifié que par un seul clipper (« Ce compte est déjà vérifié par un autre clipper »). Les `@compte` du profil montrés aux agences et à l'équipe suivent les comptes vérifiés ; l'administrateur voit les comptes de chaque clipper, vérifiés ou en attente, sur sa fiche. Vérifications limitées à 10 par quart d'heure et par clipper, ajouts à 30 par heure.
- **Clips** : lien TikTok, Instagram, YouTube ou Facebook obligatoire, unique, publié depuis le compte vérifié du clipper sur cette plateforme (sinon « Vérifiez d'abord votre compte … ») ; quand le lien nomme son compte (TikTok `tiktok.com/@compte/video/…`, YouTube `youtube.com/@compte/…`), ce doit être le compte vérifié. **Une vidéo n'est acceptée qu'une fois**, par n'importe quel clipper et dans n'importe quelle campagne, quelle que soit la forme du lien : l'identifiant de la vidéo est extrait du lien (`videoIdOf`, `lib/server/rules.ts` : `youtu.be/<id>`, `youtube.com/watch?v=<id>` et `m.youtube.com/…`, `/shorts/<id>`, `/live/<id>`, `/embed/<id>` ; TikTok `/video/<id>`, `/photo/<id>`, `m.tiktok.com/v/<id>.html` ; Instagram `/reel/<code>`, `/reels/`, `/p/`, `/tv/`, précédés ou non du compte ; Facebook `watch?v=<id>`, `video.php?v=<id>`, `/videos/<id>`, `/videos/<titre>/<id>`, `/reel/<id>`) et gardé dans `publications.video_key` (« Plateforme:identifiant », index unique en base, qui bloque aussi deux envois simultanés). Un lien qui ne contient pas l'identifiant (lien court `vm.tiktok.com/…`, `fb.watch/…`, lien de partage `/share/…`, lien de profil) est refusé : le clipper colle le lien complet de la vidéo. La migration 0012 a calculé la clé des clips déjà enregistrés (même règle, en SQL) ; quand une même vidéo y figurait sous plusieurs liens, le premier clip envoyé la garde et les suivants sont marqués doublons (`duplicate_of`, signal « Vidéo déjà soumise », risque 100) : rien n'est effacé ni repris (gains déjà versés compris), mais un doublon ne peut plus être validé (ni sur recours), n'est plus payé pour de nouvelles vues et n'est plus suivi par le relevé ; l'équipe peut le refuser. **La vidéo doit appartenir au compte vérifié du clipper et avoir été publiée après la mise en ligne de la campagne** : contrôlée par l'API de la plateforme à l'envoi, sinon vérifiée et confirmée par l'équipe avant la validation et tout paiement (voir « Contrôle de propriété des vidéos »). Le clipper publie sur toutes les plateformes de la campagne ou sur une seule : un lien par plateforme, enregistrés ensemble (même lot) et examinés séparément. Gain de chaque lien = ses vues × tarif aux 1 000 vues, nul sous le seuil minimum (vérifié lien par lien). **Le plafond est choisi par l'agence dans le formulaire de la campagne** (`campaigns.cap_scope`, migration 0016 ; modifiable tant que la campagne n'est pas financée, comme ses autres réglages). **Par clip** (par défaut, et pour les campagnes existantes), il vaut pour le clip entier, toutes plateformes confondues : les liens d'un même envoi le partagent (`payoutDelta`, `lib/server/rules.ts`), et un lien n'est payé que dans la marge que les autres liens du lot n'ont pas encore reçue, à la validation comme pour les vues supplémentaires, quel que soit l'ordre (lu sous le verrou de la campagne : deux liens du lot ne sont jamais payés en même temps). **Par plateforme**, chaque lien a son propre plafond : un clip publié sur trois plateformes peut rapporter jusqu'à trois fois le plafond. Un lot payé au-delà avant la règle par clip (plafond appliqué lien par lien jusque-là) garde ce qu'il a reçu, sans rien de plus. Après validation, le clip continue de rapporter pendant 7 jours, tant que la campagne est active ou en pause : une campagne terminée ne paie plus rien (son budget restant a été rendu à l'agence) et ses clips en attente ne peuvent plus qu'être refusés.
- **Recours** : le clipper peut contester une seule fois le refus d'un clip (« Contester le refus » dans ses publications), avec un message de 20 à 1 000 caractères et une capture d'écran en preuve (obligatoire, envoyée entière, sans recadrage). Les admins sont prévenus ; l'équipe accepte ou refuse le recours depuis l'onglet « Recours » de la modération, avec un motif obligatoire (3 à 300 caractères) que le clipper reçoit dans sa notification. Accepter valide le clip comme une validation normale (même règle : campagne active ou en pause, seuil atteint, gain crédité) ; si c'est impossible, l'erreur s'affiche et le recours reste en attente. Un refus est définitif.
- **Relevé des vues** : automatique toutes les 6 heures pour les clips en attente et les clips validés depuis moins de 7 jours ; l'équipe peut aussi saisir les vues (et, facultativement, les likes) d'un clip, sans jamais les faire baisser. Historique jour par jour gardé pour chaque clip.
- **Score de risque de fraude** : pic de vues soudain (45), beaucoup de vues pour peu de likes (35), compte récent (20), plafonné à 100 ; faible sous 30, moyen jusqu'à 59, élevé au-delà. Réservé à l'équipe (voir « Relevé automatique des vues et score de risque ») ; un risque élevé doit être confirmé par l'équipe pour valider le clip et pour payer un retrait de son clipper (voir « Confirmations de l'équipe »).
- **Gains** : 3 jours de rétention avant d'être retirables.
- **Classement hebdomadaire** (page « Classement » des clippers et de l'administration) : clippers rangés par vues validées gagnées du lundi 00:00 au dimanche 24:00, heure d'Alger (UTC+1, semaine ISO `2026-W43`), d'après l'historique des relevés des clips validés ; clippers suspendus et clippers sans vue exclus ; **les vues qu'une vidéo avait avant sa soumission ne comptent jamais** : un clip compte les vues gagnées depuis son dernier relevé d'avant la semaine ou, s'il a été relevé pour la première fois pendant la semaine, depuis ce premier relevé (`publications.first_views`, enregistré par le premier relevé et jamais modifié ensuite ; `weekGains`, `lib/server/rules.ts`). Les vues gagnées entre la soumission et le premier relevé (le relevé automatique suivant, ou une saisie de l'équipe) ne comptent donc pas non plus au classement ; elles restent payées par la campagne, dont le gain porte sur toutes les vues du clip. La migration 0014 a donné aux clips déjà relevés les vues de leur plus ancien relevé gardé (le premier relevé du jour a pu être remplacé par un relevé plus tardif du même jour : moins de vues comptées, jamais plus) ; à égalité de vues, le clipper inscrit le plus tôt passe devant. Chaque semaine terminée est clôturée une seule fois (table `weekly_awards`, une ligne par rang, verrou PostgreSQL contre deux clôtures simultanées ; jusqu'à 8 semaines rattrapées si le relevé s'est arrêté) : les 10 premiers reçoivent la prime de leur rang, payée par ClipBoost comme un gain (rétention comprise, notification avec lien vers la transaction) ; une prime réglée à 0 DA n'est pas versée. Primes par défaut, du 1er au 10e : 10 000, 7 000, 5 000, 4 000, 3 000, 2 500, 2 000, 1 500, 1 000 et 1 000 DA (réglage `weeklyPrizes`, 0 à 1 000 000 DA chacune). Les clippers ne voient des autres que leur nom et leur photo.
- **Parrainage** (page « Parrainage » des clippers) : chaque clipper a un code de 8 signes (créé à l'inscription ; migration 0010 pour les comptes existants) et un lien `<site>/espace?ref=<code>#/inscription` à copier ou partager sur WhatsApp. L'app lit `?ref=` à l'ouverture, le retire de l'adresse et le garde 30 jours dans le navigateur ; l'écran d'inscription affiche « Invité par {prénom} » si le code est valable (`GET /api/referral/<code>`, prénom seulement). Le code accompagne l'inscription par email (`ref` de `POST /api/auth/signup`) comme avec Google, Apple ou Discord (gardé dans le cookie `cb_oauth`) ; un code inconnu ou mal formé est ignoré sans bloquer l'inscription. Seuls les clippers sont parrainés, par un autre clipper actif : jamais soi-même, ni un compte de la même boîte mail (majuscules, sous-adresse « +étiquette », points de Gmail et `googlemail.com` ignorés), dont le code est ignoré à l'inscription. Quand le **premier** retrait d'un filleul est validé par l'équipe, le parrain reçoit la prime (réglage `referralBonus`, 1 000 DA par défaut, 0 à 1 000 000 DA), payée par ClipBoost comme un gain (« Parrainage · premier retrait de … », rétention comprise, notification « 🎁 ») dans la même transaction que la validation, une seule fois par filleul (table `referral_rewards`). Pas de prime si le parrain ou le filleul est suspendu, s'ils ont un compte de retrait en commun (celui du profil ou celui d'une demande de retrait de l'un ou de l'autre, comparé sans espaces ni majuscules : un changement de compte juste avant ou après la demande ne le cache pas) ou la même boîte mail (filleul inscrit avant ce contrôle), ou si des clips validés du filleul sont à risque élevé, même quand l'équipe a accepté ce risque pour payer le retrait : le refus et sa raison sont notés au journal, et le filleul n'en ouvre pas d'autre (seul le premier retrait validé compte). La fiche d'un clipper (administration) indique son parrain et son nombre de filleuls.
- **Retraits** : minimum 2 000 DA vers BaridiMob, CCP ou RIB. Standard gratuit, ou instantané avec 2 % de frais (100 DA minimum). Un retrait dont les frais atteignent le montant demandé est refusé (rien ne serait versé : possible seulement en instantané, quand l'équipe baisse le retrait minimum sous les frais minimum) ; un retrait demandé avant ce contrôle dans ce cas ne peut pas être payé, seulement rejeté (le montant revient au solde du clipper). **Le moyen et le compte de retrait sont enregistrés avec la demande** (`transactions.method` et `payout_account`, relus en base sous verrou au moment de la demande) : l'équipe vire sur ce compte, affiché dans Paiements et dans la fenêtre de confirmation. Un changement de compte dans le profil vaut pour les retraits suivants et ne modifie pas un retrait déjà demandé ; tant qu'un retrait attend l'équipe, il est noté au journal, le profil du clipper le lui rappelle et la fenêtre de confirmation signale le compte actuel du profil. La migration 0015 a donné aux retraits déjà enregistrés le compte du profil à ce moment-là, celui que l'équipe voyait et payait jusque-là (le compte réel d'un ancien retrait déjà traité n'était pas gardé : c'est la meilleure valeur connue) ; un retrait sans compte enregistré (profil sans compte à la migration) ne peut pas être payé, seulement rejeté, et le clipper en demande un nouveau.
- **Factures et reçus** : une facture PDF par recharge validée, un reçu PDF par retrait validé, numérotés par type et par année (voir « Factures, reçus et export CSV »).
- **Comptabilité de l'administration** (vue d'ensemble) : à côté des commissions (sur le budget consommé des campagnes d'agences), la section « Comptabilité ClipBoost » montre **ce que ClipBoost paie lui-même** depuis l'ouverture : les primes du classement et de parrainage versées, et les gains versés sur ses propres campagnes (sans agence, ou créées par un admin : aucune agence ne les finance), puis le solde des commissions, commissions moins ces coûts (`platformAccounting`, `lib/server/rules.ts`). Indicatif : hors frais de retrait instantané, frais bancaires ou de paiement et charges de l'entreprise ; ce n'est pas un résultat comptable. Dans l'export CSV, la colonne « Catégorie » dit d'où vient chaque gain.
- **Crédit agence** : recharge de 10 000 DA minimum. Carte Edahabia ou CIB : paiement en ligne via Chargily Pay, crédit ajouté automatiquement dès la confirmation du paiement (webhook), recharge refusée si le paiement échoue, est annulé ou expire (voir « Paiement en ligne des recharges »). Virement bancaire ou carte Visa / Mastercard : demande avec une référence, confirmée par l'administrateur à réception du paiement ; pour une carte, seuls la marque et les 4 derniers chiffres sont transmis et ajoutés au libellé.
- **Messagerie par campagne** : sur la fiche d'une campagne active ou en pause (rejointe ou non), le clipper choisit « Poser une question » ; la conversation (une par campagne et par clipper) s'ouvre dans sa page Messages. L'agence propriétaire répond depuis sa page Messages ; pour une campagne de ClipBoost (sans agence, ou créée par un admin), ce sont les admins qui répondent depuis la page Messages de l'administration. L'agence et l'équipe ne peuvent que répondre (pas de premier message), et l'admin n'écrit pas sur la campagne d'une agence. Messages de 1 à 1 000 caractères ; au plus 30 messages par utilisateur en 10 minutes. Chaque message prévient l'autre côté (« Nouvelle question de … », « Réponse de … », avec un extrait de 60 caractères et un lien qui ouvre la conversation) ; ouvrir la conversation, ou y répondre, marque comme lus les messages reçus et leurs notifications. Pastille des non-lus sur l'entrée Messages de chaque espace. Une campagne terminée garde sa conversation, sans nouveau message du clipper.
- **Académie** (page « Académie » des clippers et de l'administration) : tutoriels courts (montage avec CapCut, accroche des 3 premières secondes, formats, sous-titres, règles des campagnes), table `lessons`. Chaque leçon a une catégorie (« Montage », « Accroche », « Formats » proposées, ou un texte libre), un emoji, une durée en minutes, un lien vidéo https facultatif (bouton « Voir la vidéo ») et un titre, un résumé et un contenu en français (obligatoires), anglais et arabe (facultatifs : sans traduction, le français s'affiche). Contenu en texte simple : une ligne vide sépare les paragraphes, une ligne qui commence par « - » est une puce, « 1. » une étape numérotée ; il est mis en HTML par le serveur en échappant tout le texte (aucune balise ni lien écrit dans le contenu ne passe, `lib/server/academy.ts`). Les clippers voient les leçons publiées, dans l'ordre choisi par l'équipe, filtrables par catégorie ; une leçon s'ouvre à l'adresse `#/clipper/academie/<id>`. L'équipe crée, modifie (onglets Français, English, العربية), publie ou repasse en brouillon, monte ou descend et supprime (après confirmation) les leçons ; chaque changement, sauf l'ordre, est noté au journal. Cinq leçons de départ, rédigées dans les trois langues, sont insérées par la migration 0011 (`lib/server/academy-lessons.ts`, dont la migration est une copie vérifiée par les tests) ; la version autonome les reçoit aussi.
- **Badge de vérification** : une agence le demande (message facultatif) ; l'équipe l'accorde, le refuse avec un motif (l'agence peut redemander) ou le retire. Le badge bleu s'affiche à côté du nom de l'agence.
- **Agences côté clipper** : « Découvrir » présente toutes les campagnes ouvertes ; la page « Agences » liste celles qui les organisent (l'agence propriétaire, ou la marque pour une campagne créée par ClipBoost), puis chaque agence a sa page (`#/clipper/agence/<clé>`) avec sa couverture, son logo, sa présentation et ses projets de clipping. Le clipper ne reçoit que leur profil public (nom, photo, couverture, pays, présentation, date d'inscription, badge de vérification).

Le code des règles est dans `lib/server/rules.ts` et `lib/server/services/`.

## Limites de requêtes

Les limites de requêtes sont gardées en base (table `rate_limits`, `lib/server/rate-limit.ts`) : elles valent pour toutes les instances du serveur et survivent à un redémarrage. Chaque requête de la fenêtre est comptée, réussie ou non ; au-delà du maximum, la route répond 429 « Trop de tentatives, réessayez dans quelques minutes » avec l'en-tête `Retry-After` (en secondes) jusqu'à la fin de la fenêtre. Le comptage est atomique (deux instances ne laissent jamais passer plus que le maximum). Adresses IP, emails et comptes n'y figurent qu'en empreinte SHA-256, et les fenêtres écoulées sont supprimées au fil de l'eau.

| Limite | Sujet | Maximum |
|---|---|---|
| Connexion | adresse IP et email ; email ; adresse IP | 10 par quart d'heure ; 30 par heure ; 100 par quart d'heure |
| Codes email (inscription, mot de passe oublié) | boîte mail (« +étiquette » et points Gmail ignorés), que le compte existe ou non | 5 par heure |
| Inscription ; code d'inscription ; mot de passe oublié ; nouveau mot de passe | adresse IP | 10 ; 20 ; 5 ; 10 par quart d'heure |
| Connexion avec Google, Apple ou Discord | adresse IP | 30 par quart d'heure |
| Changement de mot de passe | compte | 10 par quart d'heure |
| Comptes sociaux : ajouts ; vérifications | compte | 30 par heure ; 10 par quart d'heure |
| Clips ; recours | compte | 30 par heure ; 10 par heure |
| Messages | compte | 60 par 10 minutes |
| Retraits ; recharges annoncées ; budgets ajoutés | compte | 10 ; 10 ; 20 par heure |
| Paiements en ligne (création, reprise) | compte | 10 par quart d'heure |
| Profil et moyen de retrait | compte | 30 par quart d'heure |
| Retraits payés et recharges confirmées par l'équipe ; relevé des vues à la main | compte de l'équipe | 120 par 10 minutes ; 5 par quart d'heure |
| Liens de parrainage | adresse IP | 60 par quart d'heure |

L'adresse IP est la première de `X-Forwarded-For`, que Vercel réécrit (un client ne peut pas l'imposer) ; derrière un autre hébergeur, son proxy doit faire de même. Les opérateurs mobiles partagent souvent une adresse IP entre beaucoup d'abonnés : si les limites par adresse IP gênent des inscriptions légitimes, elles se règlent dans `LIMITS`. La version autonome n'a pas de limites.

## En-têtes de sécurité

Toutes les réponses portent les en-têtes de `lib/security-headers.ts`, posés par `next.config.ts` :

| En-tête | Valeur et effet |
|---|---|
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains` : le navigateur n'utilise plus que HTTPS pour le site et ses sous-domaines pendant deux ans (tous les sous-domaines doivent donc avoir HTTPS). Absent de `next dev`. Sans `preload` : l'inscription dans la liste des navigateurs est une démarche à part, longue à défaire, à faire une fois le domaine définitif choisi. |
| `Content-Security-Policy` | Pages seulement (pas les routes `/api`, qui ne servent aucune page) : voir ci-dessous. |
| `Permissions-Policy` | Caméra, micro, géolocalisation, paiement du navigateur, USB, port série, HID, MIDI, capture d'écran et Topics refusés : le site n'en utilise aucun. |
| `Cross-Origin-Opener-Policy` | `same-origin` : une page d'un autre site ouverte depuis le site, ou qui l'ouvre, ne peut pas agir sur sa fenêtre (les connexions Google, Apple et Discord et le paiement Chargily sont des redirections, non concernées). |
| `Cross-Origin-Resource-Policy` | `same-origin` : images, PDF et réponses de l'API ne peuvent pas être chargés par les pages d'un autre site. |
| `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` | `DENY` (jamais dans un cadre), `nosniff`, `strict-origin-when-cross-origin`. |
| `Cache-Control` | `no-store` sur toute réponse JSON de l'API (données du compte connecté, jamais gardées en cache), sauf en-tête propre à la route ; les images envoyées (`/api/media/<id>`) gardent un cache d'un an, sauf la preuve d'un recours (`private, no-store`). |

`X-Powered-By` n'est plus envoyé. **Politique de contenu.** Les pages ne chargent que des ressources du site (images aussi en `data:` et `blob:` pour une photo choisie avant son envoi), n'envoient aucune requête vers un autre site (`connect-src 'self'`), n'ont ni plugin, ni balise `<base>`, n'envoient leurs formulaires qu'au site et ne s'affichent jamais dans le cadre d'un autre site (`frame-ancestors 'none'`). Les scripts en ligne y sont permis parce que Next.js écrit les données de l'accueil et de la page 404 dans des scripts en ligne qui changent à chaque build ; ces pages statiques n'affichent aucun contenu venu des utilisateurs. L'application `/espace`, qui en affiche (clips, campagnes, messages, profils), ajoute sa propre politique dans sa page : une balise `<meta>` écrite par `web/build.mjs` ne permet que ses trois scripts, reconnus à leur empreinte SHA-256. Le navigateur applique les deux politiques : un script injecté, un attribut `onclick` ou `onerror` ou une requête vers un autre site y sont bloqués. L'application ne doit donc contenir aucun attribut `on…=` ni lien `javascript:` (un test le vérifie) : les actions passent par `data-action` et des écouteurs. `next dev` permet en plus `eval` et les WebSocket du rechargement à chaud.

Pour ajouter une ressource d'un autre site (vidéo intégrée, police, outil de mesure d'audience), il faut l'autoriser dans `lib/security-headers.ts` (par exemple `frame-src https://www.youtube-nocookie.com` pour une vidéo) et refaire l'essai dans un navigateur : une ressource refusée apparaît dans la console (« Refused to load… »).

**Vérifications.** `npm test` contrôle les en-têtes et les empreintes de la page `/espace` (construite pour le test) ; `scripts/check-production-start.mjs` (lancé par la CI après le build) les vérifie sur un vrai serveur de production : en-têtes de chaque réponse, politique de contenu sur les pages et pas sur `/api`, empreintes de `/espace` égales à ses scripts. Après tout changement de la politique ou de l'application qui charge une ressource nouvelle, refaites un essai dans un navigateur, console ouverte, en production (`npm run build` puis `npm start`) et avec `next dev` : accueil, connexion, chaque page des trois espaces, envoi d'une photo, reçu PDF, export CSV, arabe et thème sombre. Après la mise en ligne, vérifiez avec `curl -I https://<domaine>` que la réponse porte bien ces en-têtes (un hébergeur ou un proxy peut en ajouter ou en retirer).

## Suivi des erreurs et alertes

Le suivi des erreurs du serveur est intégré (`lib/server/monitoring.ts`), sans service extérieur. Sont suivies : toute réponse 500 d'une route (la personne ne voit que « Erreur interne du serveur »), une erreur qu'aucune route n'a rattrapée (`onRequestError` de `instrumentation.ts`), l'API de Chargily en erreur et tout paiement en ligne d'un montant inattendu (webhook ou paiement repris), l'API d'une plateforme en erreur (relevé des vues, vérification d'un compte social, propriété d'une vidéo), un relevé non enregistré, la clôture du classement hebdomadaire en échec, une connexion Google, Apple ou Discord en échec inattendu, et chaque email non envoyé. Chaque erreur est :

- écrite tout de suite dans les journaux du serveur (`[erreur] <source> :`, avec sa pile) ;
- comptée dans la table `server_errors` (migration 0019), une ligne par sorte d'erreur : même source et même message une fois retirés les identifiants, références et nombres (« Clip 4k2… introuvable » et « Clip 9xq… introuvable » sont une seule sorte, « POST /api/clips/[id]/review » nomme la route par son modèle). La ligne garde le dernier message et sa pile, le nombre d'occurrences, la première et la dernière fois. Une requête SQL en échec y est gardée sans ses valeurs (qui peuvent être des emails ou des messages), avec sa cause PostgreSQL en tête ; les sortes d'erreur plus vues depuis 30 jours sont supprimées au fil de l'eau ;
- montrée à l'équipe dans la vue d'ensemble de l'espace Admin (sortes d'erreur des dernières 24 heures, les 5 plus récentes avec leurs occurrences), jamais aux clippers ni aux agences ;
- envoyée par email à `ALERT_EMAIL` : au plus une alerte par heure et par sorte d'erreur (le nombre d'occurrences y est donné), 20 alertes par heure en tout pour ménager le quota de Resend.

L'enregistrement et l'alerte sont faits après l'envoi de la réponse (`after` de Next.js) : une réponse d'erreur n'attend ni la base ni Resend, et le suivi ne fait jamais échouer la requête qui l'appelle (une base injoignable laisse l'erreur dans les journaux seulement, après 3 secondes au plus). Un email non envoyé n'est pas signalé par email, puisque c'est le canal en panne : il est compté, et `GET /api/health` le signale.

**État du service : `GET /api/health`** (public, jamais mis en cache) répond 200 si tout va bien, 503 sinon, avec `{ ok, database, views, email, lastViewsRunAt }` et aucun message d'erreur : `database` vaut `down` si la base ne répond pas en 3 secondes ; `views` vaut `late` si aucun relevé des vues n'a commencé depuis 8 heures (6 heures plus 2 de marge ; `never` avant le tout premier relevé, sans échec) ; `email` vaut `failing` dès 3 échecs d'envoi en 15 minutes. C'est le contrôle à confier à un service de surveillance extérieur (UptimeRobot, Better Stack, cron-job.org…) toutes les 5 minutes, avec une alerte par email ou SMS sur une réponse autre que 200 : il prévient l'équipe même quand le serveur entier, sa base ou ses emails sont en panne, cas où les alertes de `ALERT_EMAIL` ne peuvent plus partir. Ce service n'est pas activé par ce dépôt : il se crée chez le prestataire choisi, avec l'adresse publique du site.

## Sauvegardes et restauration

Deux protections complémentaires :

1. **Les sauvegardes de l'hébergeur de la base** (Neon, Supabase, RDS…) : à activer en premier, avec la restauration à un instant donné (« point-in-time recovery ») si l'offre la propose. Elles permettent de revenir quelques minutes avant un incident ; vérifiez dans l'offre choisie leur durée de conservation et comment lancer une restauration.
2. **Les sauvegardes chiffrées du projet** (`npm run db:backup`, `scripts/backup.ts`) : une copie indépendante de l'hébergeur (panne ou fermeture du compte, suppression par erreur, changement d'hébergeur), gardée ailleurs.

**Sauvegarde.** `npm run db:backup` copie par `pg_dump` les schémas `public` (toutes les données de l'application) et `drizzle` (journal des migrations), dans un instantané figé de la base : ce qui s'écrit pendant la copie n'y entre pas à moitié. Un manifeste est calculé dans le même instantané : nombre de lignes et empreinte du contenu de chaque table, valeur de chaque séquence. Le tout est chiffré (AES-256-GCM, clé dérivée de la phrase secrète par scrypt) dans un seul fichier `<nom>-AAAAMMJJ-HHMMSSZ.backup` (droits 600), écrit sous un nom provisoire puis renommé : un fichier `.backup` est toujours complet. Les plus anciens au-delà de `BACKUP_KEEP` sont supprimés du dossier.

| Variable | Rôle |
|---|---|
| `DATABASE_URL` | Base à sauvegarder : l'adresse directe, pas celle d'un pooler de connexions. |
| `BACKUP_PASSPHRASE` | Phrase secrète du chiffrement, 16 caractères au moins (par exemple `openssl rand -base64 32`). À garder dans un gestionnaire de mots de passe, hors du serveur et hors du stockage des sauvegardes : sans elle, une sauvegarde ne peut pas être restaurée. |
| `BACKUP_DIR`, `BACKUP_KEEP` | Dossier des sauvegardes (par défaut `backups/`, ignoré par Git) et nombre de sauvegardes gardées (par défaut 14). |
| `PG_BIN` | Dossier de `pg_dump` et `pg_restore` s'ils ne sont pas dans le `PATH`. Leur version doit être au moins celle du serveur PostgreSQL. |

Une sauvegarde contient des données personnelles et les empreintes des mots de passe : même chiffrée, elle ne va jamais dans le dépôt (public) ni dans les artefacts de GitHub Actions d'un dépôt public, mais dans un stockage privé (bucket S3, R2 ou B2 privé, disque d'un serveur de l'équipe).

**Planification (proposée, pas activée).** Ce dépôt ne lance aucune sauvegarde de la production de lui-même : il faut choisir où les garder. Deux façons :

- une crontab sur un serveur de l'équipe, chaque nuit, suivie d'une copie vers un stockage externe :
  ```cron
  30 2 * * * cd /srv/clipboost && DATABASE_URL=… BACKUP_PASSPHRASE=… BACKUP_DIR=/srv/sauvegardes npm run db:backup >> /var/log/clipboost-sauvegardes.log 2>&1
  ```
- un workflow GitHub Actions planifié (`.github/workflows/sauvegarde.yml`, à ajouter une fois le stockage choisi), qui envoie le fichier dans un bucket privé, jamais en artefact :
  ```yaml
  name: Sauvegarde de la base
  on:
    schedule:
      - cron: "30 2 * * *"
    workflow_dispatch:
  permissions:
    contents: read
  jobs:
    sauvegarde:
      runs-on: ubuntu-24.04
      timeout-minutes: 30
      steps:
        - uses: actions/checkout@v4
        - uses: actions/setup-node@v4
          with:
            node-version: 22
            cache: npm
        - run: npm ci
        - name: Sauvegarde chiffrée
          env:
            DATABASE_URL: ${{ secrets.BACKUP_DATABASE_URL }}
            BACKUP_PASSPHRASE: ${{ secrets.BACKUP_PASSPHRASE }}
            BACKUP_DIR: ${{ runner.temp }}/sauvegardes
          run: npm run db:backup
        - name: Copie vers le stockage privé (bucket compatible S3)
          env:
            AWS_ACCESS_KEY_ID: ${{ secrets.BACKUP_BUCKET_KEY_ID }}
            AWS_SECRET_ACCESS_KEY: ${{ secrets.BACKUP_BUCKET_SECRET }}
            AWS_DEFAULT_REGION: auto
          run: aws s3 cp "$RUNNER_TEMP"/sauvegardes/ "s3://${{ secrets.BACKUP_BUCKET }}/" --recursive --endpoint-url "${{ secrets.BACKUP_BUCKET_ENDPOINT }}"
  ```
  À adapter avant de l'activer : le serveur PostgreSQL de production doit accepter les connexions des machines de GitHub, la version de `pg_dump` du runner doit être au moins celle du serveur (sinon installer `postgresql-client-<version>` dans une étape) et l'outil `aws` doit être disponible sur le runner. La conservation des anciennes copies se règle alors dans le bucket (règle de cycle de vie).

**Vérifier une sauvegarde** sans rien restaurer : `BACKUP_PASSPHRASE=… npm run db:restore -- --check <fichier>` (phrase secrète, intégrité du fichier, tables et lignes qu'il contient).

**Restaurer.** La restauration se fait toujours dans une base neuve et vide : `npm run db:restore` refuse une base qui contient déjà des tables, et n'utilise jamais `DATABASE_URL`.

1. Mettre le site en maintenance (espace Admin → Réglages) : plus d'inscriptions ni de nouvelles connexions, sauf pour l'équipe. Ce mode ne déconnecte pas les sessions ouvertes et n'arrête ni les webhooks de Chargily ni la tâche planifiée : ce qui s'écrit encore dans l'ancienne base après l'heure de la sauvegarde est à rapprocher (étape 6).
2. Créer une base vide chez l'hébergeur (ou restaurer d'abord sa propre sauvegarde à un instant donné, si elle couvre l'incident : c'est plus récent).
3. `BACKUP_PASSPHRASE=… RESTORE_DATABASE_URL=postgres://…/base-neuve npm run db:restore -- <fichier>` : le fichier est déchiffré et authentifié en entier avant toute écriture (phrase secrète incorrecte ou fichier altéré : refusé), restauré en une seule transaction (une erreur n'y laisse rien), puis la base restaurée est comparée au manifeste, table par table (lignes, contenu, séquences). Code de sortie 0 seulement si tout est identique.
4. Remplacer `DATABASE_URL` par l'adresse de la base restaurée et redéployer ; `npm run db:migrate` ne doit rien avoir à appliquer. La base restaurée reprend les réglages du site au moment de la sauvegarde : remettre tout de suite le mode maintenance s'il n'y était pas.
5. Contrôler : `GET /api/health` répond 200, l'équipe se connecte, les dernières transactions et les soldes sont ceux attendus, un relevé des vues (bouton de la modération) se termine.
6. Rapprocher ce qui manque à la base restaurée, de l'heure de la sauvegarde à la bascule : paiements en ligne (tableau de bord de Chargily), retraits payés et recharges confirmées par l'équipe, inscriptions. Puis retirer le mode maintenance.

La CI fait ce parcours à chaque pull request sur une base PostgreSQL 16 remplie par les données d'exemple : sauvegarde, vérification du fichier, restauration par un rôle sans droits de superutilisateur, comparaison, seconde restauration refusée, migrations sans rien à appliquer. Un exercice de restauration à intervalle régulier (par exemple chaque mois, dans une base de test) avec une vraie sauvegarde de production confirme en plus que la phrase secrète et le stockage sont bons.

## API

Les routes répondent en JSON (`{ ok: true, … }` ou `{ error: "message" }`), sauf les images (`/api/media/<id>`), les factures et reçus PDF, l'export CSV et les redirections de la connexion Google, Apple ou Discord ; celles qui modifient des données refusent les requêtes venant d'un autre site (sauf le retour d'Apple, protégé par l'état à usage unique du cookie `cb_oauth`). Un corps de requête est limité à 8 Mo.

| Route | Qui | Rôle |
|---|---|---|
| `GET /api/state` | tous | Données visibles par le compte connecté, ou données publiques (dont les fournisseurs de connexion configurés) : un clipper voit ses données et les campagnes ouvertes sans leur financement (commission, montant réservé), une agence ses campagnes et les clips reçus (profil public de leurs auteurs), l'équipe tout ; opérations : les 200 plus récentes (500 pour l'équipe, gains exceptés) et toutes celles en cours ; pour l'équipe, `serverErrors` : erreurs du serveur des dernières 24 heures |
| `GET /api/health` | public | État du service pour une surveillance extérieure : 200 ou 503, `{ ok, database, views, email, lastViewsRunAt }` (voir « Suivi des erreurs et alertes ») |
| `POST /api/auth/signup`, `verify`, `login`, `logout`, `forgot`, `reset`, `password` | tous | Comptes et sessions ; `signup` accepte `ref` (code de parrainage, ignoré s'il n'est pas valable) ; `password` définit aussi le premier mot de passe d'un compte créé avec Google, Apple ou Discord |
| `GET /api/auth/oauth/<google\|apple\|discord>?mode=login\|signup&role=clipper\|agence&ref=<code>` | tous | Début de la connexion avec un fournisseur (retour sur `…/callback`) ; `ref` : code de parrainage d'une inscription de clipper, facultatif |
| `GET /api/referral/<code>` | public | Lien de parrainage : `{ code, firstName }` du parrain (prénom seulement), 404 « Code de parrainage inconnu » ; 60 par quart d'heure |
| `PATCH /api/me` | tous | Profil : nom, photo, couverture (agence), langue, présentation, moyen et compte de retrait (pour les retraits suivants : un retrait déjà demandé garde le compte de sa demande)… |
| `GET /api/media/<id>` | public | Image envoyée par un utilisateur ; preuve d'un recours : son clipper et l'équipe seulement (404 sinon), `Cache-Control: private, no-store` |
| `POST /api/campaigns` | agence, admin | Nouvelle campagne (photo facultative) |
| `PUT /api/campaigns/<id>` | agence | Modifier une campagne en attente, ou modifier et relancer une campagne refusée |
| `DELETE /api/campaigns/<id>` | agence | Annuler une campagne en attente, ou supprimer une campagne refusée |
| `PATCH /api/campaigns/<id>` | agence, admin | Statut (refus avec `reason` ; approbation par l'équipe avec `expectedCost`, le montant débité à l'agence affiché dans la confirmation), mise en avant |
| `POST /api/campaigns/<id>/budget`, `…/membership` | agence, clipper | Budget ; rejoindre une campagne, favoris |
| `POST /api/social` | clipper | Compte social : `{ platform, handle }` (identifiant ou adresse du profil) → `{ id, code }` ; remplace l'identifiant d'un compte en attente de la même plateforme (même code) |
| `POST /api/social/<id>/verify` | clipper | Vérifie le code dans la bio du compte → `{ simulated }` (`true` : plateforme en mode simulé, développement seulement) ; 503 si la plateforme n'a pas ses clés hors développement, 502 si son API échoue (le compte reste en attente) |
| `DELETE /api/social/<id>` | clipper | Retire un compte (en attente ou vérifié) |
| `POST /api/clips` | clipper | Clip : `{ campaignId, title, links: [{ platform, url }] }`, depuis les comptes vérifiés du clipper |
| `POST /api/clips/<id>/views`, `…/review` | admin | Vues relevées `{ views, likes? }` (likes facultatifs, gardés s'ils sont absents) ; validation `{ approve: true, confirmOwnership?, confirmRisk? }` (`confirmOwnership: true` obligatoire si la propriété de la vidéo n'est pas vérifiée, `confirmRisk: true` si le clip est à risque élevé) ou refus `{ approve: false, reason }` |
| `GET /api/clips/<id>/history` | admin | Historique jour par jour du clip sur 14 jours → `{ history: [{ day, views, likes, gain }] }` (gain du jour : vues gagnées depuis le relevé précédent, réparties sur les jours écoulés), chargé à l'ouverture de sa fiche ; 404 « Clip introuvable » |
| `POST /api/clips/<id>/ownership` | admin | Propriété de la vidéo confirmée après vérification manuelle : `{ confirm: true }` (400 si elle est déjà vérifiée ou confirmée) |
| `POST /api/campaigns/<id>/messages` | clipper, agence, admin | Message d'une conversation de campagne : `{ body, clipperId? }` → `{ id }`. Clipper : sa conversation (campagne active ou en pause) ; agence (sa campagne) ou admin (campagne de ClipBoost) : `clipperId` obligatoire, conversation déjà ouverte par le clipper. 30 messages par 10 minutes |
| `POST /api/messages/read` | clipper, agence, admin | Conversation ouverte : `{ campaignId, clipperId? }` ; messages reçus et notifications de la conversation marqués comme lus |
| `POST /api/clips/<id>/appeal` | clipper | Recours contre le refus d'un clip : `{ message, proof }` (20 à 1 000 caractères, capture d'écran en data URL) → `{ id }` ; un seul par clip |
| `POST /api/appeals/<id>/review` | admin | Décision sur un recours : `{ approve, reason, confirmOwnership?, confirmRisk? }` (motif obligatoire ; `confirmOwnership` et `confirmRisk` comme pour une validation) ; accepté, le clip est validé et payé |
| `POST /api/admin/track-views` | admin | Relève tout de suite les vues des clips suivis → bilan `{ by, total, updated, simulated, failed, unconfigured, deferred, at, closedWeeks }` (`unconfigured` : clips passés faute de clés d'API, compris dans `failed` ; `deferred` : clips pas lus faute de temps, lus en premier au relevé suivant ; semaines du classement clôturées par ce relevé) ; 409 pendant un relevé en cours |
| `GET /api/cron/views` | tâche planifiée | Appelée toutes les heures (Vercel Cron ou planificateur externe), avec `Authorization: Bearer <CRON_SECRET>` : relevé des vues s'il est dû (toutes les 6 heures) → même bilan ; sinon `{ ok, by, skipped: "not_due", lastRunAt, dueAt }`, ou `{ ok, by, skipped: "running" }` pendant un relevé en cours |
| `POST /api/credit`, `/api/withdrawals` | agence, clipper | Recharge annoncée (virement bancaire ou carte Visa / Mastercard, confirmée par l'équipe) ; demande de retrait |
| `POST /api/credit/checkout` | agence | Paiement en ligne d'une recharge : `{ amount, method: "carte Edahabia" \| "carte CIB" }` → `{ id, ref, checkoutUrl, simulated }` (page de Chargily Pay, ou page simulée `#/agence/paiement/<id>`) ; 10 par quart d'heure |
| `POST /api/credit/checkout/<id>` | agence | « Reprendre le paiement » : état relu chez Chargily → `{ status, checkoutUrl }` (réglée : `checkoutUrl` null) |
| `POST /api/payments/chargily/webhook` | Chargily Pay | Webhook signé (en-tête `signature`) : `checkout.paid` crédite l'agence, `checkout.failed` / `canceled` / `expired` refusent la recharge ; idempotent |
| `POST /api/payments/simulate/<id>` | agence | Mode simulé seulement (sans clé Chargily) : `{ paid }`, issue du paiement choisie sur la page simulée |
| `POST /api/verification` | agence | Demande du badge de vérification |
| `POST /api/admin/users/<id>/verification` | admin | Badge : `{ decision: "approve" \| "reject" \| "revoke", reason? }` |
| `PATCH /api/admin/users/<id>`, `/api/admin/settings` ; `POST /api/transactions/<id>/review` | admin | Suspension, réglages (dont `referralBonus`), retraits et recharges annoncées (pas les recharges payées en ligne) : `{ approve: true, expectedAmount, confirmRisk? }` (montant affiché ; `confirmRisk: true` pour un retrait à risque) ou `{ approve: false }` ; une validation crée la facture ou le reçu, et le premier retrait validé d'un filleul verse la prime de parrainage |
| `POST /api/lessons` | admin | Académie : nouvelle leçon `{ category, emoji, minutes, videoUrl, title, summary, body, published }` (textes `{ fr, en?, ar? }`, français obligatoire ; `videoUrl` https ou vide) → `{ id }`, rangée en dernier |
| `PUT /api/lessons/<id>`, `DELETE /api/lessons/<id>` | admin | Modifier une leçon (même corps, publication comprise ; sa place ne change pas) ; la supprimer |
| `POST /api/lessons/<id>/move` | admin | `{ direction: "up" \| "down" }` : la leçon change de place avec sa voisine (rien en tête ou en dernier) |
| `GET /api/transactions/<id>/document` | titulaire, admin | Facture (recharge validée) ou reçu (retrait validé) en PDF : `application/pdf`, `Content-Disposition: attachment; filename="<numéro>.pdf"` ; 404 sans document. Le numéro est aussi dans `document` de chaque transaction de `GET /api/state` |
| `GET /api/admin/transactions/export` | admin | Transactions en CSV (`text/csv; charset=utf-8`, BOM, `;`), filtres facultatifs `type` (`gain`, `retrait`, `recharge`), `status` (`Validé`, `En cours`, `Refusé`), `from`, `to` (`AAAA-MM-JJ`, inclus) |

## Tests

```bash
npm run lint                               # contrôle du code (ESLint, réglages dans eslint.config.mjs) : aucun avertissement toléré
npm run test:routes                        # vraies routes de l'API (tests/routes/) : base PGlite temporaire par fichier ou, avec TEST_DATABASE_URL, base PostgreSQL neuve sur ce serveur (créée, migrée puis supprimée) ; campagnes, clips, validations et refus, relevés des vues (tâche toutes les 6 heures même appelée toutes les heures ou en double, verrou partagé, rattrapage après un échec, relevé trop long repris au suivant), retraits, recharges, parrainage, classement, remboursements, limites de requêtes, emails des codes (Resend simulé : erreurs, nouvel essai sans doublon, un code par minute), suivi des erreurs (500 sans détail, sortes d'erreur, une alerte par heure et 20 par heure en tout, valeurs SQL jamais gardées, emails en échec comptés sans alerte, paiement d'un montant inattendu, API d'une plateforme en erreur, erreurs visibles par l'équipe seulement), /api/health, en-têtes de cache (JSON jamais gardé en cache, images gardées un an), droits de chaque route (table de toutes les routes de l'API et de leurs méthodes, essayées sans session puis par chaque rôle ; conversations, comptes sociaux et notifications d'un autre compte, preuves des recours réservées au clipper et à l'équipe, compte suspendu), données de /api/state par rôle (ses données seulement, champs de financement des campagnes cachés aux clippers, profil public des clippers pour une agence, champs de contrôle des clips pour l'équipe seulement, opérations en cours toujours envoyées même anciennes) et historique d'un clip envoyé à part
node scripts/check-production-start.mjs    # après npm run build : démarrage de production refusé sans configuration, accepté avec, et en-têtes de sécurité servis (politique de contenu des pages et de /espace, HSTS, Permissions-Policy…)
npm test                                   # configuration de production exigée, règles de calcul et score de risque, semaines du classement (heure d'Alger) et rangs, PDF (structure, factures et reçus) et export CSV, numérotation des documents et migration 0007, leçons de départ de la migration 0011 et services de l'Académie (base PGlite temporaire), API simulée hors ligne (relevé des vues, clôture du classement hebdomadaire payée une seule fois, parrainage et prime au seul premier retrait, refusée pour un second compte de la même boîte mail, un filleul suspendu ou à clips à risque élevé, retrait versé sur le compte de sa demande même après un changement de compte, plafond par clip partagé par les plateformes d'un même envoi ou par plateforme au choix de l'agence, commission des ajouts de budget sur le budget total et remboursement de fin de campagne, comptabilité de l'administration et catégorie des gains dans l'export, Académie avec leçons cachées aux clippers tant qu'elles ne sont pas publiées, retour au français et contenu échappé, recours et paiement en ligne compris), lecture des bios et des statistiques, auteur et date des vidéos (API des plateformes simulées), contrôle de propriété des vidéos (migration 0013, refus, vérification et confirmation par l'équipe, paiements et classement bloqués avant confirmation, base PGlite temporaire), classement sans les vues d'avant la soumission (migration 0014, vues au premier relevé, classement en direct et primes de la clôture, base PGlite temporaire), parrainage (code ignoré pour un compte de la même boîte mail, prime refusée pour un compte suspendu, le même compte de retrait, y compris celui d'une demande de retrait, la même boîte mail ou des clips validés à risque élevé, base PGlite temporaire), retraits (migration 0015, compte enregistré avec la demande et gardé après un changement de compte, retrait sans compte seulement rejeté, frais qui atteignent le montant refusés à la demande et jamais payés, base PGlite temporaire), plafond par clip partagé par les liens d'un même envoi (validation et vues supplémentaires dans les deux ordres, lien seul, ancien lot déjà payé au-delà) ou par plateforme au choix de l'agence (chaque lien le sien, choix enregistré et modifiable, par clip par défaut, base PGlite temporaire), commission des ajouts de budget calculée sur le budget total et remboursement de fin de campagne borné à ce qui a été prélevé (petits ajouts, budget en partie dépensé, ancienne campagne, base PGlite temporaire), comptabilité de l'administration (commissions, primes du classement et de parrainage, campagnes de l'équipe, catégorie de chaque gain dans l'export, base PGlite temporaire), confirmations de l'équipe (clip et recours à risque élevé, retrait à risque, montant d'un retrait, d'une recharge ou d'une approbation de campagne changé pendant l'examen, base PGlite temporaire), paiement Chargily (signature et webhook sur une base PGlite temporaire, API de Chargily simulée), suivi des erreurs (sortes d'erreur, valeurs des requêtes SQL retirées, adresses des alertes), sauvegardes (chiffrement, fichier altéré ou mauvaise phrase secrète refusés ; avec TEST_DATABASE_URL et pg_dump : vraie sauvegarde et restauration vérifiée par un rôle sans droits de superutilisateur, base non vide refusée), en-têtes de sécurité (HSTS hors développement, politique de contenu des pages, empreintes des scripts de /espace, aucun attribut on…= dans l'application), soldes des clippers calculés en une requête pour l'état de l'équipe, identiques à ceux d'un seul compte (base PGlite temporaire)
npm run dev                                # puis, dans un autre terminal :
BASE_URL=http://localhost:3000 npx tsx tests/api-flow.mts   # parcours API complet
```

La CI (`.github/workflows/ci.yml`) lance ces contrôles à chaque pull request et à chaque envoi sur `main` : lint, TypeScript, migrations (appliquées deux fois sur une base PostgreSQL 16 vide, schéma du code identique aux migrations, données d'exemple, puis sauvegarde et restauration vérifiée de cette base), `npm test`, `npm run test:routes` sur PostgreSQL 16, `npm run build`, le démarrage de production (`scripts/check-production-start.mjs`) et la version autonome. La tâche « CI » résume l'ensemble : c'est le contrôle à exiger dans la protection de la branche `main` pour qu'une pull request en échec ne puisse pas être fusionnée.

Le parcours API crée une agence et un clipper, envoie des images, finance et approuve une campagne, en modifie, refuse, relance et supprime une autre, traite une demande de badge, vérifie les comptes TikTok et Instagram du clipper (mode simulé : lancez-le sans les clés des API), valide un clip publié sur deux plateformes, envoie les montants confirmés (recharge, approbation : refusés s'ils manquent ou diffèrent) et vérifie les paiements (dont le paiement en ligne simulé : lancez-le sans `CHARGILY_SECRET_KEY`), les rôles et la protection CSRF. Il lit le code de vérification renvoyé en développement : lancez-le contre `npm run dev`, pas contre `npm start`.

## Nom de la plateforme

Le nom affiché partout (accueil, application, PDF, emails, version autonome) vient d'un seul fichier, `brand.json` :

```json
{ "name": "ClipBoost", "slug": "clipboost" }
```

`name` est le nom affiché, `slug` sa version en minuscules (noms des fichiers exportés). Après une modification, relancez `npm run dev` ou `npm run build`. Côté serveur et accueil, le nom se lit avec `BRAND_NAME` (`lib/brand.ts`) ; dans l'application `/espace`, les textes écrivent `{brand}` et `t()` le remplace (`web/src/i18n.js`). Ce qui reste volontairement à part (adresses email, cookies, clés du navigateur, leçons de départ de l'Académie) est listé en tête de `lib/brand.ts`.

## Structure

```
brand.json           nom de la plateforme (voir « Nom de la plateforme »)
app/                 accueil (React) et routes API
components/landing/  sections de la page d'accueil
lib/server/          base de données, authentification, règles et services
lib/security-headers.ts  en-têtes de sécurité de toutes les réponses (lus par next.config.ts)
drizzle/             migrations SQL
scripts/             migrate, seed, relevé des vues (cron:views), sauvegarde et restauration de la base (db:backup, db:restore)
web/                 application /espace (JavaScript, sans framework) et version autonome (web/offline/)
  src/clipper/, src/admin/, src/agency/   un fichier par partie de chaque espace (01-commun.js, 02-…), collés dans l'ordre par web/build.mjs
tests/               tests des règles, des routes de l'API (tests/routes/) et du parcours API
.github/workflows/   CI : lint, TypeScript, migrations, sauvegarde et restauration, tests, build
```

## Reste à faire avant un lancement public

- Paiement en ligne des recharges par carte Visa ou Mastercard (Edahabia et CIB passent par Chargily Pay ; Visa / Mastercard sont encore confirmées à la main par l'équipe).
- Vérification de fond des agences avant le badge (documents, registre du commerce).
- Pages « Mentions légales » et « Aide et support » du menu du compte.
- Messagerie en direct : un nouveau message s'affiche quand les données sont rechargées (action, changement de page, rechargement) ; pas encore de mise à jour automatique (sondage ou WebSocket) ni de notification par email.
- Accès de production aux API des plateformes pour la vérification des comptes sociaux, le contrôle de propriété des vidéos et le relevé des vues (examen de l'application par Meta). TikTok : l'API Research, utilisée aujourd'hui pour la bio et les vues, est réservée par TikTok à la recherche non commerciale ; il faut passer à la connexion du clipper avec TikTok Login Kit (Display API), qui permettrait aussi le contrôle automatique de propriété (aujourd'hui fait par l'équipe).
- Relevé des vues : choisir l'hébergement de la tâche planifiée (Vercel Pro, ou planificateur externe avec Vercel Hobby : voir « Relevé automatique des vues et score de risque ») ; quand des clips sont reportés à chaque relevé (note dans la modération), lire plus de clips par relevé (appels groupés aux API, YouTube lisant plusieurs vidéos par appel), sans quoi chaque clip est relevé moins souvent que toutes les 6 heures.
- Relevé des vues des liens courts (`vm.tiktok.com`, `fb.watch`) : suivre la redirection pour trouver l'identifiant de la vidéo (ces clips sont aujourd'hui comptés en erreur quand la plateforme a ses clés).
- Pages légales (CGU, confidentialité) validées par un juriste.
- Sauvegardes : choisir le stockage privé des sauvegardes chiffrées et activer leur planification (crontab ou workflow proposé dans « Sauvegardes et restauration »), activer les sauvegardes de l'hébergeur de la base, puis faire un premier exercice de restauration avec une vraie sauvegarde de production.
- Surveillance : créer le contrôle de `GET /api/health` chez un service de surveillance extérieur et définir `ALERT_EMAIL`.
- Passage à Next.js 16 (version majeure, à préparer) : Next.js est figé en 15.5.29, qui corrige ses failles connues, mais embarque PostCSS 8.4.31, signalé par `npm audit` pour des CSS non fiables ; sans effet ici, où seul le CSS du projet est traité, à la construction. Les autres alertes de `npm audit` viennent d'outils de développement (`drizzle-kit` et son ancien `esbuild`), absents du serveur en production.
- Parrainage : contrôles anti-abus plus fins (même appareil ou même adresse IP à l'inscription, comptes de retrait proches, téléphone ou identité vérifiés par un service externe) ; aujourd'hui, une suspension, le même compte de retrait, la même boîte mail ou des clips validés à risque élevé privent de la prime, mais deux comptes d'une même personne avec deux boîtes mail et deux comptes de retrait différents ne sont pas reconnus.
- Académie : vidéos hébergées par ClipBoost (aujourd'hui un lien vers YouTube, TikTok…), suivi des leçons lues par chaque clipper.
- Factures : mentions fiscales (TVA, régime d'imposition) à faire valider par un comptable ; version arabe des PDF (police arabe à embarquer).
