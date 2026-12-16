// Base de données de la version autonome (fichier HTML unique) : les mêmes tables que PostgreSQL,
// dans un objet JSON enregistré dans le localStorage du navigateur. Sans table media : une image
// (photo de profil, couverture, photo de campagne) est gardée en data URL dans sa propre colonne.
import type * as schema from "../../lib/server/db/schema";
import { documentCustomer, documentKindOf, numberDocuments } from "../../lib/server/documents";
import { STARTER_LESSONS } from "../../lib/server/academy-lessons";
import { ledgerOpening, type LedgerMove } from "../../lib/server/ledger";
import { OWNERSHIP_LEGACY_NOTE, referralCode, RISK_DUPLICATE, socialCode, videoKeyOf } from "../../lib/server/rules";
import { DEFAULT_SETTINGS, type Settings } from "../../lib/server/settings";
import { seed } from "./seed";

// Les dates sont stockées en millisecondes (JSON) au lieu d'objets Date.
type Row<T, K extends keyof T> = Omit<T, K> & { [P in K]: null extends T[P] ? number | null : number };
export type UserRow = Row<typeof schema.users.$inferSelect, "createdAt" | "deletionRequestedAt" | "anonymizedAt">;
export type CodeRow = Row<typeof schema.emailCodes.$inferSelect, "createdAt" | "expiresAt">;
export type CampaignRow = Row<typeof schema.campaigns.$inferSelect, "createdAt" | "updatedAt" | "startedAt">;
export type MemberRow = Row<typeof schema.campaignMembers.$inferSelect, "createdAt">;
export type PubRow = Row<typeof schema.publications.$inferSelect, "createdAt" | "approvedAt" | "checkedAt" | "ownershipCheckedAt">;
export type TxRow = Row<typeof schema.transactions.$inferSelect, "createdAt" | "availableAt">;
export type NotifRow = Row<typeof schema.notifications.$inferSelect, "createdAt">;
export type ActivityRow = Row<typeof schema.activity.$inferSelect, "createdAt">;
/** Compte Google, Apple ou Discord relié (connexion simulée : sujet « demo:<email> »). */
export type OAuthRow = Row<typeof schema.oauthAccounts.$inferSelect, "createdAt">;
/** Compte social d'un clipper, vérifié par un code « CB-XXXX » dans sa bio (vérification simulée hors ligne). */
export type SocialRow = Row<typeof schema.socialAccounts.$inferSelect, "createdAt" | "verifiedAt" | "checkedAt">;
/** Relevé du jour d'un clip (historique jour par jour des vues). */
export type SnapshotRow = Row<typeof schema.viewSnapshots.$inferSelect, "recordedAt">;
/** Dernière exécution d'une tâche planifiée (« views » : relevé des vues, lancé à la demande toutes les 6 heures). */
export type JobRunRow = Row<typeof schema.jobRuns.$inferSelect, "lastRunAt">;
/** Recours d'un clipper contre le refus d'un clip ; la preuve (capture d'écran) est gardée en data URL. */
export type AppealRow = Row<typeof schema.appeals.$inferSelect, "createdAt" | "decidedAt">;
/** Facture (recharge validée) ou reçu (retrait validé) : son numéro ; le PDF est composé au téléchargement (documents.ts). */
export type DocumentRow = Row<typeof schema.documents.$inferSelect, "createdAt">;
/** Message d'une conversation de campagne (campagne × clipper). */
export type MessageRow = Row<typeof schema.messages.$inferSelect, "createdAt" | "readAt">;
/** Prime d'un rang classé d'une semaine clôturée du classement hebdomadaire. */
export type WeeklyAwardRow = Row<typeof schema.weeklyAwards.$inferSelect, "createdAt">;
/** Prime de parrainage versée (ou de 0 DA) au premier retrait validé d'un filleul : une ligne par filleul. */
export type ReferralRewardRow = Row<typeof schema.referralRewards.$inferSelect, "createdAt">;
/** Leçon de l'Académie (tutoriel court des clippers, géré par l'équipe). */
export type LessonRow = Row<typeof schema.lessons.$inferSelect, "createdAt" | "updatedAt">;
/** Mouvement d'argent du registre (lib/server/ledger.ts) : jamais modifié ni effacé. */
export type LedgerRow = Row<typeof schema.ledgerEntries.$inferSelect, "occurredAt" | "createdAt">;
/** Étape de l'examen du profil d'un clipper (décision de l'équipe, réponse du clipper) ; justificatifs en data URL. */
export type ClipperReviewRow = Row<typeof schema.clipperReviews.$inferSelect, "createdAt">;

