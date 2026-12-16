import { z } from "zod";
// Module de la seule langue française : la version autonome n'embarque que les langues de zod importées ainsi
// (web/offline/build.mjs écarte les autres de z.locales).
import fr from "zod/v4/locales/fr.js";
import { PLATFORMS } from "./gradients";
import { CAP_SCOPES, normalizeReferralCode } from "./rules";
import { LEDGER_GROUP_NAMES, MANUAL_NOTE_MIN } from "./ledger";
import { AUDIT_GROUP_NAMES, AUDIT_REASON_MAX, AUDIT_REASON_MIN } from "./audit";
import { MIN_AGE_MAX, MIN_AGE_MIN } from "./legal";
import { DELETION_CONFIRM_REQUIRED } from "./deletion";
import { TEAM_AREAS } from "./team";
import { CLIPPER_ANSWER_FILES, CLIPPER_ANSWER_MAX, CLIPPER_ANSWER_MIN, CLIPPER_DECISIONS, CLIPPER_MESSAGE_MAX, CLIPPER_REVIEW_STATUSES } from "./clipper-review";

// Messages par défaut de zod en français (champs sans message dédié) : l'API répond dans la langue source de l'app,
// que l'interface traduit à l'affichage (dictionnaires « server » de web/src/i18n/). Vaut aussi pour la version autonome.
z.config(fr());

const text = (label: string, max: number) => z.string({ error: `${label} manquant` }).trim().min(1, `${label} obligatoire`).max(max, `${label} trop long`);
/**
 * Motif obligatoire d'une décision de l'équipe inscrite au journal d'audit (lib/server/audit.ts) : suspension d'un compte,
 * refus d'un retrait ou d'une recharge. 3 à 300 caractères.
 */
const auditReason = (missing: string) => z.string({ error: `${missing} (${AUDIT_REASON_MIN} caractères minimum)` }).trim()
  .min(AUDIT_REASON_MIN, `${missing} (${AUDIT_REASON_MIN} caractères minimum)`).max(AUDIT_REASON_MAX, `Motif trop long (${AUDIT_REASON_MAX} caractères maximum)`);
const money = (label: string) => z.coerce.number({ error: `${label} invalide` }).int(`${label} invalide`).min(0, `${label} invalide`).max(1_000_000_000, `${label} trop élevé`);

export const email = z.string().trim().toLowerCase().email("Adresse email invalide").max(200);
export const password = z.string().min(1, "Mot de passe obligatoire").max(200);
export const code = z.string().trim().regex(/^\d{6}$/, "Le code contient 6 chiffres");

/**
 * Code de parrainage reçu avec une inscription (lien « ?ref= ») : facultatif, et une valeur qui ne peut pas être un code
 * est ignorée (jamais une erreur : un lien abîmé ne doit pas empêcher l'inscription).
 */
const referralRef = z.unknown().transform((v) => normalizeReferralCode(v) ?? undefined).optional();

export const LOCALES = ["fr", "en", "ar"] as const;
/**
 * Langue de l'interface envoyée avec une inscription ou un mot de passe oublié : langue de l'email du code (constat I4 de
 * l'audit final). Facultative, et une valeur inconnue est ignorée (email en français) au lieu de bloquer la demande.
 */
const emailLocale = z.enum(LOCALES).optional().catch(undefined);
/** Case « j'ai au moins N ans » de l'inscription et de l'écran des conditions (âge minimum : réglage minAge). */
const ADULT_REQUIRED = "Confirmez avoir l'âge minimum requis";

export const signupSchema = z.object({
  role: z.enum(["clipper", "agence"]),
  name: text("Nom", 80),
  contact: z.string().trim().max(80).optional(),
  email, country: text("Pays", 60), password,
  terms: z.literal(true, { error: "Vous devez accepter les conditions d'utilisation" }),
  adult: z.literal(true, { error: ADULT_REQUIRED }),
  ref: referralRef,
  locale: emailLocale,
});
/** Écran des conditions (POST /api/me/consent) : mêmes cases que l'inscription ; locale : langue des textes lus. */
export const consentSchema = z.object({
  terms: z.literal(true, { error: "Vous devez accepter les conditions d'utilisation" }),
  adult: z.literal(true, { error: ADULT_REQUIRED }),
  locale: emailLocale,
});
export const verifySchema = z.object({ email, code });
export const loginSchema = z.object({ email, password });
export const forgotSchema = z.object({ email, locale: emailLocale });
export const resetSchema = z.object({ email, code, password });
// Code de la double authentification de l'équipe (6 chiffres de son application) ; secret : à l'activation, la clé
// proposée par le serveur (lib/server/services/two-factor.ts), renvoyée avec le premier code.
export const twoFactorSchema = z.object({ code, secret: z.string().regex(/^[A-Z2-7]{32}$/, "Clé de la double authentification invalide").optional() });
// current : obligatoire si le compte a déjà un mot de passe (un compte créé avec Google, Apple ou Discord peut en définir un).
export const changePasswordSchema = z.object({ current: z.string().max(200).default(""), next: password });

