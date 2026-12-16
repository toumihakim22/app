import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, type AnyPgColumn } from "drizzle-orm/pg-core";
import type { TeamArea } from "../team";

const id = () => text("id").primaryKey();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export type Role = "clipper" | "agence" | "admin";
/**
 * Vérification d'un compte par l'équipe (même colonne, deux usages ; « verified » donne le badge à côté du nom) :
 * - agence, badge demandé (services/verification.ts) : none (aucune demande), pending (demande en cours), verified, rejected ;
 * - clipper, examen du profil (services/clipper-review.ts), qui ne bloque jamais son activité : pending (en attente
 *   d'examen, dès l'inscription), reviewing (en cours d'examen), verified, rejected (refusé, avec un motif), info
 *   (informations complémentaires demandées).
 */
export type Verification = "none" | "pending" | "reviewing" | "verified" | "rejected" | "info";
export type Locale = "fr" | "en" | "ar";
/** Comptes du clipper sur les plateformes (« @pseudo »), affichés aux agences. */
export type Handles = { tiktok?: string; instagram?: string; youtube?: string; facebook?: string };

export const users = pgTable("users", {
  id: id(),
  role: text("role").$type<Role>().notNull(),
  email: text("email").notNull(),
  passwordHash: text("password_hash").notNull(),
  name: text("name").notNull(),
  contact: text("contact"),
  country: text("country").notNull().default("Algérie"),
  status: text("status").$type<"Actif" | "Suspendu">().notNull().default("Actif"),
  level: text("level").notNull().default("Nouveau"),
  // Crédit prépayé d'une agence, en DA.
  credit: integer("credit").notNull().default(0),
  payoutMethod: text("payout_method"),
  payoutAccount: text("payout_account"),
  handles: jsonb("handles").$type<Handles>().notNull().default({}),
  bio: text("bio").notNull().default(""),
  /** Photo de profil et, pour une agence, photo de couverture : « /api/media/<id> » (table media). */
  avatar: text("avatar"),
  cover: text("cover"),
  verification: text("verification").$type<Verification>().notNull().default("none"),
  /** Message de l'agence avec sa demande, puis motif d'un refus. */
  verificationNote: text("verification_note"),
  locale: text("locale").$type<Locale>().notNull().default("fr"),
  /** Code de parrainage d'un clipper (8 signes en majuscules, lien « /espace?ref=<code>#/inscription ») ; null pour les autres rôles. */
  referralCode: text("referral_code"),
  /** Parrain : le clipper dont le code a servi à l'inscription de ce clipper (null si aucun, ou parrain supprimé). */
  referredBy: text("referred_by").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
  /** Suppression du compte demandée par son titulaire (POST /api/me/deletion) ; null : aucune demande en cours. */
  deletionRequestedAt: timestamp("deletion_requested_at", { withTimezone: true }),
  /**
   * Compte supprimé par l'équipe (services/deletion.ts) : ses données personnelles sont effacées ou remplacées, la
   * connexion est impossible ; ses opérations, factures et reçus restent pour la comptabilité.
   */
  anonymizedAt: timestamp("anonymized_at", { withTimezone: true }),
  /**
   * Droits d'un compte de l'équipe (lib/server/team.ts) : null, accès complet (tous les comptes de l'équipe créés avant
   * l'écran « Équipe ») ; sinon ses domaines de l'espace Admin. Sans effet pour un clipper ou une agence.
   */
  teamRights: text("team_rights").array().$type<TeamArea[]>(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("users_email_idx").on(t.email), uniqueIndex("users_referral_code_idx").on(t.referralCode), index("users_referred_by_idx").on(t.referredBy)]);

/** Comptes Google, Apple ou Discord reliés à un utilisateur (connexion sans mot de passe). */
export const oauthAccounts = pgTable("oauth_accounts", {
  provider: text("provider").$type<"google" | "apple" | "discord">().notNull(),
  /** Identifiant stable du compte chez le fournisseur (« sub » OpenID, id Discord). */
  subject: text("subject").notNull(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  email: text("email"),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.provider, t.subject] }), index("oauth_accounts_user_idx").on(t.userId)]);

export type SocialStatus = "pending" | "verified";

/**
 * Comptes sociaux des clippers (un par plateforme) : le clipper colle le code « LOOP-XXXX » dans la bio du compte, puis
 * la vérification le lit par l'API de la plateforme. Seuls les clips publiés depuis un compte vérifié sont acceptés.
 * Un même compte (plateforme + identifiant) n'est vérifié que par un seul clipper (index unique partiel).
 */
