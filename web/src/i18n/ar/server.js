// Textes du serveur en arabe (réponses d'erreur de l'API, notifications, journal d'activité, libellés d'opérations).
// Ils arrivent en français et sont traduits à l'affichage par tServer() (web/src/i18n.js) : entrée exacte d'abord,
// sinon le premier motif de I18N_RX.ar qui correspond ($1, $2… sont eux-mêmes passés à tServer : statuts, moyens
// de paiement et montants « 1 200 DA » → « 1 200 دج » cités dans un texte sont donc traduits aussi).
// Motifs du plus précis au plus général. Les actions d'une agence prennent le verbe au féminin (وكالة) ; celles d'un
// clipper ou de l'équipe sont tournées sans genre (nom d'action, passif ou « بواسطة »).
// Sources : lib/server/** (services, validation, http, auth, media, rules), app/api/**, web/offline/** et les deux seeds.

Object.assign(I18N.ar, {
  // ---------- Erreurs génériques (lib/server/http.ts, web/offline/server.ts, web/src/data.js) ----------
  "Accès refusé": "الوصول مرفوض",
  "Introuvable": "غير موجود",
  "Origine non autorisée": "مصدر الطلب غير مسموح به",
  "Données invalides": "بيانات غير صالحة",
  "Erreur interne du serveur": "خطأ داخلي في الخادم",
  "Corps de requête JSON attendu": "يجب إرسال محتوى الطلب بصيغة JSON",
  "Trop de tentatives, réessayez dans quelques minutes": "محاولات كثيرة جدًا، أعد المحاولة بعد بضع دقائق",
  "Connexion au serveur impossible. Vérifiez votre connexion internet.": "تعذّر الاتصال بالخادم. تحقّق من اتصالك بالإنترنت.",
  "Une erreur est survenue, réessayez.": "حدث خطأ، أعد المحاولة.",
  "Espace de stockage du navigateur plein : choisissez une image plus légère.": "مساحة تخزين المتصفح ممتلئة: اختر صورة أصغر حجمًا.",

  // ---------- Session, connexion, inscription, mot de passe ----------
  "Veuillez vous connecter": "يرجى تسجيل الدخول",
  "Votre compte est suspendu": "حسابك موقوف",
  "Votre compte est suspendu. Contactez le support.": "حسابك موقوف. تواصل مع الدعم.",
  "Code expiré, demandez-en un nouveau": "انتهت صلاحية الرمز، اطلب رمزًا جديدًا",
  "Trop d'essais, demandez un nouveau code": "محاولات كثيرة جدًا، اطلب رمزًا جديدًا",
  "Un code vient d'être envoyé à cette adresse. Patientez une minute avant d'en demander un autre.": "أُرسل رمز إلى هذا العنوان للتو. انتظر دقيقة قبل طلب رمز آخر.",
  "L'email n'a pas pu être envoyé. Réessayez dans quelques minutes.": "تعذّر إرسال البريد الإلكتروني. أعد المحاولة بعد بضع دقائق.",
  "Code incorrect": "الرمز غير صحيح",
  "Code incorrect ou expiré": "الرمز غير صحيح أو منتهي الصلاحية",
  "Connexion expirée : saisissez à nouveau votre mot de passe": "انتهت مهلة تسجيل الدخول: أدخل كلمة المرور مجددًا",
  "Clé de la double authentification invalide": "مفتاح المصادقة الثنائية غير صالح",
  "Les inscriptions sont momentanément fermées": "التسجيل مغلق مؤقتًا",
  "Un compte existe déjà avec cet email": "يوجد حساب مسجّل بهذا البريد الإلكتروني",
  "Le mot de passe doit contenir au moins 8 caractères, dont une lettre et un chiffre": "يجب أن تتكوّن كلمة المرور من 8 أحرف على الأقل، منها حرف ورقم",
  "Le nouveau mot de passe doit contenir au moins 8 caractères, dont une lettre et un chiffre": "يجب أن تتكوّن كلمة المرور الجديدة من 8 أحرف على الأقل، منها حرف ورقم",
  "Email ou mot de passe incorrect": "البريد الإلكتروني أو كلمة المرور غير صحيحة",
  "{brand} est en maintenance, réessayez plus tard": "{brand} قيد الصيانة، أعد المحاولة لاحقًا",
  "{brand} est en maintenance, réessayez plus tard.": "{brand} قيد الصيانة، أعد المحاولة لاحقًا.",
  "Mot de passe actuel incorrect": "كلمة المرور الحالية غير صحيحة",
  // Connexion Google, Apple ou Discord simulée (version autonome, POST /api/auth/oauth/demo).
  "Les comptes administrateurs se connectent avec leur mot de passe.": "يسجّل المشرفون الدخول بكلمة المرور الخاصة بهم.",
  "Ce compte est suspendu.": "هذا الحساب موقوف.",
  "Aucun compte {brand} n'est associé à cette adresse. Inscrivez-vous d'abord.": "لا يوجد حساب {brand} مرتبط بهذا العنوان. أنشئ حسابًا أولًا.",
  "Les inscriptions sont fermées pour le moment.": "التسجيل مغلق حاليًا.",

  // ---------- Validation des formulaires (lib/server/validation.ts) ----------
  "Adresse email invalide": "عنوان البريد الإلكتروني غير صالح",
  "Mot de passe obligatoire": "كلمة المرور مطلوبة",
  "Le code contient 6 chiffres": "يتكوّن الرمز من 6 أرقام",
  "Vous devez accepter les conditions d'utilisation": "يجب الموافقة على شروط الاستخدام",
  "Nom manquant": "الاسم مفقود",
  "Nom obligatoire": "الاسم مطلوب",
  "Nom trop long": "الاسم طويل جدًا",
  "Pays manquant": "البلد مفقود",
  "Pays obligatoire": "البلد مطلوب",
  "Pays trop long": "اسم البلد طويل جدًا",
  "Titre manquant": "العنوان مفقود",
  "Titre obligatoire": "العنوان مطلوب",
  "Titre trop long": "العنوان طويل جدًا",
  "Lien manquant": "الرابط مفقود",
  "Lien obligatoire": "الرابط مطلوب",
  "Lien trop long": "الرابط طويل جدًا",
  "Motif manquant": "السبب مفقود",
  "Motif obligatoire": "السبب مطلوب",
  "Motif trop long": "السبب طويل جدًا",
  "Tarif invalide": "السعر غير صالح",
  "Tarif trop élevé": "السعر مرتفع جدًا",
  "Budget invalide": "الميزانية غير صالحة",
  "Budget trop élevé": "الميزانية مرتفعة جدًا",
  "Seuil minimum invalide": "الحد الأدنى للدفع غير صالح",
  "Seuil minimum trop élevé": "الحد الأدنى للدفع مرتفع جدًا",
  "Plafond invalide": "سقف الدفع غير صالح",
  "Plafond trop élevé": "سقف الدفع مرتفع جدًا",
  "Montant invalide": "المبلغ غير صالح",
  "Montant trop élevé": "المبلغ مرتفع جدًا",
  "Catégorie manquante": "الفئة مفقودة",
  "Précisez la catégorie": "حدّد الفئة",
  "Catégorie trop longue (30 caractères maximum)": "الفئة طويلة جدًا (30 حرفًا كحد أقصى)",
  "Tarif minimum : 20 DA pour 1 000 vues": "الحد الأدنى للسعر: 20 دج لكل 1 000 مشاهدة",
  "Choisissez au moins une plateforme": "اختر منصة واحدة على الأقل",
  "Plateforme en double": "منصة مكررة",
  "Plateforme inconnue": "منصة غير معروفة",
  "Motif trop long (300 caractères maximum)": "السبب طويل جدًا (300 حرف كحد أقصى)",
  "Motif trop long (200 caractères maximum)": "السبب طويل جدًا (200 حرف كحد أقصى)",
  "Message trop long (300 caractères maximum)": "الرسالة طويلة جدًا (300 حرف كحد أقصى)",
  "Ajoutez le lien de votre clip": "أضف رابط مقطعك",
  "Un seul lien par plateforme": "رابط واحد فقط لكل منصة",
  "Le même lien est indiqué deux fois": "أُدخل الرابط نفسه مرتين",
  "La même vidéo est indiquée deux fois": "أُدخل الفيديو نفسه مرتين",
  "Recharge minimum : 10 000 DA": "الحد الأدنى للشحن: 10 000 دج",
  // Paiement en ligne des recharges (Chargily Pay : lib/server/services/payments.ts, web/offline/payments.ts)
  "Carte Edahabia ou CIB : utilisez le paiement en ligne": "بطاقة Edahabia أو CIB: استخدم الدفع الإلكتروني",
  "Paiement en ligne : carte Edahabia ou CIB": "الدفع الإلكتروني: بطاقة Edahabia أو CIB",
  "Paiement en ligne indisponible pour le moment : réessayez ou payez par virement bancaire": "الدفع الإلكتروني غير متاح حاليًا: أعد المحاولة أو ادفع بتحويل بنكي",
  "Paiement introuvable": "الدفعة غير موجودة",
  "Ce paiement a déjà été traité": "تمت معالجة هذه الدفعة مسبقًا",
  "Paiement simulé indisponible : le paiement en ligne est configuré": "الدفع المحاكى غير متاح: الدفع الإلكتروني مُفعَّل",
  "Paiement en ligne non configuré": "الدفع الإلكتروني غير مُفعَّل",
  "Signature invalide": "توقيع غير صالح",
  "Événement invalide": "حدث غير صالح",
  "Montant du paiement inattendu": "مبلغ الدفع غير متوقع",
  "Paiement en ligne : confirmé automatiquement par Chargily": "دفع إلكتروني: تؤكده Chargily تلقائيًا",
  "Moyen de paiement inconnu": "وسيلة دفع غير معروفة",
  "Image invalide": "صورة غير صالحة",
  "Image invalide (JPEG, PNG ou WebP)": "صورة غير صالحة (JPEG أو PNG أو WebP)",
  "Image trop lourde (1,5 Mo maximum)": "حجم الصورة كبير جدًا (1.5 ميغابايت كحد أقصى)",
  "Image introuvable": "الصورة غير موجودة",
  // Messages par défaut de zod (en anglais par défaut, en français si z.config(z.locales.fr()) est activé).
  "Invalid email address": "عنوان البريد الإلكتروني غير صالح",
  "Invalid input": "قيمة غير صالحة",
  "adresse e-mail invalide": "عنوان البريد الإلكتروني غير صالح",
  "Entrée invalide": "قيمة غير صالحة",

  // ---------- Campagnes ----------
  "Campagne introuvable": "الحملة غير موجودة",
  "Indiquez la marque": "أدخل اسم العلامة التجارية",
  "Le plafond doit être supérieur au seuil minimum": "يجب أن يكون سقف الدفع أعلى من الحد الأدنى للدفع",
  "Le plafond par clip ne peut pas dépasser le budget": "لا يمكن أن يتجاوز سقف الدفع لكل مقطع الميزانية",
  "Le plafond par plateforme ne peut pas dépasser le budget": "لا يمكن أن يتجاوز سقف الدفع لكل منصة الميزانية",
  "Choix du plafond inconnu": "خيار سقف الدفع غير معروف",
  "Cette campagne ne peut plus être modifiée": "لم يعد بالإمكان تعديل هذه الحملة",
  "Cette campagne ne peut pas être supprimée": "لا يمكن حذف هذه الحملة",
  "Action impossible sur cette campagne": "لا يمكن تنفيذ هذا الإجراء على هذه الحملة",
  "Seule une campagne en attente peut être refusée": "لا يمكن رفض إلا الحملات قيد الانتظار",
  "Indiquez le motif du refus": "اذكر سبب الرفض",
  "Cette campagne est close": "هذه الحملة مغلقة",
  "Cette campagne n'accepte pas de nouveaux clippers": "هذه الحملة لا تقبل صنّاع مقاطع جددًا",
  "Cette campagne n'accepte plus de clips": "هذه الحملة لم تعد تقبل مقاطع",

  // ---------- Clips ----------
  "Rejoignez la campagne avant de soumettre un clip": "انضم إلى الحملة قبل إرسال مقطع",
  "Ce lien a déjà été soumis": "سبق إرسال هذا الرابط",
  "Cette vidéo a déjà été soumise": "سبق إرسال هذا الفيديو",
  "Ce clip est un doublon : la même vidéo a déjà été soumise sous un autre lien. Il ne peut pas être validé.": "هذا المقطع مكرر: سبق إرسال الفيديو نفسه برابط آخر. لا يمكن قبوله.",
  "Lien invalide": "رابط غير صالح",
  "Clip introuvable": "المقطع غير موجود",
  "Le nombre de vues ne peut pas diminuer": "لا يمكن أن ينخفض عدد المشاهدات",
  // Propriété de la vidéo d'un clip (contrôle à l'envoi, lib/server/rules.ts : ownershipDecision).
  "Propriété de la vidéo non vérifiée par l'API : vérifiez qu'elle vient du compte vérifié du clipper et qu'elle a été publiée après la mise en ligne de la campagne, puis confirmez-le pour valider ce clip": "لم تتحقق واجهة API من ملكية الفيديو: تأكّد أنه من الحساب الموثّق لصانع المقطع وأنه نُشر بعد إطلاق الحملة، ثم أكّد ذلك لقبول هذا المقطع",
  "La propriété de cette vidéo est déjà vérifiée": "ملكية هذا الفيديو متحقَّق منها بالفعل",
  "Confirmez avoir vérifié la propriété de la vidéo": "أكّد أنك تحققت من ملكية الفيديو",
  "Clip soumis avant le contrôle de propriété : propriété à vérifier par l'équipe": "مقطع أُرسل قبل التحقق من الملكية: يتحقق الفريق من الملكية",
  "Relevé planifié désactivé : définissez CRON_SECRET": "الرصد المجدول معطَّل: عرِّف CRON_SECRET",
  "Un relevé des vues est déjà en cours. Réessayez dans quelques minutes.": "رصد المشاهدات جارٍ بالفعل. أعد المحاولة بعد بضع دقائق.",
  "Ce clip a déjà été traité": "سبقت مراجعة هذا المقطع",
  // Recours (lib/server/services/appeals.ts, validation.ts : appealSchema, reviewAppealSchema)
  "Message manquant": "الرسالة مفقودة",
  "Expliquez votre contestation en 20 caractères au moins": "اشرح اعتراضك في 20 حرفًا على الأقل",
  "Message trop long (1 000 caractères maximum)": "الرسالة طويلة جدًا (1 000 حرف كحد أقصى)",
  "Ajoutez une capture d'écran comme preuve": "أضف لقطة شاشة كإثبات",
  "Indiquez votre décision": "حدّد قرارك",
  "Indiquez le motif de votre décision (3 caractères minimum)": "اذكر سبب قرارك (3 أحرف على الأقل)",
  "Seul un clip refusé peut être contesté": "لا يمكن الاعتراض إلا على مقطع مرفوض",
  "Vous avez déjà contesté ce clip": "سبق أن اعترضت على هذا المقطع",
  "Recours introuvable": "الاعتراض غير موجود",
  "Ce recours a déjà été traité": "سبقت معالجة هذا الاعتراض",
  "Cette campagne est terminée : ce clip ne peut plus être validé": "انتهت هذه الحملة: لم يعد بالإمكان قبول هذا المقطع",

  // ---------- Comptes sociaux des clippers (lib/server/services/social.ts, validation.ts) ----------
  "Identifiant manquant": "اسم المستخدم مفقود",
  "Identifiant obligatoire": "اسم المستخدم مطلوب",
  "Identifiant trop long": "اسم المستخدم طويل جدًا",
  "Identifiant invalide : lettres, chiffres, points, tirets ou tirets bas (60 signes au plus)": "اسم مستخدم غير صالح: حروف وأرقام ونقاط وشرطات أو شرطات سفلية (60 رمزًا على الأكثر)",
  "Ce compte est déjà vérifié par un autre clipper": "هذا الحساب موثّق بالفعل لدى صانع مقاطع آخر",
  "Ce compte a été modifié entre-temps : réessayez": "تغيّر هذا الحساب في الأثناء: أعد المحاولة",
  "Ce compte est déjà vérifié": "هذا الحساب موثّق بالفعل",
  "Compte introuvable": "الحساب غير موجود",

  // ---------- Portefeuille, crédit, transactions ----------
  "Ajoutez d'abord un moyen de retrait (BaridiMob, CCP ou RIB) dans votre profil": "أضف أولًا وسيلة سحب (BaridiMob أو CCP أو RIB) في ملفك الشخصي",
  "Transaction introuvable": "العملية غير موجودة",
  // Factures et reçus PDF, export CSV (lib/server/services/documents.ts, validation.ts : exportSchema)
  "Aucun document pour cette transaction": "لا يوجد مستند لهذه العملية",
  "Type de transaction invalide": "نوع العملية غير صالح",
  "Statut invalide": "حالة غير صالحة",
  "Date de début invalide (AAAA-MM-JJ)": "تاريخ البداية غير صالح (YYYY-MM-DD)",
  "Date de fin invalide (AAAA-MM-JJ)": "تاريخ النهاية غير صالح (YYYY-MM-DD)",
  "La date de début doit précéder la date de fin": "يجب أن يسبق تاريخ البداية تاريخ النهاية",
  "Cette transaction a déjà été traitée": "سبقت معالجة هذه العملية",

  // ---------- Comptes, profil, badge de vérification ----------
  "Le nom est obligatoire": "الاسم مطلوب",
  "Utilisateur introuvable": "المستخدم غير موجود",
  "Un administrateur ne peut pas être suspendu": "لا يمكن إيقاف حساب مشرف",
  "Votre demande est déjà en cours d'examen": "طلبك قيد المراجعة بالفعل",
  "Votre agence est déjà vérifiée": "وكالتك موثّقة بالفعل",
  "Seules les agences peuvent être vérifiées": "التوثيق متاح للوكالات فقط",
  "Action impossible pour ce compte": "لا يمكن تنفيذ هذا الإجراء على هذا الحساب",
  // Vérification des clippers (lib/server/clipper-review.ts, validation.ts)
  "Indiquez les informations demandées (3 caractères minimum)": "اذكر المعلومات المطلوبة (3 أحرف على الأقل)",
  "Le profil a déjà ce statut": "الملف الشخصي في هذه الحالة بالفعل",
  "Seuls les profils des clippers sont examinés ici": "تُراجَع هنا ملفات صنّاع المقاطع فقط",
  "Aucune information ne vous est demandée pour le moment": "لا توجد معلومات مطلوبة منك حاليًا",
  "Décision invalide": "قرار غير صالح",
  "Statut de vérification invalide": "حالة توثيق غير صالحة",
  "Message trop long (500 caractères maximum)": "الرسالة طويلة جدًا (500 حرف كحد أقصى)",
  "Répondez en 10 caractères au moins": "اكتب ردًا من 10 أحرف على الأقل",
  "Justificatifs invalides": "مستندات داعمة غير صالحة",
  "3 justificatifs au maximum": "3 مستندات داعمة كحد أقصى",

  // ---------- Notifications sans paramètre ----------
  "Votre compte a été réactivé.": "أُعيد تفعيل حسابك.",
  "Votre compte a été suspendu.": "تم إيقاف حسابك.",
  "Votre agence est maintenant vérifiée : le badge bleu s'affiche à côté de son nom.": "أصبحت وكالتك موثّقة: تظهر الشارة الزرقاء الآن بجانب اسمها.",
  "Le badge de vérification de votre agence a été retiré.": "سُحبت شارة التوثيق من وكالتك.",
  "Votre profil est vérifié : le badge « Vérifié » s'affiche à côté de votre nom.": "تم توثيق ملفك الشخصي: تظهر شارة « موثّق » بجانب اسمك.",

  // ---------- Titres des séries des graphiques (GET /api/state : series.label) ----------
  "Inscriptions par jour": "التسجيلات اليومية",
  "Budget consommé par jour (DA)": "الميزانية المستهلكة يوميًا (دج)",
  "Gains par jour (DA)": "الأرباح اليومية (دج)",

  // ---------- Valeurs citées dans les textes du serveur (traduites quand un motif les capture) ----------
  // Statuts : mêmes traductions que statusBadge (zone shell, chargée après celle-ci). Les moyens de paiement, eux,
  // sont traduits par les motifs ci-dessous, pour ne pas écraser les libellés des zones agence et clipper.
  "En attente": "قيد الانتظار",
  "Active": "نشطة",
  "En pause": "متوقفة مؤقتًا",
  "Terminée": "منتهية",
  "Refusée": "مرفوضة",
  "Équipe {brand}": "فريق {brand}",
  // ---------- Messagerie par campagne (lib/server/services/messages.ts, validation.ts) ----------
  "Écrivez votre message": "اكتب رسالتك",
  "Campagne manquante": "الحملة غير محددة",
  "Conversation introuvable": "المحادثة غير موجودة",
  "Cette campagne appartient à une agence : c'est elle qui répond à ses clippers": "هذه الحملة تابعة لوكالة: هي من تجيب صانعي المقاطع",
  "Cette campagne est terminée : vous ne pouvez plus envoyer de message": "انتهت هذه الحملة: لم يعد بإمكانك إرسال رسائل",
  "Vous pouvez seulement répondre à un clipper qui vous a écrit": "يمكنك فقط الرد على صانع مقاطع راسلك",
  "Trop de messages envoyés, réessayez dans quelques minutes": "أرسلت رسائل كثيرة، أعد المحاولة بعد بضع دقائق",
});

