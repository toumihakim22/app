// Textes du serveur en anglais (réponses d'erreur de l'API, notifications, journal d'activité, libellés d'opérations).
// Ils arrivent en français et sont traduits à l'affichage par tServer() (web/src/i18n.js) : entrée exacte d'abord,
// sinon le premier motif de I18N_RX.en qui correspond ($1, $2… sont eux-mêmes passés à tServer : statuts, moyens
// de paiement et montants « 1 200 DA » cités dans un texte sont donc traduits aussi). Motifs du plus précis au plus général.
// Sources : lib/server/** (services, validation, http, auth, media, rules), app/api/**, web/offline/** et les deux seeds.

Object.assign(I18N.en, {
  // ---------- Erreurs génériques (lib/server/http.ts, web/offline/server.ts, web/src/data.js) ----------
  "Accès refusé": "Access denied",
  "Introuvable": "Not found",
  "Origine non autorisée": "Origin not allowed",
  "Données invalides": "Invalid data",
  "Erreur interne du serveur": "Internal server error",
  "Corps de requête JSON attendu": "A JSON request body is expected",
  "Trop de tentatives, réessayez dans quelques minutes": "Too many attempts, please try again in a few minutes",
  "Connexion au serveur impossible. Vérifiez votre connexion internet.": "Unable to reach the server. Check your internet connection.",
  "Une erreur est survenue, réessayez.": "Something went wrong, please try again.",
  "Espace de stockage du navigateur plein : choisissez une image plus légère.": "Browser storage is full: choose a smaller image.",

  // ---------- Session, connexion, inscription, mot de passe ----------
  "Veuillez vous connecter": "Please log in",
  "Votre compte est suspendu": "Your account is suspended",
  "Votre compte est suspendu. Contactez le support.": "Your account is suspended. Please contact support.",
  "Code expiré, demandez-en un nouveau": "Code expired, request a new one",
  "Trop d'essais, demandez un nouveau code": "Too many tries, request a new code",
  "Un code vient d'être envoyé à cette adresse. Patientez une minute avant d'en demander un autre.": "A code was just sent to this address. Please wait a minute before requesting another one.",
  "L'email n'a pas pu être envoyé. Réessayez dans quelques minutes.": "The email could not be sent. Please try again in a few minutes.",
  "Code incorrect": "Incorrect code",
  "Code incorrect ou expiré": "Incorrect or expired code",
  "Connexion expirée : saisissez à nouveau votre mot de passe": "Login expired: please enter your password again",
  "Clé de la double authentification invalide": "Invalid two-factor authentication key",
  "Les inscriptions sont momentanément fermées": "Sign-ups are temporarily closed",
  "Un compte existe déjà avec cet email": "An account already exists with this email",
  "Le mot de passe doit contenir au moins 8 caractères, dont une lettre et un chiffre": "Your password must be at least 8 characters long and include a letter and a number",
  "Le nouveau mot de passe doit contenir au moins 8 caractères, dont une lettre et un chiffre": "Your new password must be at least 8 characters long and include a letter and a number",
  "Email ou mot de passe incorrect": "Incorrect email or password",
  "{brand} est en maintenance, réessayez plus tard": "{brand} is under maintenance, please try again later",
  "{brand} est en maintenance, réessayez plus tard.": "{brand} is under maintenance, please try again later.",
  "Mot de passe actuel incorrect": "Current password is incorrect",
  // Connexion Google, Apple ou Discord simulée (version autonome, POST /api/auth/oauth/demo).
  "Les comptes administrateurs se connectent avec leur mot de passe.": "Administrator accounts sign in with their password.",
  "Ce compte est suspendu.": "This account is suspended.",
  "Aucun compte {brand} n'est associé à cette adresse. Inscrivez-vous d'abord.": "No {brand} account is linked to this address. Please sign up first.",
  "Les inscriptions sont fermées pour le moment.": "Sign-ups are closed for now.",

  // ---------- Validation des formulaires (lib/server/validation.ts) ----------
  "Adresse email invalide": "Invalid email address",
  "Mot de passe obligatoire": "Password is required",
  "Le code contient 6 chiffres": "The code has 6 digits",
  "Vous devez accepter les conditions d'utilisation": "You must accept the terms of use",
  "Nom manquant": "Name is missing",
  "Nom obligatoire": "Name is required",
  "Nom trop long": "Name is too long",
  "Pays manquant": "Country is missing",
  "Pays obligatoire": "Country is required",
  "Pays trop long": "Country is too long",
  "Titre manquant": "Title is missing",
  "Titre obligatoire": "Title is required",
  "Titre trop long": "Title is too long",
  "Lien manquant": "Link is missing",
  "Lien obligatoire": "Link is required",
  "Lien trop long": "Link is too long",
  "Motif manquant": "Reason is missing",
  "Motif obligatoire": "Reason is required",
  "Motif trop long": "Reason is too long",
  "Tarif invalide": "Invalid rate",
  "Tarif trop élevé": "Rate is too high",
  "Budget invalide": "Invalid budget",
  "Budget trop élevé": "Budget is too high",
  "Seuil minimum invalide": "Invalid minimum payout",
  "Seuil minimum trop élevé": "Minimum payout is too high",
  "Plafond invalide": "Invalid payout cap",
  "Plafond trop élevé": "Payout cap is too high",
  "Montant invalide": "Invalid amount",
  "Montant trop élevé": "Amount is too high",
  "Catégorie manquante": "Category is missing",
  "Précisez la catégorie": "Specify the category",
  "Catégorie trop longue (30 caractères maximum)": "Category is too long (30 characters maximum)",
  "Tarif minimum : 20 DA pour 1 000 vues": "Minimum rate: 20 DA per 1,000 views",
  "Choisissez au moins une plateforme": "Choose at least one platform",
  "Plateforme en double": "Duplicate platform",
  "Plateforme inconnue": "Unknown platform",
  "Motif trop long (300 caractères maximum)": "Reason is too long (300 characters maximum)",
  "Motif trop long (200 caractères maximum)": "Reason is too long (200 characters maximum)",
  "Message trop long (300 caractères maximum)": "Message is too long (300 characters maximum)",
  "Ajoutez le lien de votre clip": "Add your clip's link",
  "Un seul lien par plateforme": "Only one link per platform",
  "Le même lien est indiqué deux fois": "The same link is entered twice",
  "La même vidéo est indiquée deux fois": "The same video is entered twice",
  "Recharge minimum : 10 000 DA": "Minimum top-up: 10,000 DA",
  "Moyen de paiement inconnu": "Unknown payment method",
  // Paiement en ligne des recharges (Chargily Pay : lib/server/services/payments.ts, web/offline/payments.ts)
  "Carte Edahabia ou CIB : utilisez le paiement en ligne": "Edahabia or CIB card: use online payment",
  "Paiement en ligne : carte Edahabia ou CIB": "Online payment: Edahabia or CIB card",
  "Paiement en ligne indisponible pour le moment : réessayez ou payez par virement bancaire": "Online payment is unavailable right now: try again or pay by bank transfer",
  "Paiement introuvable": "Payment not found",
  "Ce paiement a déjà été traité": "This payment has already been processed",
  "Paiement simulé indisponible : le paiement en ligne est configuré": "Simulated payment unavailable: online payment is configured",
  "Paiement en ligne non configuré": "Online payment is not configured",
  "Signature invalide": "Invalid signature",
  "Événement invalide": "Invalid event",
  "Montant du paiement inattendu": "Unexpected payment amount",
  "Paiement en ligne : confirmé automatiquement par Chargily": "Online payment: confirmed automatically by Chargily",
  "Image invalide": "Invalid image",
  "Image invalide (JPEG, PNG ou WebP)": "Invalid image (JPEG, PNG or WebP)",
  "Image trop lourde (1,5 Mo maximum)": "Image is too large (1.5 MB maximum)",
  "Image introuvable": "Image not found",
  // Messages par défaut de zod si la langue française de zod est activée (z.config(z.locales.fr())).
  "adresse e-mail invalide": "Invalid email address",
  "Entrée invalide": "Invalid input",

  // ---------- Campagnes ----------
  "Campagne introuvable": "Campaign not found",
  "Indiquez la marque": "Enter the brand",
  "Le plafond doit être supérieur au seuil minimum": "The payout cap must be higher than the minimum payout",
  "Le plafond par clip ne peut pas dépasser le budget": "The payout cap per clip cannot exceed the budget",
  "Le plafond par plateforme ne peut pas dépasser le budget": "The payout cap per platform cannot exceed the budget",
  "Choix du plafond inconnu": "Unknown payout cap option",
  "Cette campagne ne peut plus être modifiée": "This campaign can no longer be edited",
  "Cette campagne ne peut pas être supprimée": "This campaign cannot be deleted",
  "Action impossible sur cette campagne": "This action isn't possible on this campaign",
  "Seule une campagne en attente peut être refusée": "Only a pending campaign can be rejected",
  "Indiquez le motif du refus": "Enter the reason for the rejection",
  "Cette campagne est close": "This campaign is closed",
  "Cette campagne n'accepte pas de nouveaux clippers": "This campaign isn't accepting new clippers",
  "Cette campagne n'accepte plus de clips": "This campaign is no longer accepting clips",

  // ---------- Clips ----------
  "Rejoignez la campagne avant de soumettre un clip": "Join the campaign before submitting a clip",
  "Ce lien a déjà été soumis": "This link has already been submitted",
  "Cette vidéo a déjà été soumise": "This video has already been submitted",
  "Ce clip est un doublon : la même vidéo a déjà été soumise sous un autre lien. Il ne peut pas être validé.": "This clip is a duplicate: the same video has already been submitted under another link. It can't be approved.",
  "Lien invalide": "Invalid link",
  "Clip introuvable": "Clip not found",
  "Le nombre de vues ne peut pas diminuer": "The view count cannot go down",
  // Propriété de la vidéo d'un clip (contrôle à l'envoi, lib/server/rules.ts : ownershipDecision).
  "Propriété de la vidéo non vérifiée par l'API : vérifiez qu'elle vient du compte vérifié du clipper et qu'elle a été publiée après la mise en ligne de la campagne, puis confirmez-le pour valider ce clip": "The API didn't verify who owns this video: check that it comes from the clipper's verified account and was published after the campaign went live, then confirm it to approve this clip",
  "La propriété de cette vidéo est déjà vérifiée": "Ownership of this video is already verified",
  "Confirmez avoir vérifié la propriété de la vidéo": "Confirm that you checked who owns the video",
  "Clip soumis avant le contrôle de propriété : propriété à vérifier par l'équipe": "Clip submitted before the ownership check: ownership to be checked by the team",
  "Relevé planifié désactivé : définissez CRON_SECRET": "Scheduled tracking disabled: set CRON_SECRET",
  "Un relevé des vues est déjà en cours. Réessayez dans quelques minutes.": "A view check is already running. Please try again in a few minutes.",
  "Ce clip a déjà été traité": "This clip has already been reviewed",
  // Recours (lib/server/services/appeals.ts, validation.ts : appealSchema, reviewAppealSchema)
  "Message manquant": "Message is missing",
  "Expliquez votre contestation en 20 caractères au moins": "Explain your appeal in at least 20 characters",
  "Message trop long (1 000 caractères maximum)": "Message is too long (1,000 characters maximum)",
  "Ajoutez une capture d'écran comme preuve": "Add a screenshot as proof",
  "Indiquez votre décision": "Give your decision",
  "Indiquez le motif de votre décision (3 caractères minimum)": "Give the reason for your decision (3 characters minimum)",
  "Seul un clip refusé peut être contesté": "Only a rejected clip can be appealed",
  "Vous avez déjà contesté ce clip": "You have already appealed this clip",
  "Recours introuvable": "Appeal not found",
  "Ce recours a déjà été traité": "This appeal has already been reviewed",
  "Cette campagne est terminée : ce clip ne peut plus être validé": "This campaign has ended: this clip can no longer be approved",

  // ---------- Comptes sociaux des clippers (lib/server/services/social.ts, validation.ts) ----------
  "Identifiant manquant": "Username is missing",
  "Identifiant obligatoire": "Username is required",
  "Identifiant trop long": "Username is too long",
  "Identifiant invalide : lettres, chiffres, points, tirets ou tirets bas (60 signes au plus)": "Invalid username: letters, numbers, dots, hyphens or underscores (60 characters max)",
  "Ce compte est déjà vérifié par un autre clipper": "This account is already verified by another clipper",
  "Ce compte a été modifié entre-temps : réessayez": "This account was changed in the meantime: please try again",
  "Ce compte est déjà vérifié": "This account is already verified",
  "Compte introuvable": "Account not found",

  // ---------- Portefeuille, crédit, transactions ----------
  "Ajoutez d'abord un moyen de retrait (BaridiMob, CCP ou RIB) dans votre profil": "First add a payout method (BaridiMob, CCP or RIB) to your profile",
  "Transaction introuvable": "Transaction not found",
  // Factures et reçus PDF, export CSV (lib/server/services/documents.ts, validation.ts : exportSchema)
  "Aucun document pour cette transaction": "No document for this transaction",
  "Type de transaction invalide": "Invalid transaction type",
  "Statut invalide": "Invalid status",
  "Date de début invalide (AAAA-MM-JJ)": "Invalid start date (YYYY-MM-DD)",
  "Date de fin invalide (AAAA-MM-JJ)": "Invalid end date (YYYY-MM-DD)",
  "La date de début doit précéder la date de fin": "The start date must come before the end date",
  "Cette transaction a déjà été traitée": "This transaction has already been processed",

  // ---------- Comptes, profil, badge de vérification ----------
  "Le nom est obligatoire": "Name is required",
  "Utilisateur introuvable": "User not found",
  "Un administrateur ne peut pas être suspendu": "An administrator cannot be suspended",
  "Votre demande est déjà en cours d'examen": "Your request is already under review",
  "Votre agence est déjà vérifiée": "Your agency is already verified",
  "Seules les agences peuvent être vérifiées": "Only agencies can be verified",
  "Action impossible pour ce compte": "This action isn't possible for this account",
  // Vérification des clippers (lib/server/clipper-review.ts, validation.ts)
  "Indiquez les informations demandées (3 caractères minimum)": "Say what information is needed (3 characters minimum)",
  "Le profil a déjà ce statut": "The profile already has this status",
  "Seuls les profils des clippers sont examinés ici": "Only clipper profiles are reviewed here",
  "Aucune information ne vous est demandée pour le moment": "No information is being requested from you at the moment",
  "Décision invalide": "Invalid decision",
  "Statut de vérification invalide": "Invalid verification status",
  "Message trop long (500 caractères maximum)": "Message is too long (500 characters maximum)",
  "Répondez en 10 caractères au moins": "Answer in at least 10 characters",
  "Justificatifs invalides": "Invalid supporting documents",
  "3 justificatifs au maximum": "3 supporting documents maximum",

  // ---------- Notifications sans paramètre ----------
  "Votre compte a été réactivé.": "Your account has been reactivated.",
  "Votre compte a été suspendu.": "Your account has been suspended.",
  "Votre agence est maintenant vérifiée : le badge bleu s'affiche à côté de son nom.": "Your agency is now verified: the blue badge appears next to its name.",
  "Le badge de vérification de votre agence a été retiré.": "Your agency's verification badge has been removed.",
  "Votre profil est vérifié : le badge « Vérifié » s'affiche à côté de votre nom.": "Your profile is verified: the “Verified” badge appears next to your name.",

  // ---------- Titres des séries des graphiques (GET /api/state : series.label) ----------
  "Inscriptions par jour": "Sign-ups per day",
  "Budget consommé par jour (DA)": "Budget spent per day (DA)",
  "Gains par jour (DA)": "Earnings per day (DA)",

  // ---------- Valeurs citées dans les textes du serveur (traduites quand un motif les capture) ----------
  // Statuts : mêmes traductions que statusBadge (zone shell, chargée après celle-ci). Les moyens de paiement, eux,
  // sont traduits par les motifs ci-dessous, pour ne pas écraser les libellés des zones agence et clipper.
  "En attente": "Pending",
  "Active": "Active",
  "En pause": "Paused",
  "Terminée": "Ended",
  "Refusée": "Rejected",
  "Équipe {brand}": "{brand} Team",
  // ---------- Messagerie par campagne (lib/server/services/messages.ts, validation.ts) ----------
  "Écrivez votre message": "Write your message",
  "Campagne manquante": "Missing campaign",
  "Conversation introuvable": "Conversation not found",
  "Cette campagne appartient à une agence : c'est elle qui répond à ses clippers": "This campaign belongs to an agency: the agency answers its clippers",
  "Cette campagne est terminée : vous ne pouvez plus envoyer de message": "This campaign has ended: you can no longer send messages",
  "Vous pouvez seulement répondre à un clipper qui vous a écrit": "You can only reply to a clipper who wrote to you",
  "Trop de messages envoyés, réessayez dans quelques minutes": "Too many messages sent, please try again in a few minutes",
});

