# LOOP : rapport de finalisation

Ce rapport suit la transformation de ClipBoost en LOOP sur la branche `feature/loop-rebranding-finalization` (PR #31, brouillon). Il est mis à jour à chaque phase ; rien n'est fusionné dans `main` ni déployé.

Statuts utilisés :

- **CORRIGÉ ET TESTÉ** : modifié, et prouvé par un test réel (en local ou en CI).
- **MODIFIÉ MAIS NON TESTÉ EN RÉEL** : code prêt, mais le service réel n'a pas encore été appelé.
- **À VALIDER MANUELLEMENT** : demande une action ou un essai de votre part.
- **NON CORRIGÉ** : problème connu, encore présent.
- **NON APPLICABLE** : sans objet dans ce projet.

État au 14 décembre 2026 (soir) : phases 1, 3, 4, 5, 6, 7 et 9 faites ; la phase 8 est décrite honnêtement (aucune intégration n'est testée en réel). Le logo (phase 2) est arrivé le 15 décembre : votre symbole (boucle infinie avec triangle « play ») et le slogan « CREATE. PUBLISH. EARN » sont en place partout (voir section D).

## A. Rapport de renommage (phase 1)

| Élément | Avant | Après | Statut |
|---|---|---|---|
| Nom affiché (accueil, `/espace`, titres, PDF, factures, reçus, e-mails, notifications, alertes) | ClipBoost | LOOP, via `brand.json` | CORRIGÉ ET TESTÉ |
| Noms des fichiers exportés | `clipboost-transactions-…csv`, `clipboost-registre-…csv` | `loop-…` | CORRIGÉ ET TESTÉ |
| Leçons de l'Académie (fr, en, ar) | « équipe ClipBoost », « profil ClipBoost » | LOOP, dans `lib/server/academy-lessons.ts` et en base par la migration 0028 | CORRIGÉ ET TESTÉ |
| Comptes de démo | `@clipboost.dz`, `Clipboost2026`, `AdminClip2026` | `@loop.demo`, `Loop2026`, `AdminLoop2026` | CORRIGÉ ET TESTÉ |
| Code de vérification des comptes sociaux | `CB-XXXX` | `LOOP-XXXX` pour les nouveaux codes ; les codes `CB-XXXX` déjà donnés restent valables | CORRIGÉ ET TESTÉ |
| Préférences du navigateur | `clipboost-theme`, `clipboost-lang`, `clipboost-ref` | `loop-…`, recopiées depuis les anciennes clés au premier affichage | CORRIGÉ ET TESTÉ (Chromium, 15 décembre : thème sombre, langue anglaise et code de parrainage repris sur le site et dans l'espace, anciennes clés effacées, une clé `loop-…` déjà présente n'est pas écrasée) |
| Projet Vercel du staging | `clipboost-staging` | `loop-staging` (jamais créé, donc sans effet) | CORRIGÉ ET TESTÉ |
| Version autonome | `clipboost-site.html` | `loop-site.html` | CORRIGÉ ET TESTÉ |
| Nom des sauvegardes | `clipboost-AAAAMMJJ-….backup` | `loop-…` ; les anciennes restent reconnues et triées par date | CORRIGÉ ET TESTÉ |
| README, `docs/`, commentaires | ClipBoost | LOOP | CORRIGÉ ET TESTÉ |
| Logo, favicon, couleurs | Symbole « play » violet | Votre symbole LOOP orange + slogan « CREATE. PUBLISH. EARN » | CORRIGÉ ET TESTÉ |
| Manifeste PWA, icônes d'application, pages 404 et 500 | Absents | `app/manifest.ts`, icônes 192, 512, « maskable » et Apple 180 ; pages 404 et 500 trilingues | CORRIGÉ ET TESTÉ |

### Éléments laissés à l'ancien nom, et pourquoi

| Élément | Raison |
|---|---|
| Cookies `cb_session` et `cb_device` | Les renommer déconnecterait tous les comptes. Invisibles pour l'utilisateur. |
| Compte `clipboost` du registre comptable | Valeur enregistrée dans `ledger_entries` ; la changer demanderait une migration des écritures comptables. L'écran affiche « LOOP ». |
| Verrous PostgreSQL (`clipboost-documents…`, `clipboost-weekly-leaderboard`) | Noms internes ; les changer pendant un déploiement pourrait laisser deux versions sans verrou commun. |
| `window.__CLIPBOOST_OFFLINE__`, `window.clipboostTheme`, clé `clipboost-offline-v…` | Noms internes de la version autonome. |
| Adresse `no-reply@clipboost.dz` (expéditeur par défaut en développement) et exemples `https://clipboost.dz` | Domaine : pas de changement sans votre accord. En production, `EMAIL_FROM` est obligatoire. |
| Migrations 0000 à 0027 | Déjà appliquées : on ne les modifie jamais. La migration 0028 corrige le texte. |
| Notifications, messages et journaux déjà écrits en base | C'est un historique ; il reste tel quel. |
| Nom du paquet `clipper-dashboard`, base locale `clipboost` de `drizzle.config.ts` | Techniques, invisibles ; les changer casserait les environnements locaux existants. |
| Mention « Fait en Algérie » et drapeau sur l'écran de connexion de `/espace` | Choix antérieur : seul l'accueil public est neutre. |

## B. Rapport technique

### Points de l'audit du 14 décembre

| Point | Statut | Ce qui a été fait | Preuve |
|---|---|---|---|
| 1. Consommation atomique des codes | CORRIGÉ ET TESTÉ | Essai compté en une requête avant d'être jugé ; bon code effacé seulement par une requête qui exige son empreinte (`consumeCode`, `lib/server/services/accounts.ts`). | `tests/routes/codes.test.ts` sur PostgreSQL 16 : 10 essais simultanés, 5 comptés ; bon code envoyé 5 fois en même temps, un seul compte. Ces tests échouent sur l'ancien code. |
| 2. HMAC des codes | CORRIGÉ ET TESTÉ | HMAC-SHA256 de « email:but:code » avec une clé hors de la base : `CODE_SECRET`, sinon dérivée de `CRON_SECRET` (HKDF) ; comparaison à temps constant (`lib/server/codes.ts`). | `tests/codes.test.ts`, `tests/routes/codes.test.ts` |
| 3. Clé Chargily de test en production | CORRIGÉ ET TESTÉ | Refusée au démarrage de production, sur Vercel comme ailleurs ; seuls les déploiements preview et development (dont le staging) la gardent (`lib/server/config.ts`). | `tests/config.test.ts`, `scripts/check-production-start.mjs` |
| 4. Signature OAuth | CORRIGÉ ET TESTÉ (avec des clés de test) ; MODIFIÉ MAIS NON TESTÉ EN RÉEL avec Google et Apple | Signature RS256 de l'id_token vérifiée avec les clés publiques du fournisseur (`lib/server/jwt.ts`), avant l'émetteur, l'audience, l'expiration et le nonce. « none » et HS256 refusés. Discord n'a pas d'id_token (sans objet). | `tests/jwt.test.ts` ; les vraies clés publiques de Google ont été lues et chargées. Un vrai essai de connexion attend les identifiants. |
| 5. Protection CSRF | CORRIGÉ ET TESTÉ | En plus du contrôle d'Origin et des cookies SameSite=Lax : sans Origin, `Sec-Fetch-Site` cross-site ou same-site est refusé (`route()`, `lib/server/http.ts`). | `tests/routes/origine-ip.test.ts` |
| 6. Proxys de confiance et adresse IP | CORRIGÉ ET TESTÉ | Sur Vercel, `X-Vercel-Forwarded-For` (Vercel réécrit ces en-têtes, d'après sa documentation) ; ailleurs, l'entrée du proxy de confiance (`TRUSTED_PROXY_HOPS`, 1 par défaut) ; valeur validée (`clientIp`). | `tests/routes/origine-ip.test.ts` : changer l'adresse inventée ne contourne plus la limite de connexion. |
| 7. Protection de main | CORRIGÉ ET TESTÉ | Règle « Protection de main » créée par vous le 14 décembre, active, sans exception (bypass) : suppression interdite, force push interdit, pull request obligatoire (0 approbation), contrôle « CI » (GitHub Actions) obligatoire avant fusion. | Règle relue par l'API GitHub (`rulesets/29501847` et `rules/branches/main`) le 14 décembre. Pas de tentative de push direct sur `main`, volontairement. Si le dépôt redevient privé sans GitHub Pro, la règle cesse de s'appliquer. |
| 8. Secrets dans l'historique Git | CORRIGÉ ET TESTÉ | gitleaks 8.30.0 sur toutes les branches : 10 alertes, toutes des valeurs factices des tests (`re_test_123456789`, `secret-de-la-ci-…`). Aucun secret réel. | Analyse du 14 décembre |
| 9. Isolation du staging | CORRIGÉ ET TESTÉ | Staging en ligne depuis le 14 décembre (https://loop-staging-loop-0990.vercel.app) : projet Vercel séparé (`loop-staging`, offre gratuite), base Neon séparée, clé Chargily réelle refusée, tous les e-mails vers une seule boîte, en-tête « noindex ». | Workflow « Staging » sur GitHub Actions, 14 décembre : vérification après déploiement au vert, puis « tester » : 31 réussis, 0 en échec, 3 non testés (vrai clip YouTube, ses gains, page de test Chargily) ; aucun des 6 secrets retrouvé dans les 4 pages et leurs 11 fichiers. |
| 10. Sauvegarde R2 et restauration | MODIFIÉ MAIS NON TESTÉ EN RÉEL | Script prouvé sur un simulateur S3 ; la sauvegarde de nuit est rouge tant que les 6 secrets R2 manquent. | En attente du compte Cloudflare R2 |

### Nouvelles variables d'environnement (facultatives)

| Variable | Rôle | Si absente |
|---|---|---|
| `CODE_SECRET` | Clé du HMAC des codes e-mail (32 caractères au moins) | Clé dérivée de `CRON_SECRET` |
| `TRUSTED_PROXY_HOPS` | Hors de Vercel : nombre de proxys de confiance (1 à 5) | 1 |

### Tests exécutés

| Contrôle | Résultat |
|---|---|
| ESLint, TypeScript | Sans erreur |
| `npm test` (PGlite et PostgreSQL 16) | 193 tests réussis (182 avant la mission, 11 ajoutés) |
| `npm run test:routes` (PostgreSQL 16) | 102 tests réussis (95 avant la mission, 7 ajoutés) |
| Migrations sur une base vide, rejouées, `drizzle-kit check`, données de démo | Réussi ; aucune leçon ne contient encore « ClipBoost » |
| `npm run build`, démarrage de production, version autonome | Réussi |
| Accessibilité (axe-core, WCAG 2.1 AA) | 0 violation sur 11 pages : accueil fr, en, ar en clair et sombre, 404, connexion, inscription, espaces clipper et agence |
| Erreurs dans la console du navigateur | Aucune sur ces pages |
| CI GitHub de la PR #31 | Verte |

Tests ajustés, jamais désactivés : largeur du mot LOOP dans le PDF, adresses de démo, format `LOOP-XXXX` du code de bio, et un test qui simulait une production sans `CRON_SECRET` (impossible : le serveur refuse de démarrer sans elle).

### Dépendances vulnérables (`npm audit`)

| Paquet | Gravité | Origine | Statut |
|---|---|---|---|
| `postcss` 8.4.31 | Élevée | Copie interne de Next.js 15.5.29, utilisée seulement au build, sur le CSS du dépôt | NON CORRIGÉ : la correction proposée est Next.js 16, une version majeure ; pas de mise à jour sans analyse de compatibilité |
| `next` | Moyenne | Même cause (postcss) | NON CORRIGÉ, même raison |
| `drizzle-kit`, `esbuild`, `@esbuild-kit/*` | Moyenne | Outil de développement (générateur de migrations), jamais en production | NON CORRIGÉ : faible risque, outil local |

### Problèmes restants

- Logo : à valider à l'œil sur un vrai téléphone (icône ajoutée à l'écran d'accueil) une fois le staging redéployé.
- Intégrations réelles (phase 8) : voir la section E.
- Relevé des vues du staging toutes les heures (GitHub Actions) : au 15 décembre 9 h UTC, GitHub ne l'avait encore lancé aucune fois depuis la fusion de la veille (seulement le lancement à la main). GitHub retarde déjà de 10 à 13 heures la sauvegarde de nuit de ce dépôt. Le bouton « Relever les vues maintenant » de l'admin reste la voie sûre sur le staging.
- Dépendances signalées par `npm audit` : voir le tableau ci-dessus.

## D. Identité, site public, espaces, mobile (phases 2 à 6)

| Élément | Statut | Détail | Preuve |
|---|---|---|---|
| Palette LOOP (noir, gris, orange, crème, vert, rouge) | CORRIGÉ ET TESTÉ | Valeurs des tokens remplacées dans `app/theme.css` et `app/dark.css`, noms inchangés : tout le site, les trois espaces, le PDF des factures et reçus, la couleur de la barre du navigateur passent au noir et à l'orange, en clair et en sombre. Texte **noir** sur l'orange (6,9:1) ; orange foncé `#C2410C` pour le texte et le focus sur fond clair (5,2:1). | Contrastes calculés (tableau dans `docs/design-system.md`) ; axe-core : 0 violation WCAG 2.1 AA sur 11 pages |
| Logo et ses variantes (horizontal, vertical, symbole, blanc, noir, favicon, icône d'app, `public/brand/`) | CORRIGÉ ET TESTÉ | Votre fichier (2 tracés, couleur `#FA4616`, sans script) est repris tel quel, recadré seulement. Slogan « CREATE. PUBLISH. EARN » en petit sous LOOP : site public, espaces clipper, agence et admin, pages 404 et 500, version autonome, en-tête des factures et reçus PDF. 17 fichiers dans `public/brand/` (13 SVG, 4 PNG), toutes régénérées par `scripts/brand/generate.py` depuis `brand.json` (texte vectorisé, aucune police à charger). Manifeste et icônes d'application. Le `#FA4616` de votre logo diffère un peu de l'orange de la palette (`#FF6B00`) : gardé tel quel, c'est votre fichier. Contraste du symbole : 3,5:1 sur blanc, 3,1:1 sur crème, 5,6:1 sur noir (au-dessus de 3:1). | Build de production : `/manifest.webmanifest` et les icônes répondent 200 ; test du dessin PDF (`tests/documents.test.ts`) ; captures 01 à 16 refaites |
| Menu du site public | CORRIGÉ ET TESTÉ | Produit, Créateurs, Annonceurs, Tarifs, Ressources, Se connecter, Commencer (en, ar traduits) ; menu mobile avec les mêmes liens. | `tests/landing.test.ts` (ancres des sections) ; captures 01 à 04 |
| Accroche | CORRIGÉ ET TESTÉ | « Créez. Connectez. Grandissez. » / « Create. Connect. Grow. » / « اصنع. تواصل. انمُ. », sous-titre « L'économie des créateurs, accessible à tous. », boutons « Commencer gratuitement » et « Voir la démo ». | Captures 01 à 04 |
| « Voir la démo » | À VALIDER MANUELLEMENT | Descend à la section Produit (étapes et maquette marquée « Exemple »). Aucune vidéo LOOP n'existe : l'ancienne vidéo porte le nom ClipBoost. À vous de dire si une vidéo est voulue. | |
| Bande de chiffres | CORRIGÉ ET TESTÉ | Les chiffres d'audience inventés (« 12 400+ clippers », « 3,2 M vues ») présentés comme réels ont été remplacés par des règles vraies : 4 plateformes, 3 langues, 0 DA pour s'inscrire, 3 jours de contrôle. | Test « accueil honnête » |
| Sections Créateurs et Annonceurs | CORRIGÉ ET TESTÉ | « Transformez votre contenu en vraies opportunités. » ; annonceurs sur panneau noir. Retrait de « des centaines de créateurs prêts » (non vérifiable) et de « résultats en temps réel » (les vues sont relevées à intervalles). | Captures 01, 02 |
| Section Plateformes | CORRIGÉ ET TESTÉ | YouTube Shorts et Instagram : « Relevé automatique » (API officielles) ; TikTok et Facebook : « Relevé par l'équipe ». Phrase claire : tant que les accès officiels ne sont pas actifs, l'équipe relève les vues à la main. | Test « accueil honnête » ; capture 06 |
| Section Tarifs | CORRIGÉ ET TESTÉ | Seulement les offres existantes : créateurs gratuit, retrait standard gratuit dès 2 000 DA, instantané 2 % (min. 100 DA), 3 jours de contrôle ; annonceurs 15 % de commission ajoutée au budget, budget minimum 50 000 DA. Aucun prix modifié. | Test : valeurs identiques à `DEFAULT_SETTINGS` ; capture 05 |
| Témoignages | CORRIGÉ ET TESTÉ | Toujours marqués « Témoignages illustratifs » ; le titre « Ils utilisent déjà LOOP » (faux avant le lancement) devient « Ce que LOOP peut vous apporter ». | |
| Pages 404 et 500 | CORRIGÉ ET TESTÉ | En français, anglais et arabe, avec liens vers l'accueil et l'espace ; « Réessayer » sur la 500 ; statut 404 et « noindex ». | Build de production local : `/xyz`, `/en/xyz`, `/a/b/c` → 404 ; page d'essai qui lève une erreur → 500 (page retirée) ; capture 16 |
| Espaces clipper, agence, admin | CORRIGÉ ET TESTÉ | Aucune page réécrite : la palette s'applique par les tokens. Vérifiés en clair, en sombre, sur ordinateur et sur téléphone (barre de navigation du bas). | Captures 07 à 15 ; axe-core 0 violation ; aucune erreur dans la console |
| Version autonome (fichier HTML) | CORRIGÉ ET TESTÉ | `npm run build:offline` → `web/dist/loop-site.html` (2,2 Mo), avec les nouvelles sections. | Ouverte dans Chromium, sans erreur |
| Contraste de l'orange pour un élément graphique seul | CORRIGÉ ET TESTÉ | L'orange `#FF6B00` sur blanc ne faisait que 2,9:1. Nouveau token `brand-solid` : `#D95400` en clair (4,0:1 sur blanc, 3,55:1 sur crème), `#FF6B00` en sombre (6,9:1), pour l'interrupteur activé, la case cochée, la barre de progression, les pastilles « non lu » et le repère d'onglet. Les boutons orange (texte noir dessus) ne changent pas. | Couleurs relues dans Chromium (clair `rgb(217, 84, 0)`, sombre `rgb(255, 107, 0)`) ; axe-core : 0 violation sur 11 pages |

Captures (Chromium, 1440 × 900 et téléphone 390 × 844) : `docs/captures/`, 16 fichiers : accueil (clair, sombre, mobile, arabe), tarifs, plateformes, connexion, inscription (ordinateur et mobile), espaces clipper, agence et admin (ordinateur et mobile), page 404. Données de démonstration seulement.

## E. Intégrations (phase 8)

Le conteneur de travail ne peut pas joindre ces services. Depuis le 14 décembre, le staging gratuit (GitHub Actions) a appelé pour de vrai Neon et Resend ; les autres attendent leurs clés.

| Intégration | Statut | Ce qui manque |
|---|---|---|
| YouTube (vues) | MODIFIÉ MAIS NON TESTÉ EN RÉEL | Clé API YouTube |
| Instagram (Reels des comptes pro) | MODIFIÉ MAIS NON TESTÉ EN RÉEL | Application Meta et sa vérification |
| Facebook | NON APPLICABLE pour le relevé automatique | L'API ne donne pas les vues d'un autre compte : relevé par l'équipe, annoncé ainsi sur le site |
| TikTok | NON APPLICABLE pour le relevé automatique | Pas d'API branchée : relevé par l'équipe, annoncé ainsi sur le site |
| Connexion Google et Apple (signature vérifiée) | MODIFIÉ MAIS NON TESTÉ EN RÉEL | Identifiants OAuth |
| Discord | MODIFIÉ MAIS NON TESTÉ EN RÉEL | Identifiants OAuth |
| Paiements Chargily | MODIFIÉ MAIS NON TESTÉ EN RÉEL | Clé de test Chargily ; aucun paiement réel déclenché |
| E-mails Resend | CORRIGÉ ET TESTÉ sur le staging (3 e-mails acceptés par Resend avec son expéditeur de test, vers votre boîte) ; MODIFIÉ MAIS NON TESTÉ EN RÉEL avec une adresse LOOP | Un domaine LOOP vérifié chez Resend, pour écrire à d'autres adresses que la vôtre |
| Sauvegarde R2 | MODIFIÉ MAIS NON TESTÉ EN RÉEL | Compte Cloudflare R2 |

## C. Actions qui demandent vos accès

| Action | Pour quoi |
|---|---|
| Dire si le dépôt doit rester public | Visibilité du code ; la protection de `main` n'est gratuite qu'en public |
| Choisir un domaine LOOP et le vérifier chez Resend | Envoi réel des e-mails |
| Compte Cloudflare R2 et ses 6 secrets | Point 10 |
| Clé YouTube, clé de test Chargily, identifiants Google, Apple et Discord | Essais réels des intégrations |