/**
 * Image (photo de profil, couverture d'agence, photo de campagne), recadrée et compressée dans le navigateur (web/src/ui.js).
 * - data URL JPEG, PNG ou WebP : nouvelle image (le serveur la range dans la table media, la version autonome la garde telle quelle) ;
 * - adresse déjà enregistrée (« /api/media/<id> » ou data URL) : image inchangée, acceptée seulement si c'est l'image actuelle ;
 * - "" ou null : image retirée.
 */
export const IMAGE_DATA_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
export const MEDIA_URL = /^\/api\/media\/[a-z0-9]{16}$/;
export const MAX_IMAGE_CHARS = 2_000_000; // environ 1,5 Mo une fois décodée
export const imageRef = z.union([z.literal(""), z.null(), z.string().max(MAX_IMAGE_CHARS, "Image trop lourde (1,5 Mo maximum)")
  .refine((v) => IMAGE_DATA_URL.test(v) || MEDIA_URL.test(v), "Image invalide (JPEG, PNG ou WebP)")]);

export const profileSchema = z.object({
  name: text("Nom", 80).optional(),
  contact: z.string().trim().max(80).optional(),
  country: text("Pays", 60).optional(),
  bio: z.string().trim().max(300).optional(),
  // Ignoré depuis la vérification des comptes sociaux (users.handles suit les comptes vérifiés) ; accepté pour les anciennes versions de l'app.
  handles: z.object({ tiktok: z.string().trim().max(60).optional(), instagram: z.string().trim().max(60).optional(), youtube: z.string().trim().max(60).optional(), facebook: z.string().trim().max(60).optional() }).optional(),
  payoutMethod: z.enum(["BaridiMob", "CCP", "RIB bancaire"]).optional(),
  payoutAccount: z.string().trim().max(60).optional(),
  /** Photo de profil (tous les comptes) et photo de couverture (agences). */
  avatar: imageRef.optional(),
  cover: imageRef.optional(),
  /** Langue de l'interface, mémorisée sur le compte. */
  locale: z.enum(LOCALES).optional(),
});

export const campaignSchema = z.object({
  title: text("Titre", 60),
  brand: z.string().trim().max(40).optional(),
  // Une catégorie de la liste, ou celle précisée par l'agence quand elle choisit « Autre » (texte libre).
  category: z.string({ error: "Catégorie manquante" }).trim().min(2, "Précisez la catégorie").max(30, "Catégorie trop longue (30 caractères maximum)")
    .refine((v) => v.toLowerCase() !== "autre", "Précisez la catégorie"),
  rate: money("Tarif").pipe(z.number().min(20, "Tarif minimum : 20 DA pour 1 000 vues").max(2000, "Tarif trop élevé")),
  budget: money("Budget"),
  minPayout: money("Seuil minimum"),
  maxPayout: money("Plafond"),
  /** Plafond par clip, toutes plateformes confondues (par défaut), ou par plateforme : voir CAP_SCOPES et payoutDelta. */
  capScope: z.enum(CAP_SCOPES, { error: "Choix du plafond inconnu" }).default("clip"),
  emoji: z.string().trim().min(1).max(8).default("🎬"),
  platforms: z.array(z.enum(PLATFORMS as [string, ...string[]])).min(1, "Choisissez au moins une plateforme")
    .refine((l) => new Set(l).size === l.length, "Plateforme en double"),
  rules: z.array(z.string().trim().min(1).max(160)).max(12).default([]),
  /** Photo de la campagne (facultative) : remplace la couverture en dégradé. */
  image: imageRef.optional(),
});