I18N_RX.en.push(
  // ---------- Erreurs avec paramètres ----------
  [/^Le budget minimum est de ([\d\s]+) DA$/, "The minimum budget is $1 DA"],
  [/^Crédit de l'agence insuffisant : ([+-]?[\d\s]+ DA) nécessaires \(budget \+ ([\d.,]+) % de commission\), ([+-]?[\d\s]+ DA) disponibles$/, "Insufficient agency credit: $1 needed (budget + $2% commission), $3 available"],
  [/^Crédit insuffisant : ([+-]?[\d\s]+ DA) nécessaires \(commission incluse\)$/, "Insufficient credit: $1 needed (commission included)"],
  [/^Le lien doit être un lien (.+) \(https:\/\/…\)\.$/, "The link must be a $1 link (https://…)."],
  [/^Le lien doit être un lien (.+) \(https:\/\/…\)$/, "The link must be a $1 link (https://…)"],
  [/^Ce lien a déjà été soumis : (.+)$/, "This link has already been submitted: $1"],
  [/^Cette vidéo a déjà été soumise : (.+)$/, "This video has already been submitted: $1"],
  [/^Lien (.+) incomplet : collez le lien complet de la vidéo \(pas un lien court, de partage ou de profil\)$/, "Incomplete $1 link: paste the full link to the video (not a short, share or profile link)"],
  [/^Vérifiez d'abord votre compte (.+) \(Profil → Comptes sociaux\)$/, "First verify your $1 account (Profile → Social accounts)"],
  [/^Ce lien ne vient pas de votre compte (.+) vérifié \(@(.+)\)$/, "This link isn't from your verified $1 account (@$2)"],
  [/^Cette vidéo n'a pas été publiée par votre compte (.+) vérifié \(@(.+)\)$/, "This video wasn't published by your verified $1 account (@$2)"],
  [/^Cette vidéo a été publiée le (.+), avant la mise en ligne de la campagne le (.+) \(heure d'Alger\) : seules les vidéos publiées après sont acceptées$/, "This video was published on $1, before the campaign went live on $2 (Algiers time): only videos published afterwards are accepted"],
  // Note du contrôle de propriété d'une vidéo (fiche d'examen d'un clip, admin).
  [/^Mode simulé \(sans clés d'API (.+)\) : propriété non vérifiée$/, "Simulated mode (no $1 API keys): ownership not verified"],
  [/^Clés d'API (.+) absentes : propriété à vérifier par l'équipe$/, "$1 API keys missing: ownership to be checked by the team"],
  [/^API (.+) indisponible à l'envoi : propriété à vérifier par l'équipe$/, "$1 API unavailable at submission: ownership to be checked by the team"],
  [/^Aucune API (.+) autorisée pour ce contrôle : propriété à vérifier par l'équipe$/, "No $1 API is authorized for this check: ownership to be checked by the team"],
  [/^Vidéo introuvable par l'API (.+) : propriété à vérifier par l'équipe$/, "Video not found by the $1 API: ownership to be checked by the team"],
  [/^L'API (.+) ne permet pas de comparer l'auteur de la vidéo au compte @(.+) : propriété à vérifier par l'équipe$/, "The $1 API can't compare the video's author with the account @$2: ownership to be checked by the team"],
  [/^Date de publication non communiquée par l'API (.+) : propriété à vérifier par l'équipe$/, "Publication date not provided by the $1 API: ownership to be checked by the team"],
  [/^Vérifiée par l'API (.+) : vidéo du compte @(.+), publiée le (.+) \(heure d'Alger\)$/, "Verified by the $1 API: video from the account @$2, published on $3 (Algiers time)"],
  [/^Confirmée par (.+) après vérification manuelle \((.+)\)$/, "Confirmed by $1 after a manual check ($2)"],
  [/^Confirmée par (.+) après vérification manuelle$/, "Confirmed by $1 after a manual check"],
  [/^Vous avez déjà un compte (.+) vérifié : retirez-le d'abord pour en changer$/, "You already have a verified $1 account: remove it first to change it"],
  [/^Compte (.+) @(.+) introuvable : vérifiez l'identifiant$/, "$1 account @$2 not found: check the username"],
  [/^Code (.+) absent de la bio de @(.+) : collez-le, enregistrez, puis réessayez$/, "Code $1 isn't in the bio of @$2: paste it, save, then try again"],
  [/^Vérification (.+) indisponible pour le moment, réessayez plus tard$/, "$1 verification is unavailable right now, please try again later"],
  [/^Vérification (.+) impossible pour le moment : la connexion à cette plateforme n'est pas encore configurée\. Votre compte reste en attente\.$/, "$1 verification isn't possible yet: the connection to this platform isn't configured. Your account stays pending."],
  [/^Cette campagne n'accepte pas (.+)$/, "This campaign doesn't accept $1"],
  [/^Seuil non atteint : ([\d\s]+) vues minimum$/, "Threshold not reached: $1 views minimum"],
  [/^Le retrait minimum est de ([+-]?[\d\s]+ DA)$/, "The minimum withdrawal is $1"],
  [/^Solde disponible insuffisant \(([+-]?[\d\s]+ DA)\)$/, "Insufficient available balance ($1)"],
  [/^(.+) a changé de compte de retrait : ses retraits en cours restent versés sur le compte de leur demande\.$/, "$1 changed their payout account: their pending withdrawals are still paid to the account given with each request."],
  [/^Les frais du retrait instantané \(([\d\s]+ DA)\) atteignent le montant demandé \(([\d\s]+ DA)\) : demandez davantage, ou un retrait standard, sans frais$/, "The instant withdrawal fee ($1) reaches the amount requested ($2): request more, or a standard withdrawal, with no fee"],

  // ---------- Campagnes : notifications et journal d'activité ----------
  [/^Nouvelle campagne : (.+) \(([\d\s]+) DA \/1K\)\.$/, "New campaign: $1 ($2 DA /1K)."],
  [/^Campagne « (.+) » publiée\.$/, "Campaign “$1” published."],
  [/^Votre campagne « (.+) » a été relancée : elle est en cours de vérification\.$/, "Your campaign “$1” has been resubmitted and is being reviewed."],
  [/^Votre campagne « (.+) » est en cours de vérification\.$/, "Your campaign “$1” is being reviewed."],
  [/^Votre campagne « (.+) » a été approuvée et est en ligne\.$/, "Your campaign “$1” has been approved and is now live."],
  [/^Votre campagne « (.+) » est de nouveau active\.$/, "Your campaign “$1” is active again."],
  [/^Votre campagne « (.+) » a été mise en pause\.$/, "Your campaign “$1” has been paused."],
  [/^Votre campagne « (.+) » est terminée\.$/, "Your campaign “$1” has ended."],
  [/^Votre campagne « (.+) » a changé de statut\.$/, "Your campaign “$1” has changed status."],
  [/^Votre campagne « (.+) » a été refusée : (.+)$/, "Your campaign “$1” was rejected: $2"],
  [/^(.+) a modifié et relancé la campagne « (.+) »\.$/, "$1 edited and resubmitted the campaign “$2”."],
  [/^(.+) a modifié la campagne « (.+) »\.$/, "$1 edited the campaign “$2”."],
  [/^(.+) a annulé la campagne « (.+) » avant sa vérification\.$/, "$1 cancelled the campaign “$2” before its review."],
  [/^(.+) a supprimé la campagne refusée « (.+) »\.$/, "$1 deleted the rejected campaign “$2”."],
  [/^(.+) a soumis la campagne « (.+) »\.$/, "$1 submitted the campaign “$2”."],
  [/^([+-]?[\d\s]+ DA) non consommés sur « (.+) » ont été rendus à votre crédit\.$/, "$1 left unspent on “$2” has been returned to your credit."],
  [/^Le budget de « (.+) » est entièrement consommé : la campagne est terminée\.$/, "The budget of “$1” has been fully spent: the campaign has ended."],
  [/^Campagne « (.+) » terminée \(budget consommé\)\.$/, "Campaign “$1” ended (budget spent)."],
  [/^Campagne « (.+) » : (.+) → (.+)\.$/, "Campaign “$1”: $2 → $3."],
  [/^(.+) a ajouté ([+-]?[\d\s]+ DA) au budget de « (.+) »\.$/, "$1 added $2 to the budget of “$3”."],

  // ---------- Clips ----------
  [/^(.+) a soumis le clip « (.+) » \((.+)\)\.$/, "$1 submitted the clip “$2” ($3)."],
  // Relevé des vues lancé depuis la modération (viewsTrackedText, lib/server/rules.ts).
  [/^Vues relevées par (.+) : (\d+) clips? mis à jour, (\d+) en erreur\.$/, "Views tracked by $1: $2 updated, $3 failed."],
  [/^Vues relevées par (.+) : (\d+) clips? mis à jour\.$/, "Views tracked by $1: $2 updated."],
  [/^\+([\d\s]+ DA) pour « (.+) »\. Retirable dans 0 jours?\.$/, "+$1 for “$2”. Withdrawable now."],
  [/^\+([\d\s]+ DA) pour « (.+) »\. Retirable dans 1 jours?\.$/, "+$1 for “$2”. Withdrawable in 1 day."],
  [/^\+([\d\s]+ DA) pour « (.+) »\. Retirable dans (\d+) jours?\.$/, "+$1 for “$2”. Withdrawable in $3 days."],
  [/^Votre clip « (.+) » a été validé\.$/, "Your clip “$1” has been approved."],
  [/^Clip « (.+) » validé \(([+-]?[\d\s]+ DA)\)\.$/, "Clip “$1” approved ($2)."],
  [/^Clip « (.+) » refusé par (.+)\.$/, "Clip “$1” rejected by $2."],
  [/^Clip « (.+) » refusé : (.+)$/, "Clip “$1” rejected: $2"],
  // Recours : notification des admins, décision envoyée au clipper, journal d'activité.
  [/^(.+) conteste le refus du clip « (.+) »\.$/, "$1 is appealing the rejection of the clip “$2”."],
  [/^(.+) a contesté le refus du clip « (.+) »\.$/, "$1 appealed the rejection of the clip “$2”."],
  [/^Recours accepté pour « (.+) » : le clip est validé\. (.+)$/, "Appeal accepted for “$1”: the clip is approved. $2"],
  [/^Recours refusé pour « (.+) » : (.+)$/, "Appeal rejected for “$1”: $2"],
  [/^Recours de (.+) sur « (.+) » accepté par (.+) : clip validé \(([+-]?[\d\s]+ DA)\)\.$/, "$3 accepted $1's appeal on “$2”: clip approved ($4)."],
  [/^Recours de (.+) sur « (.+) » refusé par (.+)\.$/, "$3 rejected $1's appeal on “$2”."],

  // ---------- Retraits et recharges ----------
  [/^(.+) demande un retrait de ([+-]?[\d\s]+ DA) \(instantané\)\.$/, "$1 is requesting an instant withdrawal of $2."],
  [/^(.+) demande un retrait de ([+-]?[\d\s]+ DA)\.$/, "$1 is requesting a withdrawal of $2."],
  [/^(.+) a demandé un retrait de ([+-]?[\d\s]+ DA)\.$/, "$1 requested a withdrawal of $2."],
  [/^(.+) annonce une recharge de ([+-]?[\d\s]+ DA) par virement bancaire \(réf\. (.+)\)\.$/, "$1 reports a top-up of $2 by bank transfer (ref. $3)."],
  [/^(.+) annonce une recharge de ([+-]?[\d\s]+ DA) par carte Edahabia \(réf\. (.+)\)\.$/, "$1 reports a top-up of $2 by Edahabia card (ref. $3)."],
  [/^(.+) annonce une recharge de ([+-]?[\d\s]+ DA) par carte CIB \(réf\. (.+)\)\.$/, "$1 reports a top-up of $2 by CIB card (ref. $3)."],
  [/^(.+) annonce une recharge de ([+-]?[\d\s]+ DA) par carte Visa \/ Mastercard \(réf\. (.+)\)\.$/, "$1 reports a top-up of $2 by Visa / Mastercard card (ref. $3)."],
  [/^(.+) annonce une recharge de ([+-]?[\d\s]+ DA) par (.+) \(réf\. (.+)\)\.$/, "$1 reports a top-up of $2 by $3 (ref. $4)."],
  [/^Votre retrait de ([+-]?[\d\s]+ DA) a été validé \(([+-]?[\d\s]+ DA) versés après ([+-]?[\d\s]+ DA) de frais\)\.$/, "Your withdrawal of $1 has been approved ($2 paid out after $3 in fees)."],
  [/^Votre retrait de ([+-]?[\d\s]+ DA) a été validé\.$/, "Your withdrawal of $1 has been approved."],
  [/^Votre retrait de ([+-]?[\d\s]+ DA) a été refusé\.$/, "Your withdrawal of $1 has been declined."],
  [/^Votre recharge de ([+-]?[\d\s]+ DA) a été validée?\.$/, "Your top-up of $1 has been confirmed."],
  [/^Votre recharge de ([+-]?[\d\s]+ DA) a été refusée?\.$/, "Your top-up of $1 has been declined."],
  [/^Retrait de ([+-]?[\d\s]+ DA) validé par (.+)\.$/, "Withdrawal of $1 approved by $2."],
  [/^Retrait de ([+-]?[\d\s]+ DA) refusé par (.+)\.$/, "Withdrawal of $1 declined by $2."],
  [/^Recharge de ([+-]?[\d\s]+ DA) validée? par (.+)\.$/, "Top-up of $1 confirmed by $2."],
  [/^Recharge de ([+-]?[\d\s]+ DA) refusée? par (.+)\.$/, "Top-up of $1 declined by $2."],
  [/^(.+) a payé en ligne une recharge de ([+-]?[\d\s]+ DA) par (.+) \(réf\. (.+)\)\.$/, "$1 paid a top-up of $2 online by $3 (ref. $4)."],
  [/^Recharge de ([+-]?[\d\s]+ DA) payée en ligne par (.+) \((.+), Chargily\)\.$/, "Top-up of $1 paid online by $2 ($3, Chargily)."],
  [/^Paiement en ligne annulé ou refusé : votre recharge de ([+-]?[\d\s]+ DA) n'a pas été créditée\.$/, "Online payment cancelled or declined: your top-up of $1 was not credited."],
  [/^Paiement en ligne de ([+-]?[\d\s]+ DA) annulé ou refusé \((.+)\)\.$/, "Online payment of $1 cancelled or declined ($2)."],

  // ---------- Comptes et badge de vérification ----------
  [/^(.+) s'est inscrite? \(agence\)\.$/, "$1 signed up (agency)."],
  [/^(.+) s'est inscrite?\.$/, "$1 signed up."],
  [/^(.+) a été réactivée? par (.+)\.$/, "$1 was reactivated by $2."],
  [/^(.+) a été suspendue? par (.+)\.$/, "$1 was suspended by $2."],
  [/^(.+) a activé la double authentification\.$/, "$1 turned on two-factor authentication."],
  [/^Double authentification de (.+) remise à zéro\.$/, "Two-factor authentication reset for $1."],
  [/^(.+) demande le badge de vérification\.$/, "$1 is requesting the verification badge."],
  [/^Badge de vérification accordé à (.+) par (.+)\.$/, "Verification badge granted to $1 by $2."],
  [/^Demande de badge de (.+) refusée par (.+)\.$/, "Badge request from $1 rejected by $2."],
  [/^Badge de vérification retiré à (.+) par (.+)\.$/, "Verification badge removed from $1 by $2."],
  [/^Votre demande de badge de vérification a été refusée : (.+)$/, "Your verification badge request was rejected: $1"],
  [/^Le badge de vérification de votre agence a été retiré : (.+)$/, "Your agency's verification badge has been removed: $1"],
  // Vérification des clippers (lib/server/clipper-review.ts)
  [/^La vérification de votre profil a été refusée : (.+)$/, "Your profile verification was declined: $1"],
  [/^L'équipe demande des informations pour vérifier votre profil : (.+)$/, "The team is asking for information to verify your profile: $1"],
  [/^Examen du profil de (.+) commencé par (.+)\.$/, "$2 started reviewing the profile of $1."],
  [/^Profil de (.+) vérifié par (.+)\.$/, "Profile of $1 verified by $2."],
  [/^Vérification du profil de (.+) refusée par (.+)\.$/, "Profile verification of $1 declined by $2."],
  [/^Informations demandées à (.+) par (.+) pour vérifier son profil\.$/, "$2 asked $1 for information to verify their profile."],
  [/^(.+) a répondu à la demande d'informations sur son profil\.$/, "$1 answered the request for information about their profile."],
  [/^Réglages modifiés par (.+) : (.+)\.$/, "Settings changed by $1: $2."],
  [/^(.+) a vérifié son compte (TikTok|Instagram|YouTube|Facebook) @(.+)\.$/, "$1 verified their $2 account @$3."],
  [/^Propriété de la vidéo « (.+) » confirmée par (.+) \(vérification manuelle\)\.$/, "Ownership of the video “$1” confirmed by $2 (manual check)."],
  [/^(.+) a retiré son compte (TikTok|Instagram|YouTube|Facebook) @(.+)\.$/, "$1 removed their $2 account @$3."],

  // ---------- Libellés des opérations (transactions[].label) ----------
  [/^Retrait instantané vers RIB bancaire$/, "Instant withdrawal to bank account (RIB)"],
  [/^Retrait vers RIB bancaire$/, "Withdrawal to bank account (RIB)"],
  [/^Retrait instantané vers (.+)$/, "Instant withdrawal to $1"],
  [/^Retrait vers (.+)$/, "Withdrawal to $1"],
  [/^Recharge par carte Visa \/ Mastercard · (Visa|Mastercard) •••• (\d{4})$/, "Top-up by $1 card •••• $2"],
  [/^Recharge par (.+) · (Visa|Mastercard) •••• (\d{4})$/, "Top-up by $1 · $2 •••• $3"],
  [/^Recharge par virement bancaire$/, "Top-up by bank transfer"],
  [/^Recharge par carte Edahabia$/, "Top-up by Edahabia card"],
  [/^Recharge par carte CIB$/, "Top-up by CIB card"],
  [/^Recharge par carte Visa \/ Mastercard$/, "Top-up by Visa / Mastercard card"],
  [/^Recharge par (.+)$/, "Top-up by $1"],
  [/^(.+) · vues supplémentaires$/, "$1 · additional views"],

  // ---------- Messages par défaut de zod, si sa langue française est activée (z.config(z.locales.fr())) ----------
  [/^Trop grand : chaîne de caractères doit avoir <=(\d+) caractères$/, "Too long: $1 characters maximum"],
  [/^Trop petit : chaîne de caractères doit avoir >=1 caractères$/, "This field is required"],
  [/^Trop petit : chaîne de caractères doit avoir >=(\d+) caractères$/, "Too short: at least $1 characters"],
  [/^Trop grand : nombre doit être <=(.+)$/, "Too large: $1 maximum"],
  [/^Trop petit : nombre doit être >=(.+)$/, "Too small: at least $1"],
  [/^Trop grand : tableau doit avoir <=(\d+) éléments$/, "Too many items: $1 maximum"],
  [/^Trop petit : tableau doit avoir >=(\d+) éléments$/, "Too few items: at least $1"],
  [/^Option invalide : une valeur parmi (.+) attendue$/, "Invalid option: expected one of $1"],
  [/^Entrée invalide : .+$/, "Invalid input"],
  [/^Chaîne de caractères invalide : .+$/, "Invalid format"],
);

// Messagerie par campagne (lib/server/services/messages.ts, validation.ts) : notifications (lib/server/rules.ts, clipperMessageText et replyText).
I18N_RX.en.push(
  [/^Nouvelle question de (.+) sur « (.+) » : « ([\s\S]*) »$/, "New question from $1 on “$2”: “$3”"],
  [/^Nouveau message de (.+) sur « (.+) » : « ([\s\S]*) »$/, "New message from $1 on “$2”: “$3”"],
  [/^Réponse de (.+) sur « (.+) » : « ([\s\S]*) »$/, "Reply from $1 on “$2”: “$3”"],
  [/^L'équipe \{brand\} a répondu sur « (.+) » : « ([\s\S]*) »$/, "The {brand} team replied on “$1”: “$2”"],
);

// Classement hebdomadaire (lib/server/services/leaderboard.ts, rules.ts : prizeLabel, prizeNotice, weekClosedText ;
// validation.ts : primes des réglages). Le rang ($1, « 3e ») est traduit par le dictionnaire « shell ».
Object.assign(I18N.en, {
  "Semaine invalide": "Invalid week",
  "Cette semaine n'est pas encore terminée": "This week is not over yet",
  "Prime du classement invalide": "Invalid leaderboard prize",
  "Prime du classement trop élevée (1 000 000 DA maximum)": "Leaderboard prize too high (1,000,000 DA maximum)",
  "Primes du classement invalides": "Invalid leaderboard prizes",
  "Indiquez les 10 primes du classement": "Enter the 10 leaderboard prizes",
});
I18N_RX.en.push(
  [/^Prime classement · semaine (\d+) \((\d+(?:er|e))\)$/, "Leaderboard prize · week $1 ($2)"],
  [/^Vous êtes (\d+(?:er|e)) du classement de la semaine (\d+) : \+([\d\s]+ DA)$/, "You finished $1 on the week $2 leaderboard: +$3"],
  [/^Classement de la semaine (\d+) clôturé : aucune prime versée\.$/, "Week $1 leaderboard closed: no prize paid."],
  [/^Classement de la semaine (\d+) clôturé : 1 prime versée \(([\d\s]+ DA)\)\.$/, "Week $1 leaderboard closed: 1 prize paid ($2)."],
  [/^Classement de la semaine (\d+) clôturé : (\d+) primes versées \(([\d\s]+ DA)\)\.$/, "Week $1 leaderboard closed: $2 prizes paid ($3)."],
);

// Parrainage (lib/server/services/referrals.ts, rules.ts : referralLabel, referralNotice, referralPaidText,
// referralRefusedText ; validation.ts : prime des réglages). Les noms ($1, $2…) restent tels quels.
Object.assign(I18N.en, {
  "Code de parrainage inconnu": "Unknown referral code",
  "Prime de parrainage invalide": "Invalid referral bonus",
  "Prime de parrainage trop élevée (1 000 000 DA maximum)": "Referral bonus too high (1,000,000 DA maximum)",
});
I18N_RX.en.push(
  [/^Parrainage · premier retrait de (.+)$/, "Referral · first withdrawal by $1"],
  [/^(.+) a fait son premier retrait : \+([\d\s]+ DA) de parrainage$/, "$1 made their first withdrawal: +$2 referral bonus"],
  [/^Prime de parrainage de ([\d\s]+ DA) versée à (.+) \(premier retrait de (.+)\)\.$/, "Referral bonus of $1 paid to $2 (first withdrawal by $3)."],
  [/^Prime de parrainage non versée : (.+), parrain de (.+), est suspendu\.$/, "Referral bonus not paid: $1, who referred $2, is suspended."],
  [/^Prime de parrainage non versée : (.+) retire vers le même compte que son parrain (.+)\.$/, "Referral bonus not paid: $1 withdraws to the same account as their referrer $2."],
  [/^Prime de parrainage non versée : (.+), filleul de (.+), est suspendu\.$/, "Referral bonus not paid: $1, referred by $2, is suspended."],
  [/^Prime de parrainage non versée : (.+) utilise la même boîte mail que son parrain (.+)\.$/, "Referral bonus not paid: $1 uses the same mailbox as their referrer $2."],
  [/^Prime de parrainage non versée : (.+), filleul de (.+), a des clips validés à risque élevé\.$/, "Referral bonus not paid: $1, referred by $2, has approved high-risk clips."],
);

// Académie (lib/server/validation.ts : lessonSchema, lessonMoveSchema ; academy.ts : journal d'activité). « Leçon
// introuvable » est dans le dictionnaire « shell ». Le titre ($1) et le nom ($2) restent tels quels.
Object.assign(I18N.en, {
  "Titre manquant": "Title missing",
  "Titre en français manquant": "French title missing",
  "Titre en français obligatoire": "French title required",
  "Titre en français trop long (120 caractères maximum)": "French title too long (120 characters maximum)",
  "Titre en anglais trop long (120 caractères maximum)": "English title too long (120 characters maximum)",
  "Titre en arabe trop long (120 caractères maximum)": "Arabic title too long (120 characters maximum)",
  "Résumé manquant": "Summary missing",
  "Résumé en français manquant": "French summary missing",
  "Résumé en français obligatoire": "French summary required",
  "Résumé en français trop long (300 caractères maximum)": "French summary too long (300 characters maximum)",
  "Résumé en anglais trop long (300 caractères maximum)": "English summary too long (300 characters maximum)",
  "Résumé en arabe trop long (300 caractères maximum)": "Arabic summary too long (300 characters maximum)",
  "Contenu manquant": "Content missing",
  "Contenu en français manquant": "French content missing",
  "Contenu en français obligatoire": "French content required",
  "Contenu en français trop long (8000 caractères maximum)": "French content too long (8,000 characters maximum)",
  "Contenu en anglais trop long (8000 caractères maximum)": "English content too long (8,000 characters maximum)",
  "Contenu en arabe trop long (8000 caractères maximum)": "Arabic content too long (8,000 characters maximum)",
  "Lien de la vidéo invalide": "Invalid video link",
  "Lien de la vidéo trop long": "Video link too long",
  "Le lien de la vidéo doit être une adresse https://": "The video link must be an https:// address",
  "Catégorie manquante": "Category missing",
  "Catégorie obligatoire": "Category required",
  "Catégorie trop longue (40 caractères maximum)": "Category too long (40 characters maximum)",
  "Emoji manquant": "Emoji missing",
  "Emoji obligatoire": "Emoji required",
  "Emoji trop long": "Emoji too long",
  "Durée invalide": "Invalid length",
  "Durée trop longue (120 minutes maximum)": "Length too long (120 minutes maximum)",
  "Publication invalide": "Invalid publication status",
  "Sens de déplacement invalide": "Invalid move direction",
});
I18N_RX.en.push(
  [/^Leçon « (.+) » ajoutée à l'Académie par (.+)\.$/, "Lesson “$1” added to the Academy by $2."],
  [/^Leçon « (.+) » ajoutée en brouillon par (.+)\.$/, "Lesson “$1” added as a draft by $2."],
  [/^Leçon « (.+) » modifiée par (.+)\.$/, "Lesson “$1” edited by $2."],
  [/^Leçon « (.+) » publiée dans l'Académie par (.+)\.$/, "Lesson “$1” published in the Academy by $2."],
  [/^Leçon « (.+) » retirée de l'Académie \(brouillon\) par (.+)\.$/, "Lesson “$1” removed from the Academy (draft) by $2."],
  [/^Leçon « (.+) » supprimée par (.+)\.$/, "Lesson “$1” deleted by $2."],
);

// Confirmations de l'équipe (lib/server/rules.ts : RISK_UNCONFIRMED, riskAcceptedText, WITHDRAWAL_RISK_UNCONFIRMED,
// withdrawalRiskAcceptedText, withdrawalRiskDetail, amountChangedText, fundingChangedText, EXPECTED_COST_MISSING ;
// validation.ts : reviewTransactionSchema). Les noms et titres restent tels quels ; le détail d'un risque accepté ($4)
// est traduit à son tour (motifs « compte suspendu, … » et « N clips validés à risque élevé »).
Object.assign(I18N.en, {
  "Clip à risque élevé : examinez ses signaux de risque, puis confirmez-le pour valider ce clip": "High-risk clip: review its risk signals, then confirm it to approve this clip",
  "Retrait à risque (compte suspendu ou clips à risque élevé) : examinez les alertes, puis confirmez-le pour payer ce retrait": "Risky withdrawal (suspended account or high-risk clips): review the alerts, then confirm it to pay this withdrawal",
  "Les frais de ce retrait atteignent son montant, rien ne serait versé au clipper : rejetez-le pour lui rendre ce montant": "This withdrawal's fee reaches its amount, so the clipper would receive nothing: reject it to return the amount to them",
  "Aucun compte de retrait n'est enregistré avec cette demande : rejetez-la, le clipper en fera une nouvelle avec son compte": "No payout account was saved with this request: reject it, and the clipper will make a new one with their account",
  "Confirmez le montant de l'opération": "Confirm the transaction amount",
  "Confirmez le montant débité à l'agence": "Confirm the amount charged to the agency",
  "compte suspendu": "suspended account",
  "1 clip validé à risque élevé": "1 approved high-risk clip",
});
I18N_RX.en.push(
  [/^Risque élevé accepté par (.+) pour le clip « (.+) » \(score (\d+)\/100\)\.$/, "High risk accepted by $1 for the clip “$2” (score $3/100)."],
  [/^Alerte de risque acceptée par (.+) pour le retrait de ([+-]?[\d\s]+ DA) de (.+) : (.+)\.$/, "Risk alert accepted by $1 for the $2 withdrawal by $3: $4."],
  [/^compte suspendu, (.+)$/, "suspended account, $1"],
  [/^(\d+) clips validés à risque élevé$/, "$1 approved high-risk clips"],
  [/^Le montant de cette opération est de ([+-]?[\d\s]+ DA), et non ([+-]?[\d\s]+ DA) : vérifiez-la de nouveau$/, "This transaction's amount is $1, not $2: check it again"],
  [/^Le budget de cette campagne a changé pendant votre examen : ([+-]?[\d\s]+ DA) seront débités à l'agence, et non ([+-]?[\d\s]+ DA)\. Vérifiez-la de nouveau$/, "This campaign's budget changed during your review: $1 will be charged to the agency, not $2. Check it again"],
);

// Suivi des erreurs du serveur (lib/server/monitoring.ts) : où une erreur est arrivée, dans la vue d'ensemble de l'admin.
// Les routes (« GET /api/state ») et les messages d'erreur restent tels quels.
Object.assign(I18N.en, {
  "email": "email",
  "chargily": "Chargily",
  "clôture du classement hebdomadaire": "weekly leaderboard closing",
  "relevé des vues (enregistrement)": "view tracking (saving)",
});
I18N_RX.en.push(
  [/^relevé des vues \((.+)\)$/, "view tracking ($1)"],
  [/^vérification de compte \((.+)\)$/, "account verification ($1)"],
  [/^propriété de la vidéo \((.+)\)$/, "video ownership ($1)"],
  [/^connexion (\S+) \(retour du fournisseur\)$/, "sign-in with $1 (provider callback)"],
  [/^connexion (\S+)$/, "sign-in with $1"],
);

// Registre des mouvements d'argent (lib/server/ledger.ts, services/finance.ts, validation.ts : financeSchema,
// ledgerEntrySchema) : notes de l'ouverture du registre, erreurs, notification d'une correction de crédit (agence) et
// journal d'activité. Les noms ($1…) et les motifs saisis par l'équipe restent tels quels.
Object.assign(I18N.en, {
  "Repris à l'ouverture du registre": "Carried over when the ledger opened",
  "Réserve de la campagne à l'ouverture du registre (financement, ajouts et remboursements antérieurs compris)": "Campaign reserve when the ledger opened (earlier funding, budget increases and refunds included)",
  "Gain sans clip ni prime connus, repris à l'ouverture du registre": "Earnings with no known clip or prize, carried over when the ledger opened",
  "Écart entre le crédit enregistré et les mouvements connus, repris à l'ouverture du registre": "Difference between the recorded credit and known movements, carried over when the ledger opened",
  "La date ne peut pas être dans le futur": "The date cannot be in the future",
  "Indiquez le motif": "Enter the reason",
  "Indiquez le motif (3 caractères minimum)": "Enter the reason (3 characters minimum)",
  "Type d'opération invalide": "Invalid transaction type",
  "Type d'écriture invalide": "Invalid entry type",
  "Sens de la correction invalide": "Invalid correction direction",
  "Choisissez l'agence": "Choose the agency",
  "Page invalide": "Invalid page",
  "Date invalide (AAAA-MM-JJ)": "Invalid date (YYYY-MM-DD)",
  "Mouvement du registre invalide": "Invalid ledger movement",
  "Mouvement déjà enregistré au registre": "Movement already recorded in the ledger",
});
I18N_RX.en.push(
  [/^Votre crédit a été corrigé de ([+-][\d\s]+ DA) par l'équipe \{brand\}\. Motif : ([\s\S]+)$/, "Your credit was corrected by $1 by the {brand} team. Reason: $2"],
  [/^Crédit de (.+) corrigé de ([+-][\d\s]+ DA) par (.+)\. Motif : ([\s\S]+)$/, "$1's credit corrected by $2 by $3. Reason: $4"],
  [/^Frais de prestataire de paiement de ([\d\s]+ DA) enregistrés par (.+)\. Motif : ([\s\S]+)$/, "Payment provider fee of $1 recorded by $2. Reason: $3"],
  [/^Correction impossible : le crédit de l'agence \(([+-]?[\d\s]+ DA)\) deviendrait négatif$/, "Correction not possible: the agency's credit ($1) would become negative"],
);

// Clips de l'équipe, page par page (lib/server/validation.ts : clipListSchema). « Statut invalide », « Page invalide » et
// « Compte introuvable », « Campagne introuvable », « Clip introuvable » sont déjà plus haut.
Object.assign(I18N.en, {
  "Tri invalide": "Invalid sort order",
  "Clips invalides": "Invalid clips",
  "Trop de clips demandés (50 au plus)": "Too many clips requested (50 at most)",
});

// Comptes de l'équipe, page par page (lib/server/validation.ts : userListSchema). « Statut invalide », « Page invalide » et
// « Compte introuvable » sont déjà plus haut.
Object.assign(I18N.en, {
  "Rôle invalide": "Invalid role",
  "Recherche trop longue (100 caractères maximum)": "Search too long (100 characters maximum)",
  "Pays invalides": "Invalid countries",
  "Comptes invalides": "Invalid accounts",
  "Trop de comptes demandés (50 au plus)": "Too many accounts requested (50 at most)",
});

// Opérations de l'équipe, page par page (lib/server/validation.ts : txListSchema). « Type de transaction invalide »,
// « Transaction introuvable », « Compte introuvable » et « Page invalide » sont déjà plus haut.
Object.assign(I18N.en, {
  "Transactions invalides": "Invalid transactions",
  "Trop de transactions demandées (50 au plus)": "Too many transactions requested (50 at most)",
});

// Journal d'audit de l'équipe (lib/server/validation.ts : auditListSchema) et motif obligatoire pour refuser un retrait ou
// une recharge et pour suspendre un compte. « Compte introuvable », « Page invalide » et « Motif trop long (300 caractères
// maximum) » sont déjà plus haut.
Object.assign(I18N.en, {
  "Famille d'opérations invalide": "Invalid action type",
  "Élément introuvable": "Item not found",
  "Indiquez le motif du refus (3 caractères minimum)": "Enter the reason for the rejection (3 characters minimum)",
  "Indiquez le motif de la suspension (3 caractères minimum)": "Enter the reason for the suspension (3 characters minimum)",
});
// Refus d'un retrait ou d'une recharge : la notification cite le motif de l'équipe (texte libre, gardé tel quel).
I18N_RX.en.push(
  [/^Votre retrait de ([+-]?[\d\s]+ DA) a été refusé : ([\s\S]+)$/, "Your withdrawal of $1 has been declined: $2"],
  [/^Votre recharge de ([+-]?[\d\s]+ DA) a été refusée? : ([\s\S]+)$/, "Your top-up of $1 has been declined: $2"],
);

// Conditions d'utilisation et âge minimum (lib/server/legal.ts, lib/server/validation.ts : signupSchema, consentSchema,
// settingsSchema). « Vous devez accepter les conditions d'utilisation » est déjà plus haut.
Object.assign(I18N.en, {
  "Acceptez les conditions d'utilisation pour continuer": "Accept the terms of use to continue",
  "Confirmez avoir l'âge minimum requis": "Confirm that you meet the minimum age",
  "Âge minimum invalide": "Invalid minimum age",
  "Âge minimum : de 16 à 21 ans": "Minimum age: 16 to 21 years",
});

// Suppression des comptes (lib/server/deletion.ts, services/deletion.ts) : erreurs, notifications, journal d'activité,
// libellé d'un retrait de clôture, refus de la prime de parrainage. « Compte supprimé » est dans admin.js.
Object.assign(I18N.en, {
  "La suppression de votre compte est déjà demandée": "Deletion of your account has already been requested",
  "Aucune demande de suppression en cours": "No deletion request in progress",
  "Sous le retrait minimum, votre solde se retire en entier une fois tout le reste terminé (gains en rétention, clips et contestations en cours)": "Below the minimum withdrawal, your balance is withdrawn in full once everything else is settled (earnings on hold, clips and appeals in progress)",
  "Votre retrait de clôture est demandé : la suppression de votre compte ne peut plus être annulée": "Your closing withdrawal has been requested: the deletion of your account can no longer be cancelled",
  "Votre retrait de clôture est demandé : votre compte va être supprimé et n'accepte plus de nouveaux clips": "Your closing withdrawal has been requested: your account is about to be deleted and no longer accepts new clips",
  "Mot de passe incorrect": "Incorrect password",
  "Confirmez la demande de suppression": "Confirm the deletion request",
  "Ce compte ne peut pas encore être supprimé : de l'argent lui est dû ou des opérations sont en cours.": "This account cannot be deleted yet: money is owed to it or operations are pending.",
  "Un compte de l'équipe ne peut pas être supprimé": "A team account cannot be deleted",
  "Ce compte a déjà été supprimé": "This account has already been deleted",
  "Ce compte a été supprimé : il ne peut plus être réactivé": "This account has been deleted: it can no longer be reactivated",
  "Votre demande de suppression est enregistrée. L'équipe supprimera votre compte quand plus rien ne vous sera dû. Vous pouvez l'annuler dans Paramètres.": "Your deletion request has been saved. The team will delete your account once nothing is owed to you. You can cancel it in Settings.",
});
I18N_RX.en.push(
  [/^Indiquez le motif de la suppression \((\d+) caractères minimum\) : le titulaire ne l'a pas demandée dans l'application$/, "Enter the reason for the deletion ($1 characters minimum): the account holder did not request it in the app"],
  [/^(.+) a demandé la suppression de son compte\.$/, "$1 requested the deletion of their account."],
  [/^(.+) demande la suppression de son compte\.$/, "$1 is asking for their account to be deleted."],
  [/^(.+) a annulé sa demande de suppression\.$/, "$1 cancelled their deletion request."],
  [/^Un compte clipper a été supprimé par (.+)\.$/, "A clipper account was deleted by $1."],
  [/^Un compte agence a été supprimé par (.+)\.$/, "An agency account was deleted by $1."],
  [/^Retrait de clôture instantané vers RIB bancaire$/, "Instant closing withdrawal to bank account (RIB)"],
  [/^Retrait de clôture vers RIB bancaire$/, "Closing withdrawal to bank account (RIB)"],
  [/^Retrait de clôture instantané vers (.+)$/, "Instant closing withdrawal to $1"],
  [/^Retrait de clôture vers (.+)$/, "Closing withdrawal to $1"],
  [/^Sous le retrait minimum, retirez tout votre solde disponible \(([\d\s]+ DA)\) avant la suppression de votre compte$/, "Below the minimum withdrawal, withdraw your whole available balance ($1) before your account is deleted"],
  [/^Prime de parrainage non versée : le premier retrait de (.+), filleul de (.+), est un retrait de clôture sous le minimum\.$/, "Referral bonus not paid: the first withdrawal of $1, referred by $2, is a closing withdrawal below the minimum."],
);

// Équipe aux droits limités (lib/server/team.ts, services/team.ts) : refus et validation.
Object.assign(I18N.en, {
  "Vos droits dans l'équipe ne permettent pas cette action": "Your team rights don't allow this action",
  "Membre de l'équipe introuvable": "Team member not found",
  "Vous ne pouvez pas modifier vos propres droits ni votre statut": "You can't change your own rights or status",
  "Ce membre a déjà choisi son mot de passe : en cas d'oubli, il utilise « Mot de passe oublié ? »": "This member has already chosen their password: if they forget it, they use “Forgot password?”",
  "Ce membre est suspendu : réactivez-le d'abord": "This member is suspended: reactivate them first",
  "Domaine de l'équipe inconnu": "Unknown team area",
  "Droits invalides": "Invalid rights",
  "Choisissez au moins un domaine, ou l'accès complet": "Choose at least one area, or full access",
  "Indiquez les droits ou le statut du membre": "Give the member's rights or status",
});