export type Store = {
  version: number;
  users: UserRow[];
  emailCodes: CodeRow[];
  campaigns: CampaignRow[];
  members: MemberRow[];
  publications: PubRow[];
  transactions: TxRow[];
  notifications: NotifRow[];
  activity: ActivityRow[];
  oauth: OAuthRow[];
  social: SocialRow[];
  snapshots: SnapshotRow[];
  jobRuns: JobRunRow[];
  appeals: AppealRow[];
  documents: DocumentRow[];
  messages: MessageRow[];
  weeklyAwards: WeeklyAwardRow[];
  referralRewards: ReferralRewardRow[];
  lessons: LessonRow[];
  ledger: LedgerRow[];
  clipperReviews: ClipperReviewRow[];
  settings: Partial<Settings>;
  /** Session du navigateur (l'équivalent du cookie cb_session). */
  session: { userId: string; expiresAt: number } | null;
};

// Les colonnes ajoutées depuis la première version sont complétées au chargement (voir upgrade()) : la clé
// ne change pas, pour que les données déjà enregistrées dans le navigateur soient conservées.
const VERSION = 1;
export const STORAGE_KEY = `clipboost-offline-v${VERSION}`;

export const emptyStore = (): Store => ({
  version: VERSION, users: [], emailCodes: [], campaigns: [], members: [], publications: [], transactions: [],
  notifications: [], activity: [], oauth: [], social: [], snapshots: [], jobRuns: [], appeals: [], documents: [], messages: [], weeklyAwards: [], referralRewards: [], lessons: [], ledger: [], clipperReviews: [], settings: {}, session: null,
});

// ---------- Persistance ----------

// Pas d'écriture de test ici : un stockage presque plein la ferait échouer et ferait passer la page sur
// une base vide en mémoire (les données d'exemple), alors que la vraie base est toujours lisible.
function storage(): Storage | null {
  try {
    const s = globalThis.localStorage;
    s.getItem(STORAGE_KEY);
    return s;
  } catch {
    return null;
  }
}

// Sans localStorage utilisable (navigation privée stricte), les données vivent le temps de la page.
let memory: string | null = null;

/**
 * Base enregistrée par une version précédente du fichier : les colonnes ajoutées depuis reçoivent leur
 * valeur par défaut (comme une migration SQL). Sans effet sur une base à jour ; refait à chaque chargement,
 * il couvre aussi les lignes écrites entre-temps par un ancien fichier ouvert dans un autre onglet.
 */