export const campaignStatusSchema = z.object({
  status: z.enum(["Active", "En pause", "Terminée", "Refusée"]).optional(),
  top: z.boolean().optional(),
  /** Motif d'un refus par l'équipe (obligatoire avec status « Refusée »), transmis à l'agence. */
  reason: z.string().trim().max(300, "Motif trop long (300 caractères maximum)").optional(),
  /**
   * Approbation d'une campagne en attente par l'équipe : montant débité à l'agence affiché dans la confirmation (budget +
   * commission), obligatoire ; le serveur refuse si le budget a changé depuis (setCampaignStatus).
   */
  expectedCost: z.number().int().min(0).optional(),
});

export const amountSchema = z.object({ amount: money("Montant").pipe(z.number().min(1, "Montant invalide")) });
export const membershipSchema = z.object({ joined: z.boolean().optional(), favorite: z.boolean().optional() });
/** Un clip publié sur une ou plusieurs plateformes de la campagne : un lien par plateforme (un clip enregistré par lien). */
export const clipSchema = z.object({
  campaignId: z.string().min(1),
  title: text("Titre", 100),
  links: z.array(z.object({ platform: z.enum(PLATFORMS as [string, ...string[]], { error: "Plateforme inconnue" }), url: text("Lien", 500) }))
    .min(1, "Ajoutez le lien de votre clip").max(PLATFORMS.length)
    .refine((l) => new Set(l.map((x) => x.platform)).size === l.length, "Un seul lien par plateforme")
    .refine((l) => new Set(l.map((x) => x.url.trim())).size === l.length, "Le même lien est indiqué deux fois"),
});
/**
 * Décision de l'équipe sur un clip. Validation d'un clip dont la propriété de la vidéo n'a pas été vérifiée par l'API :
 * confirmOwnership (l'équipe l'a vérifiée elle-même) ; d'un clip à risque élevé : confirmRisk (signaux examinés).
 * Sans la confirmation nécessaire, le serveur refuse la validation (validateClip).
 */
export const reviewClipSchema = z.discriminatedUnion("approve", [
  z.object({ approve: z.literal(true), confirmOwnership: z.boolean().optional(), confirmRisk: z.boolean().optional() }),
  z.object({ approve: z.literal(false), reason: text("Motif", 200) }),
]);
/** Propriété de la vidéo d'un clip confirmée à la main par l'équipe (clip validé avant le contrôle de propriété). */
export const ownershipSchema = z.object({ confirm: z.literal(true, { error: "Confirmez avoir vérifié la propriété de la vidéo" }) });
/**
 * Recours d'un clipper contre le refus d'un clip : son explication (20 à 1 000 caractères) et une preuve obligatoire,
 * une capture d'écran envoyée en data URL JPEG, PNG ou WebP (réduite dans le navigateur, sans recadrage).
 */
export const appealSchema = z.object({
  message: z.string({ error: "Message manquant" }).trim()
    .min(20, "Expliquez votre contestation en 20 caractères au moins").max(1000, "Message trop long (1 000 caractères maximum)"),
  proof: z.string({ error: "Ajoutez une capture d'écran comme preuve" }).min(1, "Ajoutez une capture d'écran comme preuve")
    .max(MAX_IMAGE_CHARS, "Image trop lourde (1,5 Mo maximum)").refine((v) => IMAGE_DATA_URL.test(v), "Image invalide (JPEG, PNG ou WebP)"),
});
/**
 * Décision de l'équipe sur un recours : acceptation (le clip est validé) ou refus, motif obligatoire dans les deux cas.
 * confirmOwnership, confirmRisk : comme pour une validation (reviewClipSchema).
 */
export const reviewAppealSchema = z.object({
  approve: z.boolean({ error: "Indiquez votre décision" }),
  confirmOwnership: z.boolean().optional(),
  confirmRisk: z.boolean().optional(),
  reason: z.string({ error: "Motif manquant" }).trim()
    .min(3, "Indiquez le motif de votre décision (3 caractères minimum)").max(300, "Motif trop long (300 caractères maximum)"),
});
/**
 * Message d'une conversation de campagne (1 à 1 000 caractères). clipperId : la conversation visée, obligatoire pour
 * l'agence ou l'équipe qui répond ; ignoré pour un clipper (sa propre conversation).
 */