export const socialAccounts = pgTable("social_accounts", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** « TikTok », « Instagram », « YouTube » ou « Facebook » (PLATFORMS). */
  platform: text("platform").notNull(),
  /** Identifiant normalisé : sans « @ », en minuscules (normalizeHandle, lib/server/rules.ts). */
  handle: text("handle").notNull(),
  code: text("code").notNull(),
  status: text("status").$type<SocialStatus>().notNull().default("pending"),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  /** Dernière tentative de vérification (réussie ou non). */
  checkedAt: timestamp("checked_at", { withTimezone: true }),
  /**
   * Identifiant stable du compte chez la plateforme, pour reconnaître l'auteur d'une vidéo (contrôle de propriété des
   * clips) : chaîne YouTube (« UC… »), page Facebook. Lu à la vérification ; null pour TikTok et Instagram, et pour un
   * compte vérifié avant la migration 0013 (lu au premier clip, services/ownership.ts).
   */
  externalId: text("external_id"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("social_accounts_user_platform_idx").on(t.userId, t.platform),
  uniqueIndex("social_accounts_code_idx").on(t.code),
  uniqueIndex("social_accounts_verified_handle_idx").on(t.platform, t.handle).where(sql`${t.status} = 'verified'`),
]);

/** Images envoyées (photos de profil, couvertures, photos de campagne), servies par GET /api/media/<id>. */
export const media = pgTable("media", {
  id: id(),
  ownerId: text("owner_id").references(() => users.id, { onDelete: "cascade" }),
  mime: text("mime").notNull(),
  /** Contenu encodé en base64. */
  data: text("data").notNull(),
  createdAt: createdAt(),
}, (t) => [index("media_owner_idx").on(t.ownerId)]);

export const sessions = pgTable("sessions", {
  // Empreinte SHA-256 du jeton : le jeton lui-même ne vit que dans le cookie.
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  /**
   * Code de la double authentification vérifié (POST /api/auth/2fa). Obligatoire pour un compte de l'équipe : sans lui, sa
   * session attend le code et ne donne accès à rien (lib/server/auth.ts, currentUser).
   */
  secondFactor: boolean("second_factor").notNull().default(false),
  createdAt: createdAt(),
}, (t) => [index("sessions_user_idx").on(t.userId)]);

/**
 * Double authentification d'un compte de l'équipe (codes TOTP, lib/server/totp.ts) : clé partagée avec son application
 * d'authentification, enregistrée quand le premier code est juste ; pas de temps du dernier code accepté (un code ne
 * sert qu'une fois).
 */
export const twoFactor = pgTable("two_factor", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  secret: text("secret").notNull(),
  lastStep: integer("last_step").notNull(),
  createdAt: createdAt(),
});

/**
 * Appareils connus : navigateurs qui se sont déjà connectés à ce compte (cookie cb_device, lib/server/auth.ts). Empreinte
 * SHA-256 du jeton, jamais le jeton. Un appareil connu n'est pas bloqué par les essais d'un tiers sur le même compte
 * (limite loginEmail) ; il a sa propre limite (loginDevice).
 */
export const knownDevices = pgTable("known_devices", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
}, (t) => [index("known_devices_user_idx").on(t.userId)]);

/** ref : code de parrainage reçu avec l'inscription (vérifié à la création du compte, ignoré s'il n'est pas valable). */
/**
 * Inscription en attente de son code (table email_codes). consent : acceptation des conditions (version des textes lus)
 * et âge attesté au moment de la demande (lib/server/legal.ts), enregistrés à la création du compte (table consents).
 */
export type SignupPayload = {
  role: "clipper" | "agence"; name: string; contact: string | null; country: string; passwordHash: string; ref?: string | null;
  consent?: { version: string; minAge: number; at: string; locale: Locale };
};

// Codes à 6 chiffres envoyés par email : inscription et mot de passe oublié.
export const emailCodes = pgTable("email_codes", {
  email: text("email").notNull(),
  purpose: text("purpose").$type<"signup" | "reset">().notNull(),
  codeHash: text("code_hash").notNull(),
  payload: jsonb("payload").$type<SignupPayload | null>(),
  attempts: integer("attempts").notNull().default(0),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.email, t.purpose] })]);

/**
 * Limites de requêtes (lib/server/rate-limit.ts), partagées par toutes les instances du serveur : nombre de requêtes
 * de la fenêtre en cours pour chaque limite et chaque sujet. La clé est « <limite>:<empreinte SHA-256 du sujet> » :
 * aucune adresse IP ni adresse email en clair. Une fenêtre écoulée vaut une ligne absente (supprimée de temps en temps).
 */
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
}, (t) => [index("rate_limits_reset_idx").on(t.resetAt)]);