function upgrade(s: Store): Store {
  s.oauth ??= [];
  s.social ??= [];
  s.snapshots ??= [];
  s.jobRuns ??= [];
  s.appeals ??= [];
  s.messages ??= [];
  s.weeklyAwards ??= [];
  s.referralRewards ??= [];
  // Base d'avant l'Académie : les leçons de départ (comme la migration 0011).
  s.lessons ??= starterLessons();
  // Base d'avant les factures et reçus : un document pour chaque recharge ou retrait déjà validé (comme la migration 0007).
  if (!s.documents) {
    const done = s.transactions.filter((t) => t.status === "Validé" && documentKindOf(t.type));
    const numbers = numberDocuments(done.map((t) => ({ kind: documentKindOf(t.type)!, at: t.createdAt })));
    s.documents = done.map((t, i) => ({ id: newId(), number: numbers[i], kind: documentKindOf(t.type)!, transactionId: t.id, userId: t.userId, amount: Math.abs(t.amount), createdAt: t.createdAt } as DocumentRow));
  }
  for (const u of s.users) {
    u.avatar ??= null;
    u.cover ??= null;
    u.verification ??= "none";
    u.verificationNote ??= null;
    u.locale ??= "fr";
    u.referredBy ??= null;
    // Clippers inscrits avant le parrainage : un code tiré au hasard (le serveur le tire de l'identifiant, migration 0010).
    u.referralCode ??= u.role === "clipper" ? newReferralCode(s) : null;
    // Base d'avant la suppression des comptes (comme la migration 0027) : aucune demande, aucun compte supprimé.
    u.deletionRequestedAt ??= null;
    u.anonymizedAt ??= null;
    // Base d'avant l'écran « Équipe » (comme la migration 0029) : l'équipe garde l'accès complet.
    u.teamRights ??= null;
  }
  // Base d'avant la vérification des clippers (comme la migration 0030) : les clippers passent « en attente d'examen ».
  if (!s.clipperReviews) {
    s.clipperReviews = [];
    for (const u of s.users) if (u.role === "clipper" && u.verification === "none" && u.anonymizedAt === null) u.verification = "pending";
  }
  // Base d'avant le client figé sur les factures et les reçus (comme la migration 0027) : le compte tel qu'il est.
  for (const d of s.documents) {
    if (d.customer) continue;
    const owner = s.users.find((u) => u.id === d.userId);
    d.customer = owner ? documentCustomer(owner) : { name: "", email: "", contact: null };
  }
  for (const c of s.campaigns) {
    c.image ??= null;
    c.reviewNote ??= null;
    c.updatedAt ??= c.createdAt;
    // Base d'avant la mise en ligne datée (comme la migration 0013) : la création pour une campagne qui a été en ligne.
    if (c.startedAt === undefined) c.startedAt = ["Active", "En pause", "Terminée"].includes(c.status) ? c.createdAt : null;
    // Base d'avant le choix du plafond (comme la migration 0016) : plafond par clip, toutes plateformes confondues.
    c.capScope ??= "clip";
  }
  for (const t of s.transactions) {
    t.provider ??= null;
    t.providerRef ??= null;
    // Base d'avant le compte enregistré avec la demande de retrait (comme la migration 0015) : compte actuel du profil.
    if (t.payoutAccount === undefined) t.payoutAccount = t.type === "retrait" ? s.users.find((u) => u.id === t.userId)?.payoutAccount ?? null : null;
  }
  // Plus ancien relevé gardé de chaque clip, pour la base d'avant les vues au premier relevé (comme la migration 0014).
  const oldest = new Map<string, SnapshotRow>();
  for (const x of s.snapshots) if ((oldest.get(x.publicationId)?.recordedAt ?? Infinity) > x.recordedAt) oldest.set(x.publicationId, x);
  for (const p of s.publications) {
    p.batch ??= null;
    p.likes ??= null;
    p.checkedAt ??= null;
    if (p.firstViews === undefined) p.firstViews = oldest.get(p.id)?.views ?? null;
    p.riskScore ??= 0;
    p.riskFlags ??= [];
    // Base d'avant le contrôle de propriété (comme la migration 0013) : vérification manuelle par l'équipe, validés compris.
    if (p.ownership === undefined) Object.assign(p, { ownership: "manual", ownershipNote: OWNERSHIP_LEGACY_NOTE, ownershipCheckedAt: null } satisfies Partial<PubRow>);
  }
  for (const a of s.social) a.externalId ??= null;
  // Base d'avant la clé de vidéo (comme la migration 0012) : clé tirée du lien ; la même vidéo soumise sous plusieurs liens
  // garde son premier clip, les suivants deviennent des doublons (ni validés ni payés, signal « Vidéo déjà soumise »).
  if (s.publications.some((p) => p.videoKey === undefined)) {
    for (const p of s.publications) {
      p.videoKey ??= videoKeyOf(p.platform, p.url);
      p.duplicateOf ??= null;
    }
    const first = new Map<string, string>();
    for (const p of [...s.publications].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))) {
      if (!p.videoKey || p.duplicateOf) continue;
      const original = first.get(p.videoKey);
      if (!original) {
        first.set(p.videoKey, p.id);
        continue;
      }
      p.duplicateOf = original;
      p.riskScore = 100;
      if (!p.riskFlags.includes(RISK_DUPLICATE)) p.riskFlags = [RISK_DUPLICATE, ...p.riskFlags];
    }
  }
  // Base d'avant le registre des mouvements d'argent (comme openLedgerOnce après la migration 0020) : les opérations
  // déjà enregistrées y sont reprises, une seule fois (la colonne existe ensuite, même vide).
  if (!s.ledger) {
    s.ledger = [];
    openLedger(s);
  }
  return s;
}