export const messageSchema = z.object({
  body: z.string({ error: "Message manquant" }).trim().min(1, "Écrivez votre message").max(1000, "Message trop long (1 000 caractères maximum)"),
  clipperId: z.string().trim().min(1).max(64).optional(),
});
/** Conversation ouverte : les messages de l'autre côté sont marqués comme lus (clipperId : comme pour messageSchema). */
export const readThreadSchema = z.object({
  campaignId: z.string({ error: "Campagne manquante" }).trim().min(1, "Campagne manquante").max(64),
  clipperId: z.string().trim().min(1).max(64).optional(),
});
/** Compte social d'un clipper (Profil → Comptes sociaux) : identifiant ou adresse du profil, normalisé par le service (normalizeHandle). */
export const socialAccountSchema = z.object({
  platform: z.enum(PLATFORMS as [string, ...string[]], { error: "Plateforme inconnue" }),
  handle: text("Identifiant", 200),
});
/** Relevé saisi par l'équipe : vues, et likes facultatifs (absents ou null : les likes connus sont gardés). */
export const viewsSchema = z.object({ views: z.coerce.number().int().min(0).max(1_000_000_000), likes: z.coerce.number().int().min(0).max(1_000_000_000).nullish() });
export const withdrawSchema = z.object({ amount: money("Montant").pipe(z.number().min(1, "Montant invalide")), instant: z.boolean().default(false) });
// La carte Visa / Mastercard n'est plus un moyen de recharge (audit final, C2) : aucun prestataire ne la débite, et le
// numéro, l'expiration et le code de sécurité ne doivent pas être saisis sur nos pages. Elle reviendra avec un prestataire
// qui affiche sa propre page de paiement. Les recharges déjà annoncées par carte restent affichées et traitées comme avant.
export const CREDIT_METHODS = ["virement bancaire", "carte Edahabia", "carte CIB"] as const;
/** Moyens de recharge payés en ligne via Chargily Pay (le virement est confirmé à la main par l'équipe). */
export const ONLINE_CREDIT_METHODS = ["carte Edahabia", "carte CIB"] as const satisfies readonly (typeof CREDIT_METHODS)[number][];
/** Recharge du crédit d'une agence annoncée par virement bancaire (Edahabia et CIB : paiement en ligne). */
export const creditSchema = z.object({
  amount: money("Montant").pipe(z.number().min(10000, "Recharge minimum : 10 000 DA")),
  method: z.enum(CREDIT_METHODS, { error: "Moyen de paiement inconnu" }),
})
  // Edahabia et CIB se paient en ligne (POST /api/credit/checkout) : le crédit arrive avec la confirmation de Chargily.
  .refine((d) => !(ONLINE_CREDIT_METHODS as readonly string[]).includes(d.method), { message: "Carte Edahabia ou CIB : utilisez le paiement en ligne", path: ["method"] });
/** Paiement en ligne d'une recharge : montant et carte (Edahabia ou CIB), puis page de paiement de Chargily Pay. */
export const checkoutSchema = z.object({
  amount: money("Montant").pipe(z.number().min(10000, "Recharge minimum : 10 000 DA")),
  method: z.enum(ONLINE_CREDIT_METHODS, { error: "Paiement en ligne : carte Edahabia ou CIB" }),
});
/** Mode simulé : issue du paiement choisie sur la page de paiement simulée (payé ou annulé). */
export const simulatePaymentSchema = z.object({ paid: z.boolean() });
/**
 * Décision de l'équipe sur une opération en attente : retrait à payer ou recharge annoncée à confirmer. Validation :
 * expectedAmount, le montant affiché dans la confirmation (retrait : montant demandé ; recharge : montant annoncé), comparé
 * par le serveur ; confirmRisk : alertes de risque d'un retrait examinées (withdrawalRisks). Refus : motif obligatoire,
 * transmis au clipper ou à l'agence et inscrit au journal d'audit.
 */
export const reviewTransactionSchema = z.discriminatedUnion("approve", [
  z.object({
    approve: z.literal(true),
    expectedAmount: z.number({ error: "Confirmez le montant de l'opération" }).int("Montant invalide").min(0, "Montant invalide"),
    confirmRisk: z.boolean().optional(),
  }),
  z.object({ approve: z.literal(false), reason: auditReason("Indiquez le motif du refus") }),
], { error: "Indiquez votre décision" });
/**
 * Filtres de l'export CSV des transactions (paramètres de GET /api/admin/transactions/export) : type, statut, période
 * (jours « AAAA-MM-JJ », inclus). Un paramètre vide compte comme absent.
 */