export type CampaignStatus = "En attente" | "Active" | "En pause" | "Terminée" | "Refusée";
/** Portée du plafond de gain d'une campagne (campaigns.capScope, voir payoutDelta dans rules.ts). */
export type CapScope = "clip" | "platform";

export const campaigns = pgTable("campaigns", {
  id: id(),
  ownerId: text("owner_id").references(() => users.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  brand: text("brand").notNull(),
  category: text("category").notNull(),
  // Tarif pour 1 000 vues, en DA.
  rate: integer("rate").notNull(),
  budget: integer("budget").notNull(),
  spent: integer("spent").notNull().default(0),
  minPayout: integer("min_payout").notNull(),
  maxPayout: integer("max_payout").notNull(),
  /**
   * Portée du plafond (maxPayout), choisie par l'agence à la création de la campagne : "clip" (par défaut) = une seule
   * fois pour le clip entier, toutes plateformes confondues (les liens d'un même envoi se le partagent) ; "platform" =
   * chaque lien (une plateforme) a son propre plafond. Campagnes d'avant la migration 0016 : "clip".
   */
  capScope: text("cap_scope").$type<CapScope>().notNull().default("clip"),
  // Commission LOOP (en %) fixée à l'approbation, et montant prélevé sur le crédit de l'agence.
  commissionRate: integer("commission_rate").notNull().default(0),
  reserved: integer("reserved").notNull().default(0),
  status: text("status").$type<CampaignStatus>().notNull(),
  top: boolean("top").notNull().default(false),
  emoji: text("emoji").notNull().default("🎬"),
  gradient: text("gradient").notNull(),
  platforms: jsonb("platforms").$type<string[]>().notNull(),
  rules: jsonb("rules").$type<string[]>().notNull(),
  /** Photo de la campagne (« /api/media/<id> »), sinon la couverture en dégradé de sa catégorie. */
  image: text("image"),
  /** Motif du dernier refus par l'équipe (effacé quand l'agence relance la campagne). */
  reviewNote: text("review_note"),
  /**
   * Mise en ligne de la campagne (première approbation, ou création par l'équipe) : seules les vidéos publiées après sont
   * acceptées (contrôle de propriété des clips). null tant qu'elle n'a jamais été en ligne ; pour une campagne en ligne
   * avant la migration 0013, sa date de création (plus tôt que l'approbation : aucune vidéo valable n'est refusée).
   */
  startedAt: timestamp("started_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("campaigns_owner_idx").on(t.ownerId), index("campaigns_status_idx").on(t.status)]);

export const campaignMembers = pgTable("campaign_members", {
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  favorite: boolean("favorite").notNull().default(false),
  joined: boolean("joined").notNull().default(false),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.campaignId, t.userId] })]);

export type PublicationStatus = "En attente" | "Validée" | "Refusée";
/**
 * Propriété de la vidéo d'un clip, contrôlée à l'envoi par l'API de la plateforme (ownershipDecision, lib/server/rules.ts) :
 * verified (l'API confirme le compte et la date), manual (l'API n'a pas pu le vérifier : l'équipe le vérifie et le confirme
 * avant toute validation ou tout paiement), confirmed (confirmée à la main par l'équipe), simulated (mode simulé, sans clés
 * d'API, en développement et dans les tests : rien n'a été vérifié).
 */
export type Ownership = "verified" | "manual" | "confirmed" | "simulated";

export const publications = pgTable("publications", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  platform: text("platform").notNull(),
  url: text("url").notNull(),
  /** Clips envoyés ensemble (même vidéo sur plusieurs plateformes) : même identifiant de lot. */
  batch: text("batch"),
  views: integer("views").notNull().default(0),
  status: text("status").$type<PublicationStatus>().notNull().default("En attente"),
  reason: text("reason"),
  // Total déjà crédité au clipper pour ce clip (seuil et plafond appliqués).
  paid: integer("paid").notNull().default(0),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  /** Likes au dernier relevé ; null : inconnus (plateforme qui ne les donne pas, vues saisies sans likes). */
  likes: integer("likes"),
  /** Dernier relevé des vues (tâche planifiée toutes les 6 heures, ou saisie de l'équipe). */
  checkedAt: timestamp("checked_at", { withTimezone: true }),
  /**
   * Vues au premier relevé du clip, jamais modifiées ensuite ; null tant qu'il n'a pas été relevé. Référence du classement
   * hebdomadaire pour la semaine de ce relevé (weekGains, lib/server/rules.ts) : les vues que la vidéo avait déjà à sa
   * soumission ne comptent pas au classement. Migration 0014 : le plus ancien relevé gardé des clips déjà relevés.
   */
  firstViews: integer("first_views"),
  /** Risque de fraude (0 à 100) et ses signaux (fraudRisk, lib/server/rules.ts), recalculés à chaque relevé. Vus par l'admin seul. */
  riskScore: integer("risk_score").notNull().default(0),
  riskFlags: jsonb("risk_flags").$type<string[]>().notNull().default([]),
  /**
   * Vidéo du clip, « Plateforme:identifiant » (videoKeyOf, lib/server/rules.ts) : la même vidéo n'est acceptée qu'une fois,
   * quelle que soit la forme du lien (index unique). null : clip enregistré avant la migration 0012 dont le lien ne
   * contient pas l'identifiant (un nouveau clip sans identifiant est refusé).
   */
  videoKey: text("video_key"),
  /**
   * Doublon d'une vidéo soumise avant la migration 0012 sous un autre lien : identifiant du premier clip de cette vidéo.
   * Un doublon n'est ni validé ni payé (signal de risque « Vidéo déjà soumise »). null pour tous les autres clips.
   */
  duplicateOf: text("duplicate_of"),
  /**
   * Propriété de la vidéo (Ownership) et sa trace : note expliquant le résultat (lue par l'équipe) et date du contrôle ou
   * de la confirmation. Sans « verified » ni « confirmed », le clip n'est ni validé sans confirmation de l'équipe ni payé.
   * Par défaut « manual » : un clip enregistré avant la migration 0013, ou par un chemin qui omet le contrôle, n'est jamais
   * présumé vérifié.
   */
  ownership: text("ownership").$type<Ownership>().notNull().default("manual"),
  ownershipNote: text("ownership_note"),
  ownershipCheckedAt: timestamp("ownership_checked_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  index("publications_user_idx").on(t.userId), index("publications_campaign_idx").on(t.campaignId), uniqueIndex("publications_url_idx").on(t.url),
  uniqueIndex("publications_video_key_idx").on(t.videoKey).where(sql`${t.duplicateOf} is null`),
]);

/**
 * Historique jour par jour des vues d'un clip : une ligne par clip et par jour (UTC), remplacée par le dernier relevé
 * du jour. Sert au score de risque (pic de vues) et aux vues gagnées sur une période (classement hebdomadaire).
 */
export const viewSnapshots = pgTable("view_snapshots", {
  publicationId: text("publication_id").notNull().references(() => publications.id, { onDelete: "cascade" }),
  /** Jour UTC « AAAA-MM-JJ » (même découpage que les séries de GET /api/state). */
  day: text("day").notNull(),
  views: integer("views").notNull(),
  likes: integer("likes"),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.publicationId, t.day] }), index("view_snapshots_day_idx").on(t.day),
  // Dernier relevé d'un clip avant une date (classement hebdomadaire, services/leaderboard.ts) : une lecture d'index par clip.
  index("view_snapshots_publication_recorded_idx").on(t.publicationId, t.recordedAt),
]);