/**
 * Copie de travail de la base pour une requête : relue à chaque fois, pour que plusieurs onglets
 * restent cohérents. Une requête en erreur n'enregistre rien (comme une transaction annulée).
 */
export async function load(): Promise<Store> {
  const raw = storage()?.getItem(STORAGE_KEY) ?? memory;
  if (raw) {
    try {
      const s = JSON.parse(raw) as Store;
      if (s.version === VERSION) return upgrade(s);
    } catch {
      // données illisibles : on repart des données d'exemple
    }
  }
  const s = await seed();
  // Copie illisible ou d'un format inconnu : effacée d'abord, pour que sa place serve aux données d'exemple.
  if (raw) {
    memory = null;
    storage()?.removeItem(STORAGE_KEY);
  }
  save(s);
  return s;
}

/** Erreur d'une requête que le navigateur ne peut pas enregistrer (images surtout : elles sont gardées dans la base). */
export const STORAGE_FULL = "Espace de stockage du navigateur plein : choisissez une image plus légère.";

/**
 * Enregistre la base. Si le navigateur refuse (quota du localStorage atteint), la requête échoue avec
 * STORAGE_FULL et la base enregistrée reste celle d'avant la requête, comme une transaction annulée.
 */
export function save(s: Store) {
  const raw = JSON.stringify(s);
  const ls = storage();
  if (ls) {
    try {
      ls.setItem(STORAGE_KEY, raw);
      memory = null;
      return;
    } catch {
      // Une base est déjà enregistrée : le stockage est plein. On ne garde pas ces changements en mémoire,
      // le prochain chargement relirait la base enregistrée et ils disparaîtraient sans prévenir.
      if (ls.getItem(STORAGE_KEY) !== null) throw new ApiError(413, STORAGE_FULL);
      // Rien n'a jamais pu être enregistré (stockage indisponible) : les données vivent le temps de la page.
    }
  }
  memory = raw;
}

export function clear() {
  memory = null;
  storage()?.removeItem(STORAGE_KEY);
}

// ---------- Identifiants (même format que lib/server/ids.ts) ----------

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

export function newId(size = 16) {
  let out = "";
  for (const b of crypto.getRandomValues(new Uint8Array(size))) out += ALPHABET[b % ALPHABET.length];
  return out;
}

/** Référence d'une transaction : 8 caractères, comme le serveur (lib/server/ids.ts). */
export const newRef = () => `T-${newId(8).toUpperCase()}`;

/** Code de vérification « CB-XXXX » libre (même format que le serveur, lib/server/rules.ts). */
export function newSocialCode(db: Store) {
  for (;;) {
    const code = socialCode(crypto.getRandomValues(new Uint8Array(4)));
    if (!db.social.some((a) => a.code === code)) return code;
  }
}

