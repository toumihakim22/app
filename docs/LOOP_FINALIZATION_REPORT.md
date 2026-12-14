# LOOP : rapport de finalisation

Ce rapport suit la transformation de ClipBoost en LOOP sur la branche `feature/loop-rebranding-finalization` (PR #31, brouillon). Il est mis à jour à chaque phase ; rien n'est fusionné dans `main` ni déployé.

Statuts utilisés :

- **CORRIGÉ ET TESTÉ** : modifié, et prouvé par un test réel (en local ou en CI).
- **MODIFIÉ MAIS NON TESTÉ EN RÉEL** : code prêt, mais le service réel n'a pas encore été appelé.
- **À VALIDER MANUELLEMENT** : demande une action ou un essai de votre part.
- **NON CORRIGÉ** : problème connu, encore présent.
- **NON APPLICABLE** : sans objet dans ce projet.

État au 14 décembre 2026 : phases 1 et 7 (points 1 à 6 et 8) faites. Les phases 2 à 6 (logo, site public, espaces, mobile, design system) attendent l'image de référence.

## A. Rapport de renommage (phase 1)

| Élément | Avant | Après | Statut |
|---|---|---|---|
| Nom affiché (accueil, `/espace`, titres, PDF, factures, reçus, e-mails, notifications, alertes) | ClipBoost | LOOP, via `brand.json` | CORRIGÉ ET TESTÉ |
| Noms des fichiers exportés | `clipboost-transactions-…csv`, `clipboost-registre-…csv` | `loop-…` | CORRIGÉ ET TESTÉ |
| Leçons de l'Académie (fr, en, ar) | « équipe ClipBoost », « profil ClipBoost » | LOOP, dans `lib/server/academy-lessons.ts` et en base par la migration 0028 | CORRIGÉ ET TESTÉ |
| Comptes de démo | `@clipboost.dz`, `Clipboost2026`, `AdminClip2026` | `@loop.demo`, `Loop2026`, `AdminLoop2026` | CORRIGÉ ET TESTÉ |
| Code de vérification des comptes sociaux | `CB-XXXX` | `LOOP-XXXX` pour les nouveaux codes ; les codes `CB-XXXX` déjà donnés restent valables | CORRIGÉ ET TESTÉ |
| Préférences du navigateur | `clipboost-theme`, `clipboost-lang`, `clipboost-ref` | `loop-…`, recopiées depuis les anciennes clés au premier affichage | MODIFIÉ MAIS NON TESTÉ EN RÉEL (essai dans un navigateur à faire avec les captures) |
| Projet Vercel du staging | `clipboost-staging` | `loop-staging` (jamais créé, donc sans effet) | CORRIGÉ ET TESTÉ |
| Version autonome | `clipboost-site.html` | `loop-site.html` | CORRIGÉ ET TESTÉ |
| Nom des sauvegardes | `clipboost-AAAAMMJJ-….backup` | `loop-…` ; les anciennes restent reconnues et triées par date | CORRIGÉ ET TESTÉ |
| README, `docs/`, commentaires | ClipBoost | LOOP | CORRIGÉ ET TESTÉ |
| Logo, favicon, couleurs | Symbole « play » violet | En attente de l'image de référence (phase 2) | NON CORRIGÉ |
| Manifeste PWA, icônes d'application, pages 404 et 500 | Absents | À créer avec le logo | NON CORRIGÉ |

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
| 9. Isolation du staging | MODIFIÉ MAIS NON TESTÉ EN RÉEL | Projet Vercel séparé (`loop-staging`), base Neon séparée, clé Chargily réelle refusée, recherche des secrets dans le build. | En attente du secret `STAGING_ENV` |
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
| `npm test` (PGlite et PostgreSQL 16) | 191 tests réussis (182 avant la mission, 9 ajoutés) |
| `npm run test:routes` (PostgreSQL 16) | 102 tests réussis (95 avant la mission, 7 ajoutés) |
| Migrations sur une base vide, rejouées, `drizzle-kit check`, données de démo | Réussi ; aucune leçon ne contient encore « ClipBoost » |
| `npm run build`, démarrage de production, version autonome | Réussi |
| CI GitHub de la PR #31 | Verte |

Tests ajustés, jamais désactivés : largeur du mot LOOP dans le PDF, adresses de démo, format `LOOP-XXXX` du code de bio, et un test qui simulait une production sans `CRON_SECRET` (impossible : le serveur refuse de démarrer sans elle).

### Dépendances vulnérables (`npm audit`)

| Paquet | Gravité | Origine | Statut |
|---|---|---|---|
| `postcss` 8.4.31 | Élevée | Copie interne de Next.js 15.5.29, utilisée seulement au build, sur le CSS du dépôt | NON CORRIGÉ : la correction proposée est Next.js 16, une version majeure ; pas de mise à jour sans analyse de compatibilité |
| `next` | Moyenne | Même cause (postcss) | NON CORRIGÉ, même raison |
| `drizzle-kit`, `esbuild`, `@esbuild-kit/*` | Moyenne | Outil de développement (générateur de migrations), jamais en production | NON CORRIGÉ : faible risque, outil local |

### Problèmes restants

Les phases 2 à 6 (identité visuelle, site public, espaces, mobile, design system) attendent l'image de référence. Les phases 8 et 9 se complètent avec les captures et les essais réels.

## C. Actions qui demandent vos accès

| Action | Pour quoi |
|---|---|
| Envoyer l'image de référence | Logo, site public, espaces |
| Dire si le dépôt doit rester public | Visibilité du code ; la protection de `main` n'est gratuite qu'en public |
| Choisir un domaine LOOP et le vérifier chez Resend | Envoi réel des e-mails |
| Créer le secret `STAGING_ENV` (Vercel, Neon, Resend) | Staging réel, points 9 et intégrations |
| Compte Cloudflare R2 et ses 6 secrets | Point 10 |
| Clé YouTube, clé de test Chargily, identifiants Google, Apple et Discord | Essais réels des intégrations |