I18N_RX.ar.push(
  // Montant cité seul (capturé dans un texte) : « 1 200 DA » → « 1 200 دج ».
  [/^([+-]?[\d\s]+) DA$/, "$1 دج"],

  // ---------- Erreurs avec paramètres ----------
  [/^Le budget minimum est de ([\d\s]+) DA$/, "الحد الأدنى للميزانية هو $1 دج"],
  [/^Crédit de l'agence insuffisant : ([+-]?[\d\s]+ DA) nécessaires \(budget \+ ([\d.,]+) % de commission\), ([+-]?[\d\s]+ DA) disponibles$/, "رصيد الوكالة غير كافٍ: المطلوب $1 (الميزانية + عمولة $2%)، والمتاح $3"],
  [/^Crédit insuffisant : ([+-]?[\d\s]+ DA) nécessaires \(commission incluse\)$/, "الرصيد غير كافٍ: المطلوب $1 (شاملًا العمولة)"],
  [/^Le lien doit être un lien (.+) \(https:\/\/…\)\.$/, "يجب أن يكون الرابط رابط $1 (https://…)."],
  [/^Le lien doit être un lien (.+) \(https:\/\/…\)$/, "يجب أن يكون الرابط رابط $1 (https://…)"],
  [/^Ce lien a déjà été soumis : (.+)$/, "سبق إرسال هذا الرابط: $1"],
  [/^Cette vidéo a déjà été soumise : (.+)$/, "سبق إرسال هذا الفيديو: $1"],
  [/^Lien (.+) incomplet : collez le lien complet de la vidéo \(pas un lien court, de partage ou de profil\)$/, "رابط $1 غير مكتمل: الصق الرابط الكامل للفيديو (لا رابطًا مختصرًا ولا رابط مشاركة ولا رابط ملف شخصي)"],
  // « @compte » isolé (U+2066…U+2069) : l'arobase reste devant l'identifiant dans une phrase en arabe.
  [/^Vérifiez d'abord votre compte (.+) \(Profil → Comptes sociaux\)$/, "وثّق أولًا حسابك على $1 (الملف الشخصي ← حسابات التواصل الاجتماعي)"],
  [/^Ce lien ne vient pas de votre compte (.+) vérifié \(@(.+)\)$/, "هذا الرابط ليس من حسابك الموثّق على $1 (⁦@$2⁩)"],
  [/^Cette vidéo n'a pas été publiée par votre compte (.+) vérifié \(@(.+)\)$/, "لم يُنشر هذا الفيديو من حسابك الموثّق على $1 (⁦@$2⁩)"],
  [/^Cette vidéo a été publiée le (.+), avant la mise en ligne de la campagne le (.+) \(heure d'Alger\) : seules les vidéos publiées après sont acceptées$/, "نُشر هذا الفيديو في ⁦$1⁩، قبل إطلاق الحملة في ⁦$2⁩ (بتوقيت الجزائر): تُقبل فقط الفيديوهات المنشورة بعده"],
  // Note du contrôle de propriété d'une vidéo (fiche d'examen d'un clip, admin).
  [/^Mode simulé \(sans clés d'API (.+)\) : propriété non vérifiée$/, "وضع المحاكاة (بدون مفاتيح API لـ $1): الملكية غير متحقَّق منها"],
  [/^Clés d'API (.+) absentes : propriété à vérifier par l'équipe$/, "مفاتيح API لـ $1 غير موجودة: يتحقق الفريق من الملكية"],
  [/^API (.+) indisponible à l'envoi : propriété à vérifier par l'équipe$/, "واجهة API لـ $1 غير متاحة عند الإرسال: يتحقق الفريق من الملكية"],
  [/^Aucune API (.+) autorisée pour ce contrôle : propriété à vérifier par l'équipe$/, "لا توجد واجهة API مسموح بها من $1 لهذا التحقق: يتحقق الفريق من الملكية"],
  [/^Vidéo introuvable par l'API (.+) : propriété à vérifier par l'équipe$/, "لم تعثر واجهة API لـ $1 على الفيديو: يتحقق الفريق من الملكية"],
  [/^L'API (.+) ne permet pas de comparer l'auteur de la vidéo au compte @(.+) : propriété à vérifier par l'équipe$/, "لا تسمح واجهة API لـ $1 بمقارنة ناشر الفيديو بالحساب ⁦@$2⁩: يتحقق الفريق من الملكية"],
  [/^Date de publication non communiquée par l'API (.+) : propriété à vérifier par l'équipe$/, "لم تُعطِ واجهة API لـ $1 تاريخ النشر: يتحقق الفريق من الملكية"],
  [/^Vérifiée par l'API (.+) : vidéo du compte @(.+), publiée le (.+) \(heure d'Alger\)$/, "تحققت منها واجهة API لـ $1: فيديو من الحساب ⁦@$2⁩، نُشر في ⁦$3⁩ (بتوقيت الجزائر)"],
  [/^Confirmée par (.+) après vérification manuelle \((.+)\)$/, "أكّدها $1 بعد تحقق يدوي ($2)"],
  [/^Confirmée par (.+) après vérification manuelle$/, "أكّدها $1 بعد تحقق يدوي"],
  [/^Vous avez déjà un compte (.+) vérifié : retirez-le d'abord pour en changer$/, "لديك بالفعل حساب موثّق على $1: أزِله أولًا لتغييره"],
  [/^Compte (.+) @(.+) introuvable : vérifiez l'identifiant$/, "لم يُعثر على حساب $1 ⁦@$2⁩: تحقّق من اسم المستخدم"],
  [/^Code (.+) absent de la bio de @(.+) : collez-le, enregistrez, puis réessayez$/, "الرمز ⁦$1⁩ غير موجود في نبذة ⁦@$2⁩: الصقه واحفظ ثم أعد المحاولة"],
  [/^Vérification (.+) indisponible pour le moment, réessayez plus tard$/, "التوثيق عبر $1 غير متاح حاليًا، أعد المحاولة لاحقًا"],
  [/^Vérification (.+) impossible pour le moment : la connexion à cette plateforme n'est pas encore configurée\. Votre compte reste en attente\.$/, "لا يمكن التوثيق عبر $1 حاليًا: الربط مع هذه المنصة غير مُهيّأ بعد. يبقى حسابك قيد الانتظار."],
  [/^Cette campagne n'accepte pas (.+)$/, "هذه الحملة لا تقبل $1"],
  [/^Seuil non atteint : ([\d\s]+) vues minimum$/, "لم يُبلغ الحد الأدنى: $1 مشاهدة على الأقل"],
  [/^Le retrait minimum est de ([+-]?[\d\s]+ DA)$/, "الحد الأدنى للسحب هو $1"],
  [/^Solde disponible insuffisant \(([+-]?[\d\s]+ DA)\)$/, "الرصيد المتاح غير كافٍ ($1)"],
  [/^(.+) a changé de compte de retrait : ses retraits en cours restent versés sur le compte de leur demande\.$/, "غيّر $1 حساب السحب: تبقى سحوباته قيد المعالجة تُحوَّل إلى الحساب المذكور في كل طلب."],
  [/^Les frais du retrait instantané \(([\d\s]+ DA)\) atteignent le montant demandé \(([\d\s]+ DA)\) : demandez davantage, ou un retrait standard, sans frais$/, "رسوم السحب الفوري ($1) تبلغ المبلغ المطلوب ($2): اطلب مبلغًا أكبر، أو سحبًا عاديًا دون رسوم"],

  // ---------- Campagnes : notifications et journal d'activité ----------
  [/^Nouvelle campagne : (.+) \(([\d\s]+) DA \/1K\)\.$/, "حملة جديدة: $1 ($2 دج لكل 1000 مشاهدة)."],
  [/^Campagne « (.+) » publiée\.$/, "تم نشر الحملة « $1 »."],
  [/^Votre campagne « (.+) » a été relancée : elle est en cours de vérification\.$/, "أُعيد إطلاق حملتك « $1 »، وهي الآن قيد المراجعة."],
  [/^Votre campagne « (.+) » est en cours de vérification\.$/, "حملتك « $1 » قيد المراجعة."],
  [/^Votre campagne « (.+) » a été approuvée et est en ligne\.$/, "تمت الموافقة على حملتك « $1 » وهي الآن منشورة."],
  [/^Votre campagne « (.+) » est de nouveau active\.$/, "حملتك « $1 » نشطة من جديد."],
  [/^Votre campagne « (.+) » a été mise en pause\.$/, "تم إيقاف حملتك « $1 » مؤقتًا."],
  [/^Votre campagne « (.+) » est terminée\.$/, "انتهت حملتك « $1 »."],
  [/^Votre campagne « (.+) » a changé de statut\.$/, "تغيّرت حالة حملتك « $1 »."],
  [/^Votre campagne « (.+) » a été refusée : (.+)$/, "رُفضت حملتك « $1 »: $2"],
  [/^(.+) a modifié et relancé la campagne « (.+) »\.$/, "عدّلت $1 الحملة « $2 » وأعادت إطلاقها."],
  [/^(.+) a modifié la campagne « (.+) »\.$/, "عدّلت $1 الحملة « $2 »."],
  [/^(.+) a annulé la campagne « (.+) » avant sa vérification\.$/, "ألغت $1 الحملة « $2 » قبل مراجعتها."],
  [/^(.+) a supprimé la campagne refusée « (.+) »\.$/, "حذفت $1 الحملة المرفوضة « $2 »."],
  [/^(.+) a soumis la campagne « (.+) »\.$/, "أرسلت $1 الحملة « $2 » للمراجعة."],
  [/^([+-]?[\d\s]+ DA) non consommés sur « (.+) » ont été rendus à votre crédit\.$/, "أُعيد إلى رصيدك $1 لم تُستهلك من ميزانية « $2 »."],
  [/^Le budget de « (.+) » est entièrement consommé : la campagne est terminée\.$/, "استُهلكت ميزانية « $1 » بالكامل: انتهت الحملة."],
  [/^Campagne « (.+) » terminée \(budget consommé\)\.$/, "انتهت الحملة « $1 » (استُهلكت الميزانية)."],
  [/^Campagne « (.+) » : (.+) → (.+)\.$/, "الحملة « $1 »: $2 ← $3."],
  [/^(.+) a ajouté ([+-]?[\d\s]+ DA) au budget de « (.+) »\.$/, "أضافت $1 مبلغ $2 إلى ميزانية « $3 »."],

  // ---------- Clips ----------
  [/^(.+) a soumis le clip « (.+) » \((.+)\)\.$/, "مقطع جديد من $1: « $2 » ($3)."],
  // Relevé des vues lancé depuis la modération (viewsTrackedText, lib/server/rules.ts).
  [/^Vues relevées par (.+) : (\d+) clips? mis à jour, (\d+) en erreur\.$/, "رصد $1 المشاهدات: عدد المقاطع المحدَّثة $2، وتعذّر رصد $3."],
  [/^Vues relevées par (.+) : (\d+) clips? mis à jour\.$/, "رصد $1 المشاهدات: عدد المقاطع المحدَّثة $2."],
  [/^\+([\d\s]+ DA) pour « (.+) »\. Retirable dans 0 jours?\.$/, "+$1 مقابل « $2 ». قابلة للسحب فورًا."],
  [/^\+([\d\s]+ DA) pour « (.+) »\. Retirable dans 1 jours?\.$/, "+$1 مقابل « $2 ». قابلة للسحب بعد يوم واحد."],
  [/^\+([\d\s]+ DA) pour « (.+) »\. Retirable dans 2 jours?\.$/, "+$1 مقابل « $2 ». قابلة للسحب بعد يومين."],
  [/^\+([\d\s]+ DA) pour « (.+) »\. Retirable dans ([3-9]|10) jours?\.$/, "+$1 مقابل « $2 ». قابلة للسحب بعد $3 أيام."],
  [/^\+([\d\s]+ DA) pour « (.+) »\. Retirable dans (\d+) jours?\.$/, "+$1 مقابل « $2 ». قابلة للسحب بعد $3 يومًا."],
  [/^Votre clip « (.+) » a été validé\.$/, "تمت الموافقة على مقطعك « $1 »."],
  [/^Clip « (.+) » validé \(([+-]?[\d\s]+ DA)\)\.$/, "تمت الموافقة على المقطع « $1 » ($2)."],
  [/^Clip « (.+) » refusé par (.+)\.$/, "رُفض المقطع « $1 » بواسطة $2."],
  [/^Clip « (.+) » refusé : (.+)$/, "رُفض المقطع « $1 »: $2"],
  // Recours : notification des admins, décision envoyée au clipper, journal d'activité.
  [/^(.+) conteste le refus du clip « (.+) »\.$/, "يعترض $1 على رفض المقطع « $2 »."],
  [/^(.+) a contesté le refus du clip « (.+) »\.$/, "اعترض $1 على رفض المقطع « $2 »."],
  [/^Recours accepté pour « (.+) » : le clip est validé\. (.+)$/, "قُبل الاعتراض على « $1 »: تمت الموافقة على المقطع. $2"],
  [/^Recours refusé pour « (.+) » : (.+)$/, "رُفض الاعتراض على « $1 »: $2"],
  [/^Recours de (.+) sur « (.+) » accepté par (.+) : clip validé \(([+-]?[\d\s]+ DA)\)\.$/, "قبل $3 اعتراض $1 على « $2 »: تمت الموافقة على المقطع ($4)."],
  [/^Recours de (.+) sur « (.+) » refusé par (.+)\.$/, "رفض $3 اعتراض $1 على « $2 »."],

  // ---------- Retraits et recharges ----------
  [/^(.+) demande un retrait de ([+-]?[\d\s]+ DA) \(instantané\)\.$/, "طلب سحب فوري بقيمة $2 من $1."],
  [/^(.+) demande un retrait de ([+-]?[\d\s]+ DA)\.$/, "طلب سحب بقيمة $2 من $1."],
  [/^(.+) a demandé un retrait de ([+-]?[\d\s]+ DA)\.$/, "طلب سحب بقيمة $2 من $1."],
  [/^(.+) annonce une recharge de ([+-]?[\d\s]+ DA) par virement bancaire \(réf\. (.+)\)\.$/, "أعلنت $1 عن شحن رصيد بقيمة $2 عبر تحويل بنكي (المرجع $3)."],
  [/^(.+) annonce une recharge de ([+-]?[\d\s]+ DA) par carte Edahabia \(réf\. (.+)\)\.$/, "أعلنت $1 عن شحن رصيد بقيمة $2 عبر بطاقة Edahabia (المرجع $3)."],
  [/^(.+) annonce une recharge de ([+-]?[\d\s]+ DA) par carte CIB \(réf\. (.+)\)\.$/, "أعلنت $1 عن شحن رصيد بقيمة $2 عبر بطاقة CIB (المرجع $3)."],
  [/^(.+) annonce une recharge de ([+-]?[\d\s]+ DA) par carte Visa \/ Mastercard \(réf\. (.+)\)\.$/, "أعلنت $1 عن شحن رصيد بقيمة $2 عبر بطاقة Visa / Mastercard (المرجع $3)."],
  [/^(.+) annonce une recharge de ([+-]?[\d\s]+ DA) par (.+) \(réf\. (.+)\)\.$/, "أعلنت $1 عن شحن رصيد بقيمة $2 عبر $3 (المرجع $4)."],
  [/^Votre retrait de ([+-]?[\d\s]+ DA) a été validé \(([+-]?[\d\s]+ DA) versés après ([+-]?[\d\s]+ DA) de frais\)\.$/, "تمت الموافقة على سحبك بقيمة $1 (حُوِّل $2 بعد خصم رسوم قدرها $3)."],
  [/^Votre retrait de ([+-]?[\d\s]+ DA) a été validé\.$/, "تمت الموافقة على سحبك بقيمة $1."],
  [/^Votre retrait de ([+-]?[\d\s]+ DA) a été refusé\.$/, "رُفض سحبك بقيمة $1."],
  [/^Votre recharge de ([+-]?[\d\s]+ DA) a été validée?\.$/, "تم تأكيد شحن رصيدك بقيمة $1."],
  [/^Votre recharge de ([+-]?[\d\s]+ DA) a été refusée?\.$/, "رُفض شحن رصيدك بقيمة $1."],
  [/^Retrait de ([+-]?[\d\s]+ DA) validé par (.+)\.$/, "تمت الموافقة على سحب بقيمة $1 بواسطة $2."],
  [/^Retrait de ([+-]?[\d\s]+ DA) refusé par (.+)\.$/, "رُفض سحب بقيمة $1 بواسطة $2."],
  [/^Recharge de ([+-]?[\d\s]+ DA) validée? par (.+)\.$/, "تم تأكيد شحن رصيد بقيمة $1 بواسطة $2."],
  [/^Recharge de ([+-]?[\d\s]+ DA) refusée? par (.+)\.$/, "رُفض شحن رصيد بقيمة $1 بواسطة $2."],
  [/^(.+) a payé en ligne une recharge de ([+-]?[\d\s]+ DA) par (.+) \(réf\. (.+)\)\.$/, "دفعت $1 إلكترونيًا شحن رصيد بقيمة $2 عبر $3 (المرجع $4)."],
  [/^Recharge de ([+-]?[\d\s]+ DA) payée en ligne par (.+) \((.+), Chargily\)\.$/, "دفعت $2 إلكترونيًا شحن رصيد بقيمة $1 ($3، Chargily)."],
  [/^Paiement en ligne annulé ou refusé : votre recharge de ([+-]?[\d\s]+ DA) n'a pas été créditée\.$/, "أُلغي الدفع الإلكتروني أو رُفض: لم يُضف شحن رصيدك بقيمة $1."],
  [/^Paiement en ligne de ([+-]?[\d\s]+ DA) annulé ou refusé \((.+)\)\.$/, "أُلغي أو رُفض دفع إلكتروني بقيمة $1 ($2)."],

  // ---------- Comptes et badge de vérification ----------
  [/^(.+) s'est inscrite? \(agence\)\.$/, "تسجيل وكالة جديدة: $1."],
  [/^(.+) s'est inscrite?\.$/, "تسجيل جديد: $1."],
  [/^(.+) a été réactivée? par (.+)\.$/, "أُعيد تفعيل حساب $1 بواسطة $2."],
  [/^(.+) a été suspendue? par (.+)\.$/, "أُوقف حساب $1 بواسطة $2."],
  [/^(.+) a activé la double authentification\.$/, "فعّل $1 المصادقة الثنائية."],
  [/^Double authentification de (.+) remise à zéro\.$/, "أُعيد ضبط المصادقة الثنائية لـ $1."],
  [/^(.+) demande le badge de vérification\.$/, "تطلب $1 شارة التوثيق."],
  [/^Badge de vérification accordé à (.+) par (.+)\.$/, "مُنحت شارة التوثيق إلى $1 بواسطة $2."],
  [/^Demande de badge de (.+) refusée par (.+)\.$/, "رُفض طلب شارة التوثيق المقدَّم من $1 بواسطة $2."],
  [/^Badge de vérification retiré à (.+) par (.+)\.$/, "سُحبت شارة التوثيق من $1 بواسطة $2."],
  [/^Votre demande de badge de vérification a été refusée : (.+)$/, "رُفض طلبك للحصول على شارة التوثيق: $1"],
  [/^Le badge de vérification de votre agence a été retiré : (.+)$/, "سُحبت شارة التوثيق من وكالتك: $1"],
  // Vérification des clippers (lib/server/clipper-review.ts)
  [/^La vérification de votre profil a été refusée : (.+)$/, "رُفض توثيق ملفك الشخصي: $1"],
  [/^L'équipe demande des informations pour vérifier votre profil : (.+)$/, "يطلب الفريق معلومات لتوثيق ملفك الشخصي: $1"],
  [/^Examen du profil de (.+) commencé par (.+)\.$/, "بدأ $2 مراجعة الملف الشخصي لـ $1."],
  [/^Profil de (.+) vérifié par (.+)\.$/, "وثّق $2 الملف الشخصي لـ $1."],
  [/^Vérification du profil de (.+) refusée par (.+)\.$/, "رفض $2 توثيق الملف الشخصي لـ $1."],
  [/^Informations demandées à (.+) par (.+) pour vérifier son profil\.$/, "طلب $2 معلومات من $1 لتوثيق ملفه الشخصي."],
  [/^(.+) a répondu à la demande d'informations sur son profil\.$/, "ردّ $1 على طلب المعلومات الخاص بملفه الشخصي."],
  [/^Réglages modifiés par (.+) : (.+)\.$/, "تم تعديل الإعدادات بواسطة $1: $2."],
  [/^(.+) a vérifié son compte (TikTok|Instagram|YouTube|Facebook) @(.+)\.$/, "وثّق $1 حسابه على $2 ⁦@$3⁩."],
  [/^Propriété de la vidéo « (.+) » confirmée par (.+) \(vérification manuelle\)\.$/, "أكّد $2 ملكية الفيديو « $1 » (تحقق يدوي)."],
  [/^(.+) a retiré son compte (TikTok|Instagram|YouTube|Facebook) @(.+)\.$/, "أزال $1 حسابه على $2 ⁦@$3⁩."],

  // ---------- Libellés des opérations (transactions[].label) ----------
  [/^Retrait instantané vers RIB bancaire$/, "سحب فوري إلى حساب بنكي (RIB)"],
  [/^Retrait vers RIB bancaire$/, "سحب إلى حساب بنكي (RIB)"],
  [/^Retrait instantané vers (.+)$/, "سحب فوري إلى $1"],
  [/^Retrait vers (.+)$/, "سحب إلى $1"],
  [/^Recharge par carte Visa \/ Mastercard · (Visa|Mastercard) •••• (\d{4})$/, "شحن عبر بطاقة $1 •••• $2"],
  [/^Recharge par (.+) · (Visa|Mastercard) •••• (\d{4})$/, "شحن عبر $1 · $2 •••• $3"],
  [/^Recharge par virement bancaire$/, "شحن عبر تحويل بنكي"],
  [/^Recharge par carte Edahabia$/, "شحن عبر بطاقة Edahabia"],
  [/^Recharge par carte CIB$/, "شحن عبر بطاقة CIB"],
  [/^Recharge par carte Visa \/ Mastercard$/, "شحن عبر بطاقة Visa / Mastercard"],
  [/^Recharge par (.+)$/, "شحن عبر $1"],
  [/^(.+) · vues supplémentaires$/, "$1 · مشاهدات إضافية"],

  // ---------- Messages par défaut de zod (anglais ; français si z.config(z.locales.fr()) est activé) ----------
  [/^Too small: expected string to have >=1 characters$/, "هذا الحقل مطلوب"],
  [/^Trop petit : chaîne de caractères doit avoir >=1 caractères$/, "هذا الحقل مطلوب"],
  [/^(?:Too big: expected string to have <=(\d+) characters|Trop grand : chaîne de caractères doit avoir <=(\d+) caractères)$/,"عدد الأحرف أكبر من المسموح (الحد الأقصى: $1$2)"],
  [/^(?:Too small: expected string to have >=(\d+) characters|Trop petit : chaîne de caractères doit avoir >=(\d+) caractères)$/, "عدد الأحرف أقل من المطلوب (الحد الأدنى: $1$2)"],
  [/^(?:Too big: expected number to be <=?|Trop grand : nombre doit être <=?)(.+)$/, "القيمة أكبر من المسموح (الحد الأقصى: $1)"],
  [/^(?:Too small: expected number to be >=?|Trop petit : nombre doit être >=?)(.+)$/, "القيمة أقل من المطلوب (الحد الأدنى: $1)"],
  [/^(?:Too big: expected array to have <=(\d+) items|Trop grand : tableau doit avoir <=(\d+) éléments)$/, "عدد العناصر أكبر من المسموح (الحد الأقصى: $1$2)"],
  [/^(?:Too small: expected array to have >=(\d+) items|Trop petit : tableau doit avoir >=(\d+) éléments)$/, "عدد العناصر أقل من المطلوب (الحد الأدنى: $1$2)"],
  [/^(?:Invalid option: |Option invalide : ).+$/, "خيار غير صالح"],
  [/^(?:Invalid input: |Entrée invalide : |Invalid discriminator value).+$/, "قيمة غير صالحة"],
  [/^(?:Invalid string: |Chaîne de caractères invalide : ).+$/, "صيغة غير صالحة"],
);

// Messagerie par campagne (lib/server/services/messages.ts, validation.ts) : notifications (lib/server/rules.ts, clipperMessageText et replyText).
I18N_RX.ar.push(
  [/^Nouvelle question de (.+) sur « (.+) » : « ([\s\S]*) »$/, "سؤال جديد من $1 حول « $2 »: « $3 »"],
  [/^Nouveau message de (.+) sur « (.+) » : « ([\s\S]*) »$/, "رسالة جديدة من $1 حول « $2 »: « $3 »"],
  [/^Réponse de (.+) sur « (.+) » : « ([\s\S]*) »$/, "رد من $1 حول « $2 »: « $3 »"],
  [/^L'équipe \{brand\} a répondu sur « (.+) » : « ([\s\S]*) »$/, "ردّ فريق {brand} حول « $1 »: « $2 »"],
);

// Classement hebdomadaire (lib/server/services/leaderboard.ts, rules.ts : prizeLabel, prizeNotice, weekClosedText ;
// validation.ts : primes des réglages). Le rang (« 3e » → « الثالث ») est traduit par le dictionnaire « shell » ; le
// nombre de primes (10 au plus) prend la forme du duel et du pluriel de l'arabe.
Object.assign(I18N.ar, {
  "Semaine invalide": "أسبوع غير صالح",
  "Cette semaine n'est pas encore terminée": "لم ينتهِ هذا الأسبوع بعد",
  "Prime du classement invalide": "مكافأة ترتيب غير صالحة",
  "Prime du classement trop élevée (1 000 000 DA maximum)": "مكافأة الترتيب مرتفعة جدًا (الحد الأقصى 1 000 000 دج)",
  "Primes du classement invalides": "مكافآت الترتيب غير صالحة",
  "Indiquez les 10 primes du classement": "أدخل مكافآت الترتيب العشر",
});
I18N_RX.ar.push(
  [/^Prime classement · semaine (\d+) \((\d+(?:er|e))\)$/, "مكافأة الترتيب · الأسبوع $1 (المركز $2)"],
  [/^Vous êtes (\d+(?:er|e)) du classement de la semaine (\d+) : \+([\d\s]+ DA)$/, "حللت في المركز $1 في ترتيب الأسبوع $2: +$3"],
  [/^Classement de la semaine (\d+) clôturé : aucune prime versée\.$/, "أُغلق ترتيب الأسبوع $1: لم تُصرف أي مكافأة."],
  [/^Classement de la semaine (\d+) clôturé : 1 prime versée \(([\d\s]+ DA)\)\.$/, "أُغلق ترتيب الأسبوع $1: صُرفت مكافأة واحدة ($2)."],
  [/^Classement de la semaine (\d+) clôturé : 2 primes versées \(([\d\s]+ DA)\)\.$/, "أُغلق ترتيب الأسبوع $1: صُرفت مكافأتان ($2)."],
  [/^Classement de la semaine (\d+) clôturé : ([3-9]|10) primes versées \(([\d\s]+ DA)\)\.$/, "أُغلق ترتيب الأسبوع $1: صُرفت $2 مكافآت ($3)."],
  [/^Classement de la semaine (\d+) clôturé : (\d+) primes versées \(([\d\s]+ DA)\)\.$/, "أُغلق ترتيب الأسبوع $1: صُرفت $2 مكافأة ($3)."],
);

// Parrainage (lib/server/services/referrals.ts, rules.ts : referralLabel, referralNotice, referralPaidText,
// referralRefusedText ; validation.ts : prime des réglages). Les noms ($1, $2…) restent tels quels.
Object.assign(I18N.ar, {
  "Code de parrainage inconnu": "رمز الإحالة غير معروف",
  "Prime de parrainage invalide": "مكافأة الإحالة غير صالحة",
  "Prime de parrainage trop élevée (1 000 000 DA maximum)": "مكافأة الإحالة مرتفعة جدًا (الحد الأقصى 1 000 000 دج)",
});
I18N_RX.ar.push(
  [/^Parrainage · premier retrait de (.+)$/, "إحالة · أول سحب لـ $1"],
  [/^(.+) a fait son premier retrait : \+([\d\s]+ DA) de parrainage$/, "أجرى $1 أول عملية سحب له: +$2 مكافأة إحالة"],
  [/^Prime de parrainage de ([\d\s]+ DA) versée à (.+) \(premier retrait de (.+)\)\.$/, "صُرفت مكافأة إحالة بقيمة $1 إلى $2 (أول سحب لـ $3)."],
  [/^Prime de parrainage non versée : (.+), parrain de (.+), est suspendu\.$/, "لم تُصرف مكافأة الإحالة: $1، صاحب دعوة $2، موقوف."],
  [/^Prime de parrainage non versée : (.+) retire vers le même compte que son parrain (.+)\.$/, "لم تُصرف مكافأة الإحالة: يسحب $1 إلى الحساب نفسه الذي يستعمله صاحب دعوته $2."],
  [/^Prime de parrainage non versée : (.+), filleul de (.+), est suspendu\.$/, "لم تُصرف مكافأة الإحالة: $1، المدعوّ من طرف $2، موقوف."],
  [/^Prime de parrainage non versée : (.+) utilise la même boîte mail que son parrain (.+)\.$/, "لم تُصرف مكافأة الإحالة: يستعمل $1 صندوق البريد نفسه الذي يستعمله صاحب دعوته $2."],
  [/^Prime de parrainage non versée : (.+), filleul de (.+), a des clips validés à risque élevé\.$/, "لم تُصرف مكافأة الإحالة: لدى $1، المدعوّ من طرف $2، مقاطع مقبولة بخطورة عالية."],
);

// Académie (lib/server/validation.ts : lessonSchema, lessonMoveSchema ; academy.ts : journal d'activité). « Leçon
// introuvable » est dans le dictionnaire « shell ». Le titre ($1) et le nom ($2) restent tels quels.
Object.assign(I18N.ar, {
  "Titre manquant": "العنوان مفقود",
  "Titre en français manquant": "العنوان بالفرنسية مفقود",
  "Titre en français obligatoire": "العنوان بالفرنسية مطلوب",
  "Titre en français trop long (120 caractères maximum)": "العنوان بالفرنسية طويل جدًا (الحد الأقصى 120 حرفًا)",
  "Titre en anglais trop long (120 caractères maximum)": "العنوان بالإنجليزية طويل جدًا (الحد الأقصى 120 حرفًا)",
  "Titre en arabe trop long (120 caractères maximum)": "العنوان بالعربية طويل جدًا (الحد الأقصى 120 حرفًا)",
  "Résumé manquant": "الملخص مفقود",
  "Résumé en français manquant": "الملخص بالفرنسية مفقود",
  "Résumé en français obligatoire": "الملخص بالفرنسية مطلوب",
  "Résumé en français trop long (300 caractères maximum)": "الملخص بالفرنسية طويل جدًا (الحد الأقصى 300 حرف)",
  "Résumé en anglais trop long (300 caractères maximum)": "الملخص بالإنجليزية طويل جدًا (الحد الأقصى 300 حرف)",
  "Résumé en arabe trop long (300 caractères maximum)": "الملخص بالعربية طويل جدًا (الحد الأقصى 300 حرف)",
  "Contenu manquant": "المحتوى مفقود",
  "Contenu en français manquant": "المحتوى بالفرنسية مفقود",
  "Contenu en français obligatoire": "المحتوى بالفرنسية مطلوب",
  "Contenu en français trop long (8000 caractères maximum)": "المحتوى بالفرنسية طويل جدًا (الحد الأقصى 8 000 حرف)",
  "Contenu en anglais trop long (8000 caractères maximum)": "المحتوى بالإنجليزية طويل جدًا (الحد الأقصى 8 000 حرف)",
  "Contenu en arabe trop long (8000 caractères maximum)": "المحتوى بالعربية طويل جدًا (الحد الأقصى 8 000 حرف)",
  "Lien de la vidéo invalide": "رابط الفيديو غير صالح",
  "Lien de la vidéo trop long": "رابط الفيديو طويل جدًا",
  "Le lien de la vidéo doit être une adresse https://": "يجب أن يكون رابط الفيديو عنوانًا يبدأ بـ https://",
  "Catégorie manquante": "الفئة مفقودة",
  "Catégorie obligatoire": "الفئة مطلوبة",
  "Catégorie trop longue (40 caractères maximum)": "الفئة طويلة جدًا (الحد الأقصى 40 حرفًا)",
  "Emoji manquant": "الرمز التعبيري مفقود",
  "Emoji obligatoire": "الرمز التعبيري مطلوب",
  "Emoji trop long": "الرمز التعبيري طويل جدًا",
  "Durée invalide": "المدة غير صالحة",
  "Durée trop longue (120 minutes maximum)": "المدة طويلة جدًا (الحد الأقصى 120 دقيقة)",
  "Publication invalide": "حالة النشر غير صالحة",
  "Sens de déplacement invalide": "اتجاه التحريك غير صالح",
});
I18N_RX.ar.push(
  [/^Leçon « (.+) » ajoutée à l'Académie par (.+)\.$/, "أضاف $2 الدرس «$1» إلى الأكاديمية."],
  [/^Leçon « (.+) » ajoutée en brouillon par (.+)\.$/, "أضاف $2 الدرس «$1» كمسودة."],
  [/^Leçon « (.+) » modifiée par (.+)\.$/, "عدّل $2 الدرس «$1»."],
  [/^Leçon « (.+) » publiée dans l'Académie par (.+)\.$/, "نشر $2 الدرس «$1» في الأكاديمية."],
  [/^Leçon « (.+) » retirée de l'Académie \(brouillon\) par (.+)\.$/, "سحب $2 الدرس «$1» من الأكاديمية (مسودة)."],
  [/^Leçon « (.+) » supprimée par (.+)\.$/, "حذف $2 الدرس «$1»."],
);

// Confirmations de l'équipe (lib/server/rules.ts : RISK_UNCONFIRMED, riskAcceptedText, WITHDRAWAL_RISK_UNCONFIRMED,
// withdrawalRiskAcceptedText, withdrawalRiskDetail, amountChangedText, fundingChangedText, EXPECTED_COST_MISSING ;
// validation.ts : reviewTransactionSchema). Les noms et titres restent tels quels ; le détail d'un risque accepté ($4)
// est traduit à son tour (motifs « compte suspendu, … » et « N clips validés à risque élevé »).
Object.assign(I18N.ar, {
  "Clip à risque élevé : examinez ses signaux de risque, puis confirmez-le pour valider ce clip": "مقطع بخطورة عالية: راجِع مؤشرات الخطورة، ثم أكّد مراجعتك لقبول هذا المقطع",
  "Retrait à risque (compte suspendu ou clips à risque élevé) : examinez les alertes, puis confirmez-le pour payer ce retrait": "سحب ينطوي على خطورة (حساب موقوف أو مقاطع بخطورة عالية): راجِع التنبيهات، ثم أكّد مراجعتك لدفع هذا السحب",
  "Les frais de ce retrait atteignent son montant, rien ne serait versé au clipper : rejetez-le pour lui rendre ce montant": "رسوم هذا السحب تبلغ مبلغه، فلن يتلقى صانع المقاطع شيئًا: ارفضه لإعادة المبلغ إلى رصيده",
  "Aucun compte de retrait n'est enregistré avec cette demande : rejetez-la, le clipper en fera une nouvelle avec son compte": "لم يُسجَّل أي حساب سحب مع هذا الطلب: ارفضه، وسيقدّم صانع المقاطع طلبًا جديدًا بحسابه",
  "Confirmez le montant de l'opération": "أكّد مبلغ العملية",
  "Confirmez le montant débité à l'agence": "أكّد المبلغ المخصوم من رصيد الوكالة",
  "compte suspendu": "حساب موقوف",
  "1 clip validé à risque élevé": "مقطع مقبول واحد بخطورة عالية",
});
I18N_RX.ar.push(
  [/^Risque élevé accepté par (.+) pour le clip « (.+) » \(score (\d+)\/100\)\.$/, "قبِل $1 الخطورة العالية للمقطع «$2» (الدرجة $3/100)."],
  [/^Alerte de risque acceptée par (.+) pour le retrait de ([+-]?[\d\s]+ DA) de (.+) : (.+)\.$/, "قبِل $1 تنبيه الخطورة لسحب $3 بقيمة $2: $4."],
  [/^compte suspendu, (.+)$/, "حساب موقوف، $1"],
  [/^(\d+) clips validés à risque élevé$/, "مقاطع مقبولة بخطورة عالية (عددها $1)"],
  [/^Le montant de cette opération est de ([+-]?[\d\s]+ DA), et non ([+-]?[\d\s]+ DA) : vérifiez-la de nouveau$/, "مبلغ هذه العملية هو $1 وليس $2: تحقّق منها مجددًا"],
  [/^Le budget de cette campagne a changé pendant votre examen : ([+-]?[\d\s]+ DA) seront débités à l'agence, et non ([+-]?[\d\s]+ DA)\. Vérifiez-la de nouveau$/, "تغيّرت ميزانية هذه الحملة أثناء مراجعتك: سيُخصم $1 من رصيد الوكالة وليس $2. تحقّق منها مجددًا"],
);

// Suivi des erreurs du serveur (lib/server/monitoring.ts) : où une erreur est arrivée, dans la vue d'ensemble de l'admin.
// Les routes (« GET /api/state ») et les messages d'erreur restent tels quels.
Object.assign(I18N.ar, {
  "email": "البريد الإلكتروني",
  "chargily": "Chargily",
  "clôture du classement hebdomadaire": "إغلاق الترتيب الأسبوعي",
  "relevé des vues (enregistrement)": "رصد المشاهدات (الحفظ)",
});
I18N_RX.ar.push(
  [/^relevé des vues \((.+)\)$/, "رصد المشاهدات ($1)"],
  [/^vérification de compte \((.+)\)$/, "التحقق من الحساب ($1)"],
  [/^propriété de la vidéo \((.+)\)$/, "ملكية الفيديو ($1)"],
  [/^connexion (\S+) \(retour du fournisseur\)$/, "تسجيل الدخول عبر $1 (العودة من المزوّد)"],
  [/^connexion (\S+)$/, "تسجيل الدخول عبر $1"],
);

// Registre des mouvements d'argent (lib/server/ledger.ts, services/finance.ts, validation.ts : financeSchema,
// ledgerEntrySchema) : notes de l'ouverture du registre, erreurs, notification d'une correction de crédit (agence) et
// journal d'activité. Les noms ($1…) et les motifs saisis par l'équipe restent tels quels.
Object.assign(I18N.ar, {
  "Repris à l'ouverture du registre": "مُرحّل عند افتتاح السجل",
  "Réserve de la campagne à l'ouverture du registre (financement, ajouts et remboursements antérieurs compris)": "احتياطي الحملة عند افتتاح السجل (بما فيه التمويل والزيادات والاستردادات السابقة)",
  "Gain sans clip ni prime connus, repris à l'ouverture du registre": "ربح دون مقطع أو مكافأة معروفة، مُرحّل عند افتتاح السجل",
  "Écart entre le crédit enregistré et les mouvements connus, repris à l'ouverture du registre": "فارق بين الرصيد المسجّل والحركات المعروفة، مُرحّل عند افتتاح السجل",
  "La date ne peut pas être dans le futur": "لا يمكن أن يكون التاريخ في المستقبل",
  "Indiquez le motif": "اذكر السبب",
  "Indiquez le motif (3 caractères minimum)": "اذكر السبب (3 أحرف على الأقل)",
  "Type d'opération invalide": "نوع العملية غير صالح",
  "Type d'écriture invalide": "نوع القيد غير صالح",
  "Sens de la correction invalide": "اتجاه التصحيح غير صالح",
  "Choisissez l'agence": "اختر الوكالة",
  "Page invalide": "صفحة غير صالحة",
  "Date invalide (AAAA-MM-JJ)": "تاريخ غير صالح (YYYY-MM-DD)",
  "Mouvement du registre invalide": "حركة سجل غير صالحة",
  "Mouvement déjà enregistré au registre": "الحركة مسجّلة في السجل مسبقًا",
});
I18N_RX.ar.push(
  [/^Votre crédit a été corrigé de ([+-][\d\s]+ DA) par l'équipe \{brand\}\. Motif : ([\s\S]+)$/, "صحّح فريق {brand} رصيدك بمقدار $1. السبب: $2"],
  [/^Crédit de (.+) corrigé de ([+-][\d\s]+ DA) par (.+)\. Motif : ([\s\S]+)$/, "صحّح $3 رصيد $1 بمقدار $2. السبب: $4"],
  [/^Frais de prestataire de paiement de ([\d\s]+ DA) enregistrés par (.+)\. Motif : ([\s\S]+)$/, "سجّل $2 رسوم مزوّد دفع بقيمة $1. السبب: $3"],
  [/^Correction impossible : le crédit de l'agence \(([+-]?[\d\s]+ DA)\) deviendrait négatif$/, "التصحيح غير ممكن: سيصبح رصيد الوكالة ($1) سالبًا"],
);

// Clips de l'équipe, page par page (lib/server/validation.ts : clipListSchema). « Statut invalide », « Page invalide » et
// « Compte introuvable », « Campagne introuvable », « Clip introuvable » sont déjà plus haut.
Object.assign(I18N.ar, {
  "Tri invalide": "ترتيب غير صالح",
  "Clips invalides": "مقاطع غير صالحة",
  "Trop de clips demandés (50 au plus)": "عدد المقاطع المطلوبة كبير جدًا (50 على الأكثر)",
});

// Comptes de l'équipe, page par page (lib/server/validation.ts : userListSchema). « Statut invalide », « Page invalide » et
// « Compte introuvable » sont déjà plus haut.
Object.assign(I18N.ar, {
  "Rôle invalide": "دور غير صالح",
  "Recherche trop longue (100 caractères maximum)": "البحث طويل جدًا (100 حرف كحد أقصى)",
  "Pays invalides": "بلدان غير صالحة",
  "Comptes invalides": "حسابات غير صالحة",
  "Trop de comptes demandés (50 au plus)": "عدد الحسابات المطلوبة كبير جدًا (50 على الأكثر)",
});

// Opérations de l'équipe, page par page (lib/server/validation.ts : txListSchema). « Type de transaction invalide »,
// « Transaction introuvable », « Compte introuvable » et « Page invalide » sont déjà plus haut.
Object.assign(I18N.ar, {
  "Transactions invalides": "عمليات غير صالحة",
  "Trop de transactions demandées (50 au plus)": "عدد العمليات المطلوبة كبير جدًا (50 على الأكثر)",
});

// Journal d'audit de l'équipe (lib/server/validation.ts : auditListSchema) et motif obligatoire pour refuser un retrait ou
// une recharge et pour suspendre un compte. « Compte introuvable », « Page invalide » et « Motif trop long (300 caractères
// maximum) » sont déjà plus haut.
Object.assign(I18N.ar, {
  "Famille d'opérations invalide": "نوع العملية غير صالح",
  "Élément introuvable": "العنصر غير موجود",
  "Indiquez le motif du refus (3 caractères minimum)": "اذكر سبب الرفض (3 أحرف على الأقل)",
  "Indiquez le motif de la suspension (3 caractères minimum)": "اذكر سبب الإيقاف (3 أحرف على الأقل)",
});
// Refus d'un retrait ou d'une recharge : la notification cite le motif de l'équipe (texte libre, gardé tel quel).
I18N_RX.ar.push(
  [/^Votre retrait de ([+-]?[\d\s]+ DA) a été refusé : ([\s\S]+)$/, "رُفض سحبك بقيمة $1: $2"],
  [/^Votre recharge de ([+-]?[\d\s]+ DA) a été refusée? : ([\s\S]+)$/, "رُفض شحن رصيدك بقيمة $1: $2"],
);

// Conditions d'utilisation et âge minimum (lib/server/legal.ts, lib/server/validation.ts : signupSchema, consentSchema,
// settingsSchema). « Vous devez accepter les conditions d'utilisation » est déjà plus haut.
Object.assign(I18N.ar, {
  "Acceptez les conditions d'utilisation pour continuer": "وافق على شروط الاستخدام للمتابعة",
  "Confirmez avoir l'âge minimum requis": "أكّد أنك بلغت السن الأدنى المطلوب",
  "Âge minimum invalide": "السن الأدنى غير صالح",
  "Âge minimum : de 16 à 21 ans": "السن الأدنى: من 16 إلى 21 سنة",
});

// Suppression des comptes (lib/server/deletion.ts, services/deletion.ts) : erreurs, notifications, journal d'activité,
// libellé d'un retrait de clôture, refus de la prime de parrainage. « Compte supprimé » est dans admin.js.
Object.assign(I18N.ar, {
  "La suppression de votre compte est déjà demandée": "سبق أن طُلب حذف حسابك",
  "Aucune demande de suppression en cours": "لا يوجد طلب حذف قيد المعالجة",
  "Sous le retrait minimum, votre solde se retire en entier une fois tout le reste terminé (gains en rétention, clips et contestations en cours)": "إذا كان رصيدك دون الحد الأدنى للسحب، يُسحب كاملًا بعد تسوية كل ما تبقى (الأرباح قيد الحجز، والمقاطع والاعتراضات الجارية)",
  "Votre retrait de clôture est demandé : la suppression de votre compte ne peut plus être annulée": "طُلب سحبك الختامي: لم يعد بالإمكان إلغاء حذف حسابك",
  "Votre retrait de clôture est demandé : votre compte va être supprimé et n'accepte plus de nouveaux clips": "طُلب سحبك الختامي: سيُحذف حسابك ولم يعد يقبل مقاطع جديدة",
  "Mot de passe incorrect": "كلمة المرور غير صحيحة",
  "Confirmez la demande de suppression": "أكّد طلب الحذف",
  "Ce compte ne peut pas encore être supprimé : de l'argent lui est dû ou des opérations sont en cours.": "لا يمكن حذف هذا الحساب بعد: له مستحقات مالية أو عمليات جارية.",
  "Un compte de l'équipe ne peut pas être supprimé": "لا يمكن حذف حساب من حسابات الفريق",
  "Ce compte a déjà été supprimé": "حُذف هذا الحساب مسبقًا",
  "Ce compte a été supprimé : il ne peut plus être réactivé": "حُذف هذا الحساب: لا يمكن إعادة تفعيله",
  "Votre demande de suppression est enregistrée. L'équipe supprimera votre compte quand plus rien ne vous sera dû. Vous pouvez l'annuler dans Paramètres.": "سُجّل طلب الحذف. سيحذف الفريق حسابك عندما لا يتبقى لك أي مستحق. يمكنك إلغاؤه من الإعدادات.",
});
I18N_RX.ar.push(
  [/^Indiquez le motif de la suppression \((\d+) caractères minimum\) : le titulaire ne l'a pas demandée dans l'application$/, "اذكر سبب الحذف ($1 أحرف على الأقل): لم يطلبه صاحب الحساب في التطبيق"],
  [/^(.+) a demandé la suppression de son compte\.$/, "طلب $1 حذف حسابه."],
  [/^(.+) demande la suppression de son compte\.$/, "يطلب $1 حذف حسابه."],
  [/^(.+) a annulé sa demande de suppression\.$/, "ألغى $1 طلب حذف حسابه."],
  [/^Un compte clipper a été supprimé par (.+)\.$/, "حذف $1 حساب صانع مقاطع."],
  [/^Un compte agence a été supprimé par (.+)\.$/, "حذف $1 حساب وكالة."],
  [/^Retrait de clôture instantané vers RIB bancaire$/, "سحب ختامي فوري إلى حساب بنكي (RIB)"],
  [/^Retrait de clôture vers RIB bancaire$/, "سحب ختامي إلى حساب بنكي (RIB)"],
  [/^Retrait de clôture instantané vers (.+)$/, "سحب ختامي فوري إلى $1"],
  [/^Retrait de clôture vers (.+)$/, "سحب ختامي إلى $1"],
  [/^Sous le retrait minimum, retirez tout votre solde disponible \(([\d\s]+ DA)\) avant la suppression de votre compte$/, "دون الحد الأدنى للسحب، اسحب رصيدك المتاح كاملًا ($1) قبل حذف حسابك"],
  [/^Prime de parrainage non versée : le premier retrait de (.+), filleul de (.+), est un retrait de clôture sous le minimum\.$/, "لم تُصرف مكافأة الإحالة: أول سحب لـ $1، المدعوّ من طرف $2، سحب ختامي دون الحد الأدنى."],
);

// Équipe aux droits limités (lib/server/team.ts, services/team.ts) : refus et validation.
Object.assign(I18N.ar, {
  "Vos droits dans l'équipe ne permettent pas cette action": "صلاحياتك في الفريق لا تسمح بهذا الإجراء",
  "Membre de l'équipe introuvable": "عضو الفريق غير موجود",
  "Vous ne pouvez pas modifier vos propres droits ni votre statut": "لا يمكنك تعديل صلاحياتك ولا حالتك",
  "Ce membre a déjà choisi son mot de passe : en cas d'oubli, il utilise « Mot de passe oublié ? »": "اختار هذا العضو كلمة مروره بالفعل: إن نسيها، يستخدم «نسيت كلمة المرور؟»",
  "Ce membre est suspendu : réactivez-le d'abord": "هذا العضو موقوف: أعد تفعيله أولًا",
  "Domaine de l'équipe inconnu": "مجال غير معروف في الفريق",
  "Droits invalides": "صلاحيات غير صالحة",
  "Choisissez au moins un domaine, ou l'accès complet": "اختر مجالًا واحدًا على الأقل، أو الوصول الكامل",
  "Indiquez les droits ou le statut du membre": "حدّد صلاحيات العضو أو حالته",
});