const exportDay = (label: string) => z.preprocess((v) => (v === "" || v === null ? undefined : v),
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, `${label} invalide (AAAA-MM-JJ)`).refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), `${label} invalide (AAAA-MM-JJ)`).optional());
const exportOptional = <T extends z.ZodTypeAny>(schema: T) => z.preprocess((v) => (v === "" || v === null ? undefined : v), schema.optional());
export const exportSchema = z.object({
  type: exportOptional(z.enum(["gain", "retrait", "recharge"], { error: "Type de transaction invalide" })),
  status: exportOptional(z.enum(["Validé", "En cours", "Refusé"], { error: "Statut invalide" })),
  from: exportDay("Date de début"),
  to: exportDay("Date de fin"),
}).refine((f) => !f.from || !f.to || f.from <= f.to, { message: "La date de début doit précéder la date de fin" });
/**
 * Filtres du tableau de bord financier (paramètres de GET /api/admin/finance et de son export) : période (jours
 * « AAAA-MM-JJ », inclus), groupe de mouvements (LEDGER_GROUPS de lib/server/ledger.ts) et page du détail des opérations.
 * Un paramètre vide compte comme absent.
 */
export const financeSchema = z.object({
  from: exportDay("Date de début"),
  to: exportDay("Date de fin"),
  group: exportOptional(z.enum(LEDGER_GROUP_NAMES, { error: "Type d'opération invalide" })),
  page: exportOptional(z.coerce.number({ error: "Page invalide" }).int("Page invalide").min(0, "Page invalide").max(100_000, "Page invalide")),
}).refine((f) => !f.from || !f.to || f.from <= f.to, { message: "La date de début doit précéder la date de fin" });
/** Clips et comptes par page (GET /api/admin/clips, /api/admin/users) : autant que de lignes par page dans les listes de l'interface (PAGE_ROWS, web/src/ui.js). */
export const CLIP_PAGE_SIZE = 50;
export const USER_PAGE_SIZE = 50;
// Liste séparée par des virgules (identifiants, pays) : éléments sans espaces autour, vides et doublons ignorés.
const commaList = (max: number, item: z.ZodString, tooMany: string, invalid: string) => z.string().max(max * 65, tooMany)
  .transform((s) => [...new Set(s.split(",").map((x) => x.trim()).filter(Boolean))])
  .pipe(z.array(item).min(1, invalid).max(max, tooMany));
const listPage = exportOptional(z.coerce.number({ error: "Page invalide" }).int("Page invalide").min(0, "Page invalide").max(100_000, "Page invalide"));
/**
 * Clips de l'équipe page par page (paramètres de GET /api/admin/clips) : statut (tous sans statut), tri (récents par
 * défaut, ou risque le plus élevé), clipper (user) ou campagne, page ; ou ids : des clips précis, par leurs identifiants
 * séparés par des virgules (une page au plus : fiches ouvertes). Un paramètre vide compte comme absent.
 */
export const clipListSchema = z.object({
  status: exportOptional(z.enum(["En attente", "Validée", "Refusée"], { error: "Statut invalide" })),
  sort: exportOptional(z.enum(["recent", "risk"], { error: "Tri invalide" })),
  user: exportOptional(z.string().max(64, "Compte introuvable")),
  campaign: exportOptional(z.string().max(64, "Campagne introuvable")),
  ids: exportOptional(commaList(CLIP_PAGE_SIZE, z.string().max(64, "Clip introuvable"), "Trop de clips demandés (50 au plus)", "Clips invalides")),
  page: listPage,
});
/**
 * Clips reçus par une agence page par page (paramètres de GET /api/agency/clips) : mêmes règles que pour l'équipe, sans tri
 * ni clipper ; statut, campagne (une des siennes), page ; ou ids (des clips de ses campagnes).
 */
export const agencyClipListSchema = clipListSchema.pick({ status: true, campaign: true, ids: true, page: true });
/**
 * Comptes de l'équipe page par page (paramètres de GET /api/admin/users) : rôle, statut, recherche (nom, email, pays) et
 * countries (pays dont le nom traduit contient la recherche, séparés par des virgules), page ; ou ids : des comptes
 * précis (fiche ouverte par un lien). Un paramètre vide compte comme absent.
 */