export type AppealStatus = "En attente" | "Acceptée" | "Refusée";

/**
 * Recours d'un clipper contre le refus d'un clip : un seul par clip (index unique), même après un refus du recours.
 * Le clipper explique son désaccord (message) et joint une preuve (capture d'écran, « /api/media/<id> » comme les
 * autres images). L'équipe l'accepte (le clip est alors validé et payé comme à une validation normale) ou le refuse,
 * avec un motif dans les deux cas (decision_note), transmis au clipper.
 */
export const appeals = pgTable("appeals", {
  id: id(),
  publicationId: text("publication_id").notNull().references(() => publications.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  message: text("message").notNull(),
  proof: text("proof").notNull(),
  status: text("status").$type<AppealStatus>().notNull().default("En attente"),
  /** Motif de la décision de l'équipe (acceptation ou refus). */
  decisionNote: text("decision_note"),
  decidedBy: text("decided_by").references(() => users.id, { onDelete: "set null" }),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("appeals_publication_idx").on(t.publicationId), index("appeals_user_idx").on(t.userId), index("appeals_status_idx").on(t.status)]);

/**
 * Historique de l'examen du profil d'un clipper (« Vérification des clippers ») : chaque décision de l'équipe (kind
 * « decision », author_id : le membre de l'équipe) et chaque réponse du clipper à une demande d'informations (kind
 * « reponse », author_id : le clipper), avec le statut qui en résulte (users.verification). message : motif d'un refus,
 * informations demandées, note facultative d'une autre décision, ou texte de la réponse. files : justificatifs joints à
 * une réponse (« /api/media/<id> », images JPEG, PNG ou WebP, 3 au plus), réservés au clipper et à l'équipe.
 * Effacé avec ses justificatifs quand le compte est supprimé ; le journal d'audit garde les décisions.
 */
export type ClipperReviewKind = "decision" | "reponse";
export const clipperReviews = pgTable("clipper_reviews", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  authorId: text("author_id").references(() => users.id, { onDelete: "set null" }),
  kind: text("kind").$type<ClipperReviewKind>().notNull(),
  status: text("status").$type<Verification>().notNull(),
  message: text("message"),
  files: text("files").array().$type<string[]>().notNull().default(sql`'{}'::text[]`),
  createdAt: createdAt(),
}, (t) => [index("clipper_reviews_user_idx").on(t.userId, t.createdAt)]);