/** Leçons de départ de l'Académie (lib/server/academy-lessons.ts), datées de maintenant. */
export function starterLessons(at = Date.now()): LessonRow[] {
  return STARTER_LESSONS.map((l) => ({ ...structuredClone(l), createdAt: at, updatedAt: at }));
}

/** Code de parrainage libre (même format que le serveur, lib/server/rules.ts). */
export function newReferralCode(db: Store) {
  for (;;) {
    const code = referralCode(crypto.getRandomValues(new Uint8Array(8)));
    if (!db.users.some((u) => u.referralCode === code)) return code;
  }
}

/** Entier aléatoire uniforme dans [min, max[. */
export function randomInt(min: number, max: number) {
  const range = max - min, limit = Math.floor(0x1_0000_0000 / range) * range, buf = new Uint32Array(1);
  do {
    crypto.getRandomValues(buf);
  } while (buf[0] >= limit);
  return min + (buf[0] % range);
}

// ---------- Erreurs (mêmes statuts que lib/server/http.ts) ----------

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
export const badRequest = (message: string) => new ApiError(400, message);
export const forbidden = (message = "Accès refusé") => new ApiError(403, message);
export const notFound = (message = "Introuvable") => new ApiError(404, message);
/** L'état a changé depuis l'affichage (montant, budget, risque) : l'interface recharge ses données. */
export const conflict = (message: string) => new ApiError(409, message);

// ---------- Réglages, notifications et journal (lib/server/settings.ts, events.ts) ----------

export const getSettings = (db: Store): Settings => ({ ...DEFAULT_SETTINGS, ...db.settings });

export function notify(db: Store, userId: string | null | undefined, icon: string, text: string, link?: string) {
  if (!userId) return;
  db.notifications.push({ id: newId(), userId, icon, text, link: link ?? null, read: false, createdAt: Date.now() });
}

export function notifyRole(db: Store, role: schema.Role, icon: string, text: string, link?: string) {
  for (const u of db.users) if (u.role === role) notify(db, u.id, icon, text, link);
}

export function logActivity(db: Store, icon: string, text: string) {
  db.activity.push({ id: newId(), icon, text, createdAt: Date.now() });
}

// ---------- Insertion avec les valeurs par défaut des colonnes ----------

/**
 * Un clipper reçoit son code de parrainage à la création (comme referralFields sur le serveur), sauf s'il est donné, et
 * son profil est « en attente d'examen » par l'équipe (comme à l'inscription sur le serveur).
 */
export function insertUser(db: Store, v: Pick<UserRow, "id" | "role" | "email" | "passwordHash" | "name"> & Partial<UserRow>) {
  const row: UserRow = {
    contact: null, country: "Algérie", status: "Actif", level: "Nouveau", credit: 0, payoutMethod: null, payoutAccount: null, handles: {}, bio: "",
    avatar: null, cover: null, verification: v.role === "clipper" ? "pending" : "none", verificationNote: null, locale: "fr", referredBy: null, deletionRequestedAt: null, anonymizedAt: null, teamRights: null, createdAt: Date.now(), ...v,
    referralCode: v.referralCode ?? (v.role === "clipper" ? newReferralCode(db) : null),
  };
  db.users.push(row);
  return row;
}

type CampaignInsert = Omit<CampaignRow, "spent" | "capScope" | "commissionRate" | "reserved" | "top" | "emoji" | "image" | "reviewNote" | "createdAt" | "updatedAt" | "startedAt"> & Partial<CampaignRow>;
/** Campagne : mise en ligne (startedAt) à sa création si elle est en ligne, sauf valeur donnée. */
export function insertCampaign(db: Store, v: CampaignInsert) {
  const createdAt = v.createdAt ?? Date.now(), live = v.status === "Active" || v.status === "En pause" || v.status === "Terminée";
  const row: CampaignRow = { spent: 0, capScope: "clip", commissionRate: 0, reserved: 0, top: false, emoji: "🎬", image: null, reviewNote: null, createdAt, updatedAt: createdAt, startedAt: live ? createdAt : null, ...v };
  db.campaigns.push(row);
  return row;
}