export const userListSchema = z.object({
  role: exportOptional(z.enum(["clipper", "agence", "admin"], { error: "Rôle invalide" })),
  status: exportOptional(z.enum(["Actif", "Suspendu"], { error: "Statut invalide" })),
  // Vérification des clippers : les clippers de ce statut (comptes supprimés exclus).
  verification: exportOptional(z.enum(CLIPPER_REVIEW_STATUSES, { error: "Statut de vérification invalide" })),
  q: exportOptional(z.string().trim().max(100, "Recherche trop longue (100 caractères maximum)").transform((s) => s || undefined)),
  countries: exportOptional(commaList(30, z.string().max(60, "Pays invalides"), "Pays invalides", "Pays invalides")),
  ids: exportOptional(commaList(USER_PAGE_SIZE, z.string().max(64, "Compte introuvable"), "Trop de comptes demandés (50 au plus)", "Comptes invalides")),
  page: listPage,
});
export const TX_PAGE_SIZE = 50;
/**
 * Opérations de l'équipe page par page (paramètres de GET /api/admin/transactions) : type (retraits ou recharges ; les
 * deux sans type), compte (user), page ; at : à la place de page, la page qui contient cette opération (lien d'une
 * notification ou d'une anomalie des Finances) ; ou ids : des opérations précises (modale ouverte). Un paramètre vide
 * compte comme absent.
 */
export const txListSchema = z.object({
  type: exportOptional(z.enum(["retrait", "recharge"], { error: "Type de transaction invalide" })),
  user: exportOptional(z.string().max(64, "Compte introuvable")),
  at: exportOptional(z.string().max(64, "Transaction introuvable")),
  ids: exportOptional(commaList(TX_PAGE_SIZE, z.string().max(64, "Transaction introuvable"), "Trop de transactions demandées (50 au plus)", "Transactions invalides")),
  page: listPage,
});
/**
 * Écriture de l'équipe au registre (POST /api/admin/finance/entries) : correction du crédit d'une agence (ajout ou retrait)
 * ou frais d'un prestataire de paiement (date facultative, aujourd'hui par défaut), toujours avec un montant et un motif.
 */
const ledgerNote = z.string({ error: "Indiquez le motif" }).trim().min(MANUAL_NOTE_MIN, `Indiquez le motif (${MANUAL_NOTE_MIN} caractères minimum)`).max(300, "Motif trop long (300 caractères maximum)");
const ledgerAmount = money("Montant").pipe(z.number().min(1, "Montant invalide"));
export const ledgerEntrySchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("correction"), agencyId: z.string({ error: "Choisissez l'agence" }).trim().min(1, "Choisissez l'agence").max(64, "Agence introuvable"),
    direction: z.enum(["credit", "debit"], { error: "Sens de la correction invalide" }), amount: ledgerAmount, note: ledgerNote,
  }),
  z.object({ kind: z.literal("frais_prestataire"), amount: ledgerAmount, note: ledgerNote, date: exportDay("Date") }),
], { error: "Type d'écriture invalide" });
/**
 * Demande de suppression de son compte (POST /api/me/deletion) : case de confirmation cochée, et mot de passe actuel si le
 * compte en a un (vérifié par services/deletion.ts ; un compte créé avec Google, Apple ou Discord n'en a pas toujours).
 */
export const deletionRequestSchema = z.object({
  confirm: z.literal(true, { error: DELETION_CONFIRM_REQUIRED }),
  password: z.string().max(200).optional(),
});
/** Suppression d'un compte par l'équipe (POST /api/admin/users/[id]/delete) : motif, exigé si le titulaire n'a rien demandé dans l'app. */
export const accountDeletionSchema = z.object({
  reason: z.string().trim().max(AUDIT_REASON_MAX, `Motif trop long (${AUDIT_REASON_MAX} caractères maximum)`).optional(),
});
/**
 * Statut d'un compte décidé par l'équipe : suspension avec un motif obligatoire, réactivation avec un motif facultatif ;
 * l'un et l'autre sont inscrits au journal d'audit (le motif n'est pas envoyé au titulaire du compte).
 */
export const userStatusSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("Suspendu"), reason: auditReason("Indiquez le motif de la suspension") }),
  z.object({ status: z.literal("Actif"), reason: z.string().trim().max(AUDIT_REASON_MAX, `Motif trop long (${AUDIT_REASON_MAX} caractères maximum)`).optional() }),
], { error: "Statut invalide" });
/**
 * Droits d'un membre de l'équipe (lib/server/team.ts) : null, accès complet ; sinon au moins un domaine, rangés dans
 * l'ordre de TEAM_AREAS, sans doublon.
 */