/**
 * Messagerie par campagne entre un clipper et l'organisateur : la conversation est la paire campagne × clipper
 * (clipper_id), qu'elle soit écrite par le clipper ou par l'autre côté (sender_id : l'agence propriétaire, ou un admin
 * pour une campagne de LOOP). Le clipper ouvre la conversation ; l'agence ou l'équipe ne peut que répondre.
 * read_at : lu par le destinataire (l'autre côté) ; null : non lu.
 */
export const messages = pgTable("messages", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  clipperId: text("clipper_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  senderId: text("sender_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  body: text("body").notNull(),
  readAt: timestamp("read_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index("messages_thread_idx").on(t.campaignId, t.clipperId), index("messages_clipper_idx").on(t.clipperId), index("messages_sender_idx").on(t.senderId, t.createdAt)]);

/** Dernière exécution de chaque tâche planifiée (« views » : relevé des vues ; « weekly » : dernière semaine du classement clôturée), avec son bilan. */
export const jobRuns = pgTable("job_runs", {
  name: text("name").primaryKey(),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }).notNull(),
  summary: jsonb("summary").$type<Record<string, unknown>>().notNull().default({}),
});

/**
 * Verrou d'une tâche planifiée (« views » : relevé des vues) : une seule exécution à la fois, sur toutes les instances du
 * serveur (lib/server/services/tracking.ts). Il expire de lui-même (lockedUntil) : une exécution interrompue (durée
 * maximale de la fonction dépassée, serveur arrêté) ne bloque pas les suivantes.
 */
export const jobLeases = pgTable("job_leases", {
  name: text("name").primaryKey(),
  owner: text("owner").notNull(),
  lockedUntil: timestamp("locked_until", { withTimezone: true }).notNull(),
});

/**
 * Erreurs du serveur (lib/server/monitoring.ts) : une ligne par sorte d'erreur (empreinte de sa source et de son message
 * sans les nombres ni les identifiants), avec le dernier message et sa pile, le nombre d'occurrences, la première et la
 * dernière fois, et la dernière alerte envoyée par email (au plus une par heure).
 */
export const serverErrors = pgTable("server_errors", {
  fingerprint: text("fingerprint").primaryKey(),
  source: text("source").notNull(),
  message: text("message").notNull(),
  stack: text("stack"),
  count: integer("count").notNull().default(1),
  firstSeen: timestamp("first_seen", { withTimezone: true }).notNull().defaultNow(),
  lastSeen: timestamp("last_seen", { withTimezone: true }).notNull().defaultNow(),
  alertedAt: timestamp("alerted_at", { withTimezone: true }),
}, (t) => [index("server_errors_last_seen_idx").on(t.lastSeen)]);

export type TransactionType = "gain" | "retrait" | "recharge";
export type TransactionStatus = "Validé" | "En cours" | "Refusé";
/** Passerelle d'un paiement en ligne (recharge payée par carte Edahabia ou CIB) ; null : confirmé à la main par l'équipe. */
export type PaymentProvider = "chargily";

export const transactions = pgTable("transactions", {
  id: id(),
  ref: text("ref").notNull(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: text("type").$type<TransactionType>().notNull(),
  label: text("label").notNull(),
  // Montant signé en DA : positif pour un gain ou une recharge, négatif pour un retrait.
  amount: integer("amount").notNull(),
  fee: integer("fee").notNull().default(0),
  status: text("status").$type<TransactionStatus>().notNull(),
  method: text("method"),
  // Retrait : compte du moyen de retrait au moment de la demande (avec method), celui sur lequel l'équipe vire : un
  // changement de compte dans le profil ensuite ne le modifie pas (migration 0015). Null pour les autres opérations.
  payoutAccount: text("payout_account"),
  // Date à partir de laquelle un gain devient retirable (période de rétention anti-fraude).
  availableAt: timestamp("available_at", { withTimezone: true }),
  publicationId: text("publication_id").references(() => publications.id, { onDelete: "set null" }),
  // Recharge payée en ligne : passerelle (« chargily ») et identifiant du paiement chez elle (checkout Chargily Pay).
  provider: text("provider").$type<PaymentProvider>(),
  providerRef: text("provider_ref"),
  createdAt: createdAt(),
}, (t) => [index("transactions_user_idx").on(t.userId), uniqueIndex("transactions_ref_idx").on(t.ref), uniqueIndex("transactions_provider_ref_idx").on(t.providerRef)]);

/**
 * Webhooks des prestataires de paiement (Chargily Pay) reçus avec une signature valide et traités, gardés pour la
 * traçabilité (services/payments.ts) : un par événement (provider, event_id), si bien qu'un événement reçu deux fois
 * (Chargily réessaie, ou quelqu'un le rejoue) n'est traité qu'une fois. Montant, devise et mode sont ceux relus chez
 * Chargily quand il a été interrogé, sinon ceux de l'événement. outcome : « validé » ou « refusé » (recharge réglée par
 * cet événement), « déjà traité » (recharge déjà réglée), « ignoré » (type d'événement sans effet).
 */
export const paymentEvents = pgTable("payment_events", {
  id: id(),
  provider: text("provider").$type<PaymentProvider>().notNull(),
  eventId: text("event_id").notNull(),
  type: text("type").notNull(),
  checkoutId: text("checkout_id"),
  transactionId: text("transaction_id").references(() => transactions.id, { onDelete: "set null" }),
  amount: integer("amount"),
  currency: text("currency"),
  livemode: boolean("livemode"),
  outcome: text("outcome").$type<PaymentEventOutcome>().notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("payment_events_event_idx").on(t.provider, t.eventId), index("payment_events_transaction_idx").on(t.transactionId)]);
export type PaymentEventOutcome = "validé" | "refusé" | "déjà traité" | "ignoré";

/**
 * Primes du classement hebdomadaire des clippers (vues validées, semaine du lundi au dimanche, heure d'Alger) : une ligne
 * par rang classé (top 10) de chaque semaine clôturée (closeWeek, services/leaderboard.ts). week : « 2026-W43 » ;
 * views : vues validées de la semaine ; amount : prime du rang au moment de la clôture (réglage weeklyPrizes, 0 possible) ;
 * transaction_id : le gain versé au clipper (null pour une prime de 0 DA). La clé (week, rank) empêche de payer deux fois.
 */
export const weeklyAwards = pgTable("weekly_awards", {
  week: text("week").notNull(),
  rank: integer("rank").notNull(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  views: integer("views").notNull(),
  amount: integer("amount").notNull(),
  transactionId: text("transaction_id").references(() => transactions.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.week, t.rank] }), index("weekly_awards_user_idx").on(t.userId)]);

/**
 * Primes de parrainage : une ligne par filleul (clé referee_id), écrite quand son PREMIER retrait est validé par l'équipe
 * (reviewTransaction, dans la même transaction SQL : services/referrals.ts). amount : la prime du réglage referralBonus à
 * ce moment ; transaction_id : le gain versé au parrain (null pour une prime de 0 DA). La clé empêche de payer deux fois.
 * Aucune ligne quand la prime est refusée (parrain suspendu, même compte de retrait) : le refus est noté au journal.
 */
export const referralRewards = pgTable("referral_rewards", {
  refereeId: text("referee_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  referrerId: text("referrer_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  amount: integer("amount").notNull(),
  transactionId: text("transaction_id").references(() => transactions.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [index("referral_rewards_referrer_idx").on(t.referrerId)]);

/**
 * Sorte d'un mouvement du registre (lib/server/ledger.ts, LEDGER_KINDS) : recharge validée d'une agence, financement d'une
 * campagne à son approbation, complément de budget, remboursement de fin de campagne, gain d'un clip (budget d'une agence),
 * commission de LOOP sur ce gain, gain d'un clip d'une campagne de l'équipe, prime du classement, prime de parrainage,
 * retrait versé (net de ses frais), frais d'un retrait, frais d'un prestataire de paiement, correction (auditée), et
 * écart repris à l'ouverture du registre.
 */
export type LedgerKind =
  | "recharge" | "financement" | "complement" | "remboursement" | "gain" | "commission" | "gain_interne" | "prime" | "parrainage"
  | "retrait" | "frais_retrait" | "frais_prestataire" | "correction" | "ouverture";

/**
 * Registre des mouvements d'argent (lib/server/ledger.ts) : chaque ligne fait passer un montant (positif, en DA) d'un compte
 * à un autre. Comptes : « externe » (banque et moyens de paiement, d'où viennent les recharges et où partent les retraits),
 * « clipboost » (l'argent de LOOP : ses revenus y entrent, ses coûts en sortent), « agence:<id> » (crédit prépayé),
 * « campagne:<id> » (budget réservé d'une campagne d'agence, commission comprise), « clipper:<id> » (gains d'un clipper).
 * Écrit dans la même transaction SQL que chaque changement de solde (crédit d'une agence, réserve d'une campagne, gains et
 * retraits) : le solde d'un compte est la somme de ses lignes, comparée chaque jour aux soldes enregistrés (anomalies du
 * tableau de bord financier). Jamais modifié ni effacé, sans clé étrangère (il survit à la suppression d'un compte ou d'une
 * campagne) : une erreur se corrige par une nouvelle écriture, une correction signée par l'équipe avec son motif.
 * Une ligne par transaction et par sorte au plus (index unique) : une recharge, un gain ou un retrait n'est jamais compté
 * deux fois. occurred_at : date du fait (filtres par période) ; created_at : date d'enregistrement.
 */
export const ledgerEntries = pgTable("ledger_entries", {
  id: id(),
  kind: text("kind").$type<LedgerKind>().notNull(),
  fromAccount: text("from_account").notNull(),
  toAccount: text("to_account").notNull(),
  amount: integer("amount").notNull(),
  /** Agence ou clipper concerné (filtres, export), campagne, transaction d'origine (recharge, gain, retrait). */
  userId: text("user_id"),
  campaignId: text("campaign_id"),
  transactionId: text("transaction_id"),
  /** Membre de l'équipe ou agence qui a déclenché le mouvement ; null : automatique (paiement en ligne, relevé, clôture). */
  actorId: text("actor_id"),
  /** Motif d'une correction, précision d'une écriture de l'équipe ou d'un écart repris à l'ouverture. */
  note: text("note"),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
}, (t) => [
  index("ledger_entries_occurred_idx").on(t.occurredAt),
  index("ledger_entries_from_idx").on(t.fromAccount),
  index("ledger_entries_to_idx").on(t.toAccount),
  uniqueIndex("ledger_entries_transaction_kind_idx").on(t.transactionId, t.kind).where(sql`${t.transactionId} is not null`),
  check("ledger_entries_amount_positive", sql`${t.amount} > 0`),
]);

/** Texte d'une leçon dans chaque langue : le français est obligatoire, l'anglais et l'arabe facultatifs (affichage en français à défaut). */
export type LessonText = { fr: string; en?: string; ar?: string };

/**
 * Académie : tutoriels courts pour les clippers (montage, accroche, formats…), écrits et rangés par l'équipe.
 * category : « Montage », « Accroche », « Formats » ou un texte libre ; minutes : durée de lecture ou de la vidéo ;
 * video_url : lien https facultatif (YouTube…) ; body : texte simple (ligne vide = paragraphe, « - » = puce,
 * « 1. » = étape), mis en HTML échappé à l'affichage (lib/server/academy.ts). position : ordre d'affichage (croissant) ;
 * une leçon non publiée (brouillon) n'est vue que par l'équipe. Leçons de départ insérées par la migration 0011.
 */
export const lessons = pgTable("lessons", {
  id: id(),
  category: text("category").notNull(),
  emoji: text("emoji").notNull(),
  minutes: integer("minutes").notNull(),
  videoUrl: text("video_url"),
  title: jsonb("title").$type<LessonText>().notNull(),
  summary: jsonb("summary").$type<LessonText>().notNull(),
  body: jsonb("body").$type<LessonText>().notNull(),
  position: integer("position").notNull(),
  published: boolean("published").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("lessons_position_idx").on(t.position)]);

export type DocumentKind = "facture" | "recu";
/** Client d'une facture ou d'un reçu au moment de son émission ; contact : celui d'une agence (null pour un clipper). */
export type DocumentCustomer = { name: string; email: string; contact: string | null };

/**
 * Factures (recharges validées des agences) et reçus (retraits validés des clippers) : un document par transaction,
 * créé dans la même transaction SQL que la validation (services/documents.ts). Numéro « FAC-2026-00001 » ou
 * « REC-2026-00001 » : une suite par type et par année (année de l'émission, UTC). Le PDF est recomposé à chaque
 * téléchargement à partir de la transaction et du client enregistré ; amount : montant de la recharge, ou montant demandé
 * du retrait (frais compris).
 */
export const documents = pgTable("documents", {
  id: id(),
  number: text("number").notNull(),
  kind: text("kind").$type<DocumentKind>().notNull(),
  transactionId: text("transaction_id").notNull().references(() => transactions.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  amount: integer("amount").notNull(),
  /**
   * Client figé à l'émission (migration 0027) : le document reste celui qui a été émis, même si le compte change ensuite
   * de nom ou d'email, ou s'il est supprimé (anonymisé). Les documents émis avant la migration ont repris le compte tel
   * qu'il était à la migration.
   */
  customer: jsonb("customer").$type<DocumentCustomer>().notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("documents_number_idx").on(t.number), uniqueIndex("documents_transaction_idx").on(t.transactionId), index("documents_user_idx").on(t.userId)]);

export const notifications = pgTable("notifications", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  icon: text("icon").notNull(),
  text: text("text").notNull(),
  /** Route de l'app vers l'élément concerné (« #/clipper/publications/<id> »), null pour les anciennes notifications. */
  link: text("link"),
  read: boolean("read").notNull().default(false),
  createdAt: createdAt(),
}, (t) => [index("notifications_user_idx").on(t.userId)]);

export const activity = pgTable("activity", {
  id: id(),
  icon: text("icon").notNull(),
  text: text("text").notNull(),
  createdAt: createdAt(),
});

/**
 * Opération inscrite au journal d'audit (lib/server/audit.ts, AUDIT_GROUPS) : décisions de l'équipe sur les clips, les
 * recours, les campagnes, les retraits et les recharges, les comptes et les badges ; écritures au registre ; réglages ;
 * exports de données ; double authentification remise à zéro ; membres de l'équipe (invitation, droits, suspension) ; et
 * changements du budget d'une campagne par son agence.
 */
export type AuditAction =
  | "clip.valide" | "clip.refuse" | "clip.vues" | "clip.propriete"
  | "recours.accepte" | "recours.refuse"
  | "campagne.publiee" | "campagne.approuvee" | "campagne.refusee" | "campagne.pause" | "campagne.reprise" | "campagne.terminee" | "campagne.budget"
  | "retrait.verse" | "retrait.refuse" | "recharge.confirmee" | "recharge.refusee" | "registre.correction" | "registre.frais"
  | "compte.suspendu" | "compte.reactive" | "compte.anonymise" | "badge.accorde" | "badge.refuse" | "badge.retire" | "2fa.reinitialisee"
  | "clipper.examen" | "clipper.verifie" | "clipper.refuse" | "clipper.infos"
  | "equipe.invitation" | "equipe.droits" | "equipe.suspendu" | "equipe.reactive"
  | "reglages.modifies" | "export.transactions" | "export.registre";
/** Élément visé par une opération du journal d'audit : son type, et target_id son identifiant (ou le nom de l'export). */
export type AuditTarget = "clip" | "recours" | "campagne" | "transaction" | "compte" | "reglages" | "registre" | "export";

/**
 * Journal d'audit (mission globale, phase 3 D) : une ligne par opération sensible (AuditAction), écrite dans la même
 * transaction SQL que l'opération (une opération refusée ou annulée n'en laisse aucune, une opération enregistrée en a
 * toujours une). actor_id : son auteur, membre de l'équipe ou agence (budget) ; null : une personne qui a accès au serveur
 * (script). reason : le motif donné (refus, suspension, écriture au registre…), null sans motif ; details : les valeurs
 * utiles (montants, avant et après, filtres d'un export). Sans clé étrangère : le journal survit à la suppression d'un
 * compte, d'un clip ou d'une campagne. Jamais modifié ni effacé : un déclencheur de la base refuse toute modification et
 * tout effacement d'une ligne (migration 0025).
 */
export const auditLog = pgTable("audit_log", {
  id: id(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  actorId: text("actor_id"),
  action: text("action").$type<AuditAction>().notNull(),
  targetType: text("target_type").$type<AuditTarget>().notNull(),
  targetId: text("target_id").notNull(),
  reason: text("reason"),
  details: jsonb("details").$type<Record<string, unknown>>(),
}, (t) => [index("audit_log_at_idx").on(t.at), index("audit_log_actor_idx").on(t.actorId, t.at), index("audit_log_target_idx").on(t.targetType, t.targetId)]);

/** Où une acceptation des conditions a été donnée (table consents, lib/server/legal.ts). */
export type ConsentMethod = "inscription" | "ecran";

/**
 * Acceptations des conditions d'utilisation et de la politique de confidentialité (mission globale, phase 3 F) : une ligne
 * par acceptation, jamais modifiée. version : celle des textes acceptés (CONSENT_VERSION) ; min_age : l'âge que la
 * personne a attesté avoir au moins (réglage minAge du moment) ; method : formulaire d'inscription, ou écran des
 * conditions (compte créé avec Google, Apple ou Discord, compte plus ancien, textes changés, âge minimum relevé) ;
 * locale : langue de l'interface, celle des textes lus. La dernière ligne d'un compte dit s'il doit accepter de nouveau.
 */
export const consents = pgTable("consents", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  version: text("version").notNull(),
  minAge: integer("min_age").notNull(),
  method: text("method").$type<ConsentMethod>().notNull(),
  locale: text("locale").$type<Locale>().notNull(),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("consents_user_idx").on(t.userId, t.acceptedAt)]);

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
});