export function insertPublication(db: Store, v: Pick<PubRow, "id" | "userId" | "campaignId" | "title" | "platform" | "url"> & Partial<PubRow>) {
  // Propriété « manual » par défaut, comme la colonne SQL : jamais présumée vérifiée.
  const row: PubRow = { batch: null, views: 0, status: "En attente", reason: null, paid: 0, approvedAt: null, likes: null, checkedAt: null, firstViews: null, riskScore: 0, riskFlags: [], videoKey: null, duplicateOf: null, ownership: "manual", ownershipNote: null, ownershipCheckedAt: null, createdAt: Date.now(), ...v };
  db.publications.push(row);
  return row;
}

export function insertTransaction(db: Store, v: Pick<TxRow, "id" | "ref" | "userId" | "type" | "label" | "amount" | "status"> & Partial<TxRow>) {
  const row: TxRow = { fee: 0, method: null, payoutAccount: null, availableAt: null, publicationId: null, provider: null, providerRef: null, createdAt: Date.now(), ...v };
  db.transactions.push(row);
  return row;
}

// ---------- Registre des mouvements d'argent (lib/server/services/ledger.ts) ----------

/**
 * Enregistre des mouvements (recordMoves du serveur), dans la requête de l'opération qui change les soldes : un mouvement
 * de 0 DA n'est pas écrit ; un montant négatif ou non entier, ou une recharge, un gain ou un retrait déjà enregistrés
 * (même transaction, même sorte), font échouer la requête et rien n'est enregistré, comme la contrainte et l'index unique
 * de la base.
 */
export function recordMoves(db: Store, moves: LedgerMove[]) {
  const now = Date.now();
  for (const m of moves) {
    if (m.amount === 0) continue;
    if (!Number.isInteger(m.amount) || m.amount < 0) throw new ApiError(500, "Mouvement du registre invalide");
    if (m.transactionId && db.ledger.some((e) => e.transactionId === m.transactionId && e.kind === m.kind)) throw new ApiError(500, "Mouvement déjà enregistré au registre");
    db.ledger.push({
      id: newId(), kind: m.kind, fromAccount: m.fromAccount, toAccount: m.toAccount, amount: m.amount, userId: m.userId ?? null, campaignId: m.campaignId ?? null,
      transactionId: m.transactionId ?? null, actorId: m.actorId ?? null, note: m.note ?? null, occurredAt: m.occurredAt ?? now, createdAt: now,
    });
  }
}

/** Reprise des opérations antérieures au registre (openLedger du serveur) : à son ouverture, ou après les données d'exemple. */
export function openLedger(s: Store) {
  const moves = ledgerOpening({
    users: s.users, campaigns: s.campaigns, transactions: s.transactions.filter((t) => t.status === "Validé"),
    clipCampaign: new Map(s.publications.map((p) => [p.id, p.campaignId])),
    prizes: new Set(s.weeklyAwards.flatMap((a) => (a.transactionId ? [a.transactionId] : []))),
    referrals: new Set(s.referralRewards.flatMap((r) => (r.transactionId ? [r.transactionId] : []))),
    existing: s.ledger,
  }, Date.now());
  recordMoves(s, moves);
  // Tâche « ledger » de job_runs, comme openLedgerOnce : date d'ouverture du registre (tableau de bord financier).
  if (!s.jobRuns.some((j) => j.name === "ledger")) s.jobRuns.push({ name: "ledger", lastRunAt: Date.now(), summary: { entries: moves.length } });
  return moves.length;
}

/** Tri du plus récent au plus ancien ; à date égale, la dernière ligne insérée d'abord. */
export const newestFirst = <T extends { createdAt: number }>(rows: T[]) => rows.slice().reverse().sort((a, b) => b.createdAt - a.createdAt);