const teamRights = z.array(z.enum(TEAM_AREAS, { error: "Domaine de l'équipe inconnu" }), { error: "Droits invalides" })
  .min(1, "Choisissez au moins un domaine, ou l'accès complet").max(TEAM_AREAS.length, "Droits invalides")
  .transform((list) => TEAM_AREAS.filter((a) => list.includes(a)))
  .nullable();
/** Invitation dans l'équipe (POST /api/admin/team) ; locale : langue de l'interface, celle de l'email d'invitation. */
export const teamInviteSchema = z.object({ name: text("Nom", 80), email, rights: teamRights, locale: emailLocale });
/** Invitation envoyée de nouveau à un membre qui n'a pas encore choisi son mot de passe (POST /api/admin/team/[id]/invitation). */
export const teamResendSchema = z.object({ locale: emailLocale });
/**
 * Membre de l'équipe modifié (PATCH /api/admin/team/[id]) : ses droits, ou son statut (suspension avec un motif
 * obligatoire, réactivation avec un motif facultatif), l'un ou l'autre ; inscrits au journal d'audit.
 */
export const teamMemberSchema = z.object({
  rights: teamRights.optional(),
  status: z.enum(["Actif", "Suspendu"], { error: "Statut invalide" }).optional(),
  reason: z.string().trim().max(AUDIT_REASON_MAX, `Motif trop long (${AUDIT_REASON_MAX} caractères maximum)`).optional(),
}).refine((v) => (v.rights === undefined) !== (v.status === undefined), { error: "Indiquez les droits ou le statut du membre" })
  .refine((v) => v.status !== "Suspendu" || (v.reason ?? "").length >= AUDIT_REASON_MIN, { error: `Indiquez le motif de la suspension (${AUDIT_REASON_MIN} caractères minimum)` });
/**
 * Journal d'audit page par page (paramètres de GET /api/admin/audit) : famille d'opérations (AUDIT_GROUPS), auteur (actor),
 * élément visé (target : son identifiant), page. Un paramètre vide compte comme absent.
 */
export const auditListSchema = z.object({
  group: exportOptional(z.enum(AUDIT_GROUP_NAMES, { error: "Famille d'opérations invalide" })),
  actor: exportOptional(z.string().max(64, "Compte introuvable")),
  target: exportOptional(z.string().max(64, "Élément introuvable")),
  page: listPage,
});
/**
 * Vérification des clippers (lib/server/clipper-review.ts) : décision de l'équipe (le statut que prend le profil ; message
 * obligatoire pour un refus et une demande d'informations, contrôlé par clipperDecisionError), puis réponse du clipper à
 * une demande d'informations (texte et 3 justificatifs au plus, images en data URL JPEG, PNG ou WebP).
 */
export const clipperDecisionSchema = z.object({
  status: z.enum(CLIPPER_DECISIONS, { error: "Décision invalide" }),
  message: z.string().trim().max(CLIPPER_MESSAGE_MAX, "Message trop long (500 caractères maximum)").optional(),
});
export const clipperAnswerSchema = z.object({
  message: z.string({ error: "Message manquant" }).trim()
    .min(CLIPPER_ANSWER_MIN, "Répondez en 10 caractères au moins").max(CLIPPER_ANSWER_MAX, "Message trop long (1 000 caractères maximum)"),
  files: z.array(z.string().max(MAX_IMAGE_CHARS, "Image trop lourde (1,5 Mo maximum)").refine((v) => IMAGE_DATA_URL.test(v), "Image invalide (JPEG, PNG ou WebP)"), { error: "Justificatifs invalides" })
    .max(CLIPPER_ANSWER_FILES, "3 justificatifs au maximum").optional().default([]),
});
/** Badge de vérification : demande d'une agence (message facultatif pour l'équipe), puis décision de l'admin. */
export const verificationRequestSchema = z.object({ message: z.string().trim().max(300, "Message trop long (300 caractères maximum)").optional() });
export const verificationReviewSchema = z.object({
  decision: z.enum(["approve", "reject", "revoke"]),
  reason: z.string().trim().max(200, "Motif trop long (200 caractères maximum)").optional(),
});
/** Connexion Google, Apple ou Discord. */
export const OAUTH_PROVIDERS = ["google", "apple", "discord"] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];
/** Version autonome uniquement : connexion simulée (aucun échange avec le fournisseur). */
// mode : « login » (connexion d'un compte existant) ou « signup » (inscription avec le rôle choisi, ou connexion si le compte existe).
export const oauthDemoSchema = z.object({ provider: z.enum(OAUTH_PROVIDERS), name: text("Nom", 80), email, role: z.enum(["clipper", "agence"]).default("clipper"), mode: z.enum(["login", "signup"]).default("signup"), ref: referralRef });
export const settingsSchema = z.object({
  maintenance: z.boolean(), signupsOpen: z.boolean(), announcement: z.string().trim().max(200),
  minWithdraw: z.number().int().min(0), commissionRate: z.number().int().min(0).max(50), minBudget: z.number().int().min(0),
  earningDays: z.number().int().min(1).max(60), holdDays: z.number().int().min(0).max(60),
  instantFeePercent: z.number().min(0).max(20), instantMinFee: z.number().int().min(0),
  // Primes du classement hebdomadaire : une par rang, du 1er au 10e, en DA.
  weeklyPrizes: z.array(z.number({ error: "Prime du classement invalide" }).int("Prime du classement invalide").min(0, "Prime du classement invalide").max(1_000_000, "Prime du classement trop élevée (1 000 000 DA maximum)"), { error: "Primes du classement invalides" })
    .length(10, "Indiquez les 10 primes du classement"),
  // Prime de parrainage versée au premier retrait d'un filleul, en DA.
  referralBonus: z.number({ error: "Prime de parrainage invalide" }).int("Prime de parrainage invalide").min(0, "Prime de parrainage invalide").max(1_000_000, "Prime de parrainage trop élevée (1 000 000 DA maximum)"),
  // Âge minimum pour s'inscrire (attesté avec les conditions), en années.
  minAge: z.number({ error: "Âge minimum invalide" }).int("Âge minimum invalide").min(MIN_AGE_MIN, `Âge minimum : de ${MIN_AGE_MIN} à ${MIN_AGE_MAX} ans`).max(MIN_AGE_MAX, `Âge minimum : de ${MIN_AGE_MIN} à ${MIN_AGE_MAX} ans`),
}).partial();

// Académie : leçon écrite par l'équipe. Titre, résumé et contenu en français obligatoires, en anglais et en arabe
// facultatifs (un champ vide n'est pas enregistré : l'interface affiche alors le français).
const lessonField = (label: string, max: number) => z.object({
  fr: z.string({ error: `${label} en français manquant` }).trim().min(1, `${label} en français obligatoire`).max(max, `${label} en français trop long (${max} caractères maximum)`),
  en: z.string().trim().max(max, `${label} en anglais trop long (${max} caractères maximum)`).optional().transform((v) => v || undefined),
  ar: z.string().trim().max(max, `${label} en arabe trop long (${max} caractères maximum)`).optional().transform((v) => v || undefined),
}, { error: `${label} manquant` });
/** Lien de la vidéo : vide (aucune vidéo) ou une adresse https. */
const lessonVideo = z.string({ error: "Lien de la vidéo invalide" }).trim().max(500, "Lien de la vidéo trop long").nullable().optional()
  .transform((v) => v || null)
  .refine((v) => { if (v === null) return true; try { return new URL(v).protocol === "https:"; } catch { return false; } }, "Le lien de la vidéo doit être une adresse https://");
export const lessonSchema = z.object({
  category: z.string({ error: "Catégorie manquante" }).trim().min(1, "Catégorie obligatoire").max(40, "Catégorie trop longue (40 caractères maximum)"),
  emoji: z.string({ error: "Emoji manquant" }).trim().min(1, "Emoji obligatoire").max(16, "Emoji trop long"),
  minutes: z.number({ error: "Durée invalide" }).int("Durée invalide").min(1, "Durée invalide").max(120, "Durée trop longue (120 minutes maximum)"),
  videoUrl: lessonVideo,
  title: lessonField("Titre", 120),
  summary: lessonField("Résumé", 300),
  body: lessonField("Contenu", 8000),
  published: z.boolean({ error: "Publication invalide" }),
});
export type LessonInput = z.infer<typeof lessonSchema>;
export const lessonMoveSchema = z.object({ direction: z.enum(["up", "down"], { error: "Sens de déplacement invalide" }) });
