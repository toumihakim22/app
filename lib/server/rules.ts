// Règles métier pures (sans base de données), partagées par l'API et les tests.
import { PLATFORM_HOSTS } from "./gradients";
import { BRAND_NAME } from "../brand";
import type { CapScope, Handles, Ownership } from "./db/schema";

export type PayoutCampaign = { rate: number; minPayout: number; maxPayout: number };

/**
 * Portée du plafond (maxPayout), choisie par l'agence pour sa campagne (par l'équipe pour les siennes) :
 * « clip » (par défaut) : une seule fois pour le clip entier, toutes plateformes confondues, les liens d'un même envoi
 * se le partagent ; « platform » : chaque lien (une plateforme) a son propre plafond. Voir payoutDelta.
 */
export const CAP_SCOPES = ["clip", "platform"] as const satisfies readonly CapScope[];

/** Gain brut d'un clip : tarif pour 1 000 vues, sans seuil ni plafond. */
export const rawEarnings = (views: number, rate: number) => Math.floor((views * rate) / 1000);

/** Un clip sous le seuil minimum n'est ni examiné ni payé. */
export const belowMin = (views: number, c: PayoutCampaign) => rawEarnings(views, c.rate) < c.minPayout;

/** Gain d'un clip validé : zéro sous le seuil, et jamais plus que le plafond. */
export function payoutFor(views: number, c: PayoutCampaign): number {
  if (belowMin(views, c)) return 0;
  return Math.min(rawEarnings(views, c.rate), c.maxPayout);
}

/** Vues nécessaires pour atteindre un montant donné. */
export const viewsFor = (amount: number, rate: number) => Math.ceil((amount * 1000) / rate);

/** Commission ClipBoost sur un budget (pourcentage de la campagne), arrondie au dinar le plus proche. */
export const commissionOn = (budget: number, commissionRate: number) => Math.round((budget * commissionRate) / 100);

/** Montant à prélever sur le crédit de l'agence : budget + commission ClipBoost. */
export const fundingCost = (budget: number, commissionRate: number) => budget + commissionOn(budget, commissionRate);

/**
 * Ajout de budget à une campagne déjà financée : le montant ajouté et sa commission, calculée sur le budget total
 * (commission du nouveau budget moins celle de l'ancien). Découper un ajout en petits montants ne change donc rien :
 * arrondie ajout par ajout, la commission d'un petit montant tombait à 0 (3 DA à 15 % : 0,45 DA, arrondi à 0).
 */
export const topUpCost = (budget: number, amount: number, commissionRate: number) =>
  amount + commissionOn(budget + amount, commissionRate) - commissionOn(budget, commissionRate);

/**
 * Remboursement d'une campagne financée qui se termine : le budget non consommé, plus la commission réellement prélevée
 * (reserved − budget) au-delà de celle due sur le budget consommé. Jamais plus que ce qui reste réservé (reserved −
 * spent) : l'agence ne récupère jamais une commission qu'elle n'a pas payée, et paie au final le budget consommé et sa
 * commission (reserved après le remboursement).
 */
export function endRefund(c: { budget: number; spent: number; reserved: number; commissionRate: number }) {
  const unspent = Math.max(0, c.budget - c.spent), charged = Math.max(0, c.reserved - c.budget);
  return Math.max(0, Math.min(unspent + Math.max(0, charged - commissionOn(c.spent, c.commissionRate)), c.reserved - c.spent));
}

/** Total et nombre d'opérations (primes versées…). */
export type Tally = { amount: number; count: number };

/**
 * Comptabilité de ClipBoost (vue d'ensemble de l'admin), depuis l'ouverture. Revenus : la commission sur le budget
 * consommé des campagnes d'agences (commissionOn). Coûts payés par ClipBoost lui-même : les primes du classement et de
 * parrainage versées, et les gains versés sur ses propres campagnes (team : campagne de l'équipe, isTeamCampaign),
 * qu'aucune agence ne finance. balance : commissions moins ces coûts. Indicatif : hors frais de retrait instantané,
 * frais bancaires ou de paiement et charges de l'entreprise.
 */
export function platformAccounting(campaigns: { team: boolean; spent: number; commissionRate: number }[], prizes: Tally, referrals: Tally) {
  let commissions = 0;
  const internal: Tally = { amount: 0, count: 0 };
  for (const c of campaigns) {
    if (!c.team) commissions += commissionOn(c.spent, c.commissionRate);
    else {
      internal.amount += c.spent;
      internal.count += 1;
    }
  }
  const costs = prizes.amount + referrals.amount + internal.amount;
  return { commissions, prizes, referrals, internal, costs, balance: commissions - costs };
}

/** Frais d'un retrait instantané. */
export function instantFee(amount: number, feePercent: number, minFee: number) {
  return Math.max(minFee, Math.round((amount * feePercent) / 100));
}

/**
 * Un retrait doit laisser une somme à verser : refusé quand ses frais atteignent ou dépassent le montant demandé. Seuls
 * les frais minimum d'un retrait instantané (instantMinFee) le peuvent, sur un petit montant, quand l'équipe baisse le
 * retrait minimum (minWithdraw) ; le pourcentage (20 % au plus) jamais.
 */
export const feeExceedsAmount = (amount: number, fee: number) => fee >= amount;
export const instantFeeTooHighText = (amount: number, fee: number) =>
  `Les frais du retrait instantané (${amountText(fee)}) atteignent le montant demandé (${amountText(amount)}) : demandez davantage, ou un retrait standard, sans frais`;
/** Retrait demandé avant ce contrôle dont les frais atteignent le montant : jamais payé (rien ne serait versé), à rejeter. */
export const WITHDRAWAL_FEE_TOO_HIGH = "Les frais de ce retrait atteignent son montant, rien ne serait versé au clipper : rejetez-le pour lui rendre ce montant";

/**
 * Compte d'un retrait : celui du profil au moment de la demande, enregistré avec elle (transactions.payout_account) ; l'équipe
 * vire sur ce compte, jamais sur celui du profil, qui a pu changer depuis. Un retrait sans compte enregistré (ancien
 * retrait d'un profil sans compte à la migration 0015) n'est jamais payé : à rejeter, le clipper en demande un nouveau.
 */
export const WITHDRAWAL_ACCOUNT_MISSING = "Aucun compte de retrait n'est enregistré avec cette demande : rejetez-la, le clipper en fera une nouvelle avec son compte";
/** Ligne du journal : compte de retrait changé pendant qu'un retrait attend l'équipe (versé sur le compte de sa demande). */
export const payoutChangedText = (name: string) => `${name} a changé de compte de retrait : ses retraits en cours restent versés sur le compte de leur demande.`;

/**
 * Montant supplémentaire à créditer quand les vues d'un lien validé évoluent : la différence avec ce qui a déjà été versé
 * pour ce lien (alreadyPaid), sans dépasser le plafond ni le budget restant. Plafond par clip (capScope « clip », par
 * défaut) : il vaut pour le clip entier, les liens d'un même envoi (la même vidéo publiée sur plusieurs plateformes, même
 * lot) le partagent ; clipPaid : déjà versé pour tout le lot, ce lien compris (pour un lien seul, clipPaid = alreadyPaid).
 * Plafond par plateforme (capScope « platform ») : chaque lien a le sien, clipPaid ne compte pas. Le seuil minimum reste
 * vérifié lien par lien (payoutFor).
 */
export function payoutDelta(views: number, c: PayoutCampaign & { budget: number; spent: number; capScope?: CapScope }, alreadyPaid: number, clipPaid: number) {
  const capUsed = c.capScope === "platform" ? alreadyPaid : clipPaid;
  const due = Math.min(payoutFor(views, c) - alreadyPaid, c.maxPayout - capUsed);
  if (due <= 0) return 0;
  return Math.max(0, Math.min(due, c.budget - c.spent));
}

export function validateCampaignNumbers(n: { rate: number; budget: number; minPayout: number; maxPayout: number; capScope?: CapScope }, minBudget: number): string | null {
  if (n.budget < minBudget) return `Le budget minimum est de ${minBudget} DA`;
  if (n.maxPayout <= n.minPayout) return "Le plafond doit être supérieur au seuil minimum";
  if (n.maxPayout > n.budget) return n.capScope === "platform" ? "Le plafond par plateforme ne peut pas dépasser le budget" : "Le plafond par clip ne peut pas dépasser le budget";
  return null;
}

/**
 * Motif saisi par l'équipe (refus d'une campagne, d'un badge), cité en fin de notification
 * avec un seul point final : « … a été refusée : motif. », même si le motif se termine déjà par un point.
 */
export const sentence = (text: string) => (/[.!?…]$/.test(text) ? text : `${text}.`);

// ---------- Mots de passe (services/accounts.ts et version autonome) ----------

/**
 * Au moins 8 caractères, dont une lettre et un chiffre, de n'importe quelle écriture : lettres latines, accentuées ou
 * arabes, chiffres de 0 à 9 ou chiffres arabes (٠ à ٩). Avant l'audit final (M4), seules les lettres de a à z et les
 * chiffres de 0 à 9 comptaient : un mot de passe écrit en arabe était refusé.
 */
export const strongEnough = (password: string) => password.length >= 8 && /\p{L}/u.test(password) && /\p{Nd}/u.test(password);
/** Inscription et nouveau mot de passe après un oubli. */
export const WEAK_PASSWORD = "Le mot de passe doit contenir au moins 8 caractères, dont une lettre et un chiffre";
/** Changement du mot de passe depuis le profil. */
export const WEAK_NEW_PASSWORD = "Le nouveau mot de passe doit contenir au moins 8 caractères, dont une lettre et un chiffre";

// ---------- Comptes sociaux des clippers (code « CB-XXXX » dans la bio) ----------

/** Alphabet des codes : sans signes ambigus (0/O, 1/I/L). 32 signes : un octet aléatoire modulo 32 reste uniforme. */
export const SOCIAL_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Code de vérification « CB-XXXX » tiré de 4 octets aléatoires (node:crypto sur le serveur, Web Crypto hors ligne). */
export const socialCode = (bytes: ArrayLike<number>) => `CB-${Array.from({ length: 4 }, (_, i) => SOCIAL_CODE_ALPHABET[bytes[i] % 32]).join("")}`;

/** Le code figure dans la bio, en majuscules ou en minuscules, comme un mot entier (« CB-7F3K », « cb-7f3k »). */
export const bioHasCode = (bio: string, code: string) =>
  new RegExp(`(^|[^A-Z0-9])${code.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&")}($|[^A-Z0-9])`, "i").test(bio);

/** Identifiant valide : lettres (toutes écritures), chiffres, points, tirets et tirets bas, 60 signes au plus. */
const HANDLE = /^[\p{L}\p{N}._-]{1,60}$/u;
// Premiers segments d'adresse qui ne sont pas un compte (Instagram, Facebook) : publication, page de service…
const NOT_ACCOUNT = new Set(["p", "reel", "reels", "tv", "stories", "explore", "watch", "share", "groups", "pages", "people", "profile.php", "story.php", "permalink.php"]);

/**
 * Identifiant normalisé d'un compte saisi par le clipper : « @Yacine.Clips », « yacine.clips » ou l'adresse du profil
 * (« https://www.tiktok.com/@yacine.clips », « instagram.com/yacine.clips/ ») donnent « yacine.clips ».
 * Sans « @ » initial et en minuscules (comparaisons) ; null si ce n'est pas un identifiant valide.
 */
export function normalizeHandle(platform: string, raw: string): string | null {
  let s = raw.trim();
  if (/^https?:\/\//i.test(s) || /^([\w-]+\.)+[a-z]{2,}\//i.test(s)) {
    let url: URL;
    try {
      url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    } catch {
      return null;
    }
    if (!PLATFORM_HOSTS[platform]?.test(url.hostname)) return null;
    let parts: string[];
    try {
      parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    } catch {
      return null;
    }
    // Le segment « @compte » (TikTok, YouTube), sinon l'adresse d'un profil Instagram ou d'une page Facebook.
    const at = parts.find((p) => p.startsWith("@"));
    s = at ?? ((platform === "Instagram" || platform === "Facebook") && parts.length === 1 && !NOT_ACCOUNT.has(parts[0].toLowerCase()) ? parts[0] : "");
  }
  s = s.replace(/^@+/, "").toLowerCase();
  return HANDLE.test(s) ? s : null;
}

/**
 * Compte nommé dans le lien d'un clip, quand la plateforme l'y met : TikTok « https://www.tiktok.com/@compte/video/… »,
 * YouTube « https://www.youtube.com/@compte/… ». null sinon (lien court, « youtu.be/… », « /shorts/<id> », Instagram, Facebook).
 */
export function handleInUrl(platform: string, url: string): string | null {
  if (platform !== "TikTok" && platform !== "YouTube") return null;
  try {
    const first = decodeURIComponent(new URL(url).pathname.split("/")[1] ?? "");
    // Tel quel (sans « @ », en minuscules), même s'il n'a pas la forme d'un identifiant : il ne correspondra à aucun compte.
    return first.startsWith("@") ? first.replace(/^@+/, "").toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * Un lien de clip est accepté s'il vient du compte vérifié du clipper sur sa plateforme (`handle`, undefined si aucun) :
 * message d'erreur (même texte sur le serveur et hors ligne), ou null si le lien est accepté.
 */
export function socialLinkError(platform: string, url: string, handle: string | undefined): string | null {
  if (!handle) return `Vérifiez d'abord votre compte ${platform} (Profil → Comptes sociaux)`;
  const named = handleInUrl(platform, url);
  return named && named !== handle ? `Ce lien ne vient pas de votre compte ${platform} vérifié (@${handle})` : null;
}

/** Clé de users.handles d'une plateforme (« TikTok » → « tiktok »). */
export const handleKey = (platform: string) => platform.toLowerCase() as keyof Handles;

// Ajout, vérification et retrait d'un compte (services/social.ts et version autonome) : mêmes messages, même profil.
export const HANDLE_INVALID = "Identifiant invalide : lettres, chiffres, points, tirets ou tirets bas (60 signes au plus)";
export const SOCIAL_NOT_FOUND = "Compte introuvable";
export const SOCIAL_ALREADY_VERIFIED = "Ce compte est déjà vérifié";
/** Le compte (plateforme et identifiant) est déjà vérifié par un autre clipper. */
export const SOCIAL_TAKEN = "Ce compte est déjà vérifié par un autre clipper";
/** Un compte par plateforme : un compte vérifié est retiré avant d'en ajouter un autre (un compte en attente change d'identifiant). */
export const socialVerifiedExistsText = (platform: string) => `Vous avez déjà un compte ${platform} vérifié : retirez-le d'abord pour en changer`;

/** Profil (users.handles) après la vérification d'un compte : il devient le « @compte » de sa plateforme. */
export const handlesAfterVerify = (handles: Handles, platform: string, handle: string): Handles => ({ ...handles, [handleKey(platform)]: `@${handle}` });

/**
 * Profil après le retrait d'un compte vérifié : son « @compte » disparaît s'il est encore celui du profil.
 * null quand le profil ne change pas (il montre un autre compte : donnée ancienne).
 */
export function handlesAfterRemove(handles: Handles, platform: string, handle: string): Handles | null {
  const key = handleKey(platform);
  if (handles[key] !== `@${handle}`) return null;
  const next = { ...handles };
  delete next[key];
  return next;
}

/** Lignes d'activité de l'équipe (icônes 🛡️ et 🗑️). */
export const socialVerifiedText = (name: string, platform: string, handle: string) => `${name} a vérifié son compte ${platform} @${handle}.`;
export const socialRemovedText = (name: string, platform: string, handle: string) => `${name} a retiré son compte ${platform} @${handle}.`;

// ---------- Identifiant de la vidéo d'un clip : doublons et relevé des vues ----------

/** Forme de l'identifiant d'une vidéo sur chaque plateforme. */
export const VIDEO_ID_FORMAT: Record<string, RegExp> = {
  YouTube: /^[A-Za-z0-9_-]{11}$/, TikTok: /^\d{6,25}$/, Instagram: /^[A-Za-z0-9_-]{5,40}$/, Facebook: /^\d{5,25}$/,
};
const pathParts = (url: URL) => url.pathname.split("/").filter(Boolean);
/** Segment qui suit la première occurrence de l'un des mots dans le chemin (« /shorts/<id> »…), casse indifférente. */
const segmentAfter = (parts: string[], words: string[], skip = 0) => {
  const i = parts.findIndex((p) => words.includes(p.toLowerCase()));
  return i >= 0 ? parts[i + 1 + skip] ?? null : null;
};
const validId = (platform: string, id: string | null | undefined) => (id && VIDEO_ID_FORMAT[platform].test(id) ? id : null);

/**
 * Identifiant de la vidéo dans le lien d'un clip, null si le lien ne le contient pas (lien court à ouvrir, lien de
 * partage, profil…) :
 * - YouTube : « youtu.be/<id> », « watch?v=<id> » (www., m., music.), « /shorts/<id> », « /live/<id> », « /embed/<id> »,
 *   « /v/<id> » (11 signes) ;
 * - TikTok : « /@compte/video/<id> », « /photo/<id> », ancien lien mobile « /v/<id>.html » (chiffres) ; les liens courts
 *   « vm.tiktok.com/… » et « tiktok.com/t/… » ne le contiennent pas ;
 * - Instagram : code de la publication, « /reel/<code> », « /reels/<code> », « /p/<code> », « /tv/<code> », précédés ou non
 *   du compte ; pas les liens « /share/… » (jeton de partage, différent du code de la publication) ;
 * - Facebook : « watch?v=<id> », « video.php?v=<id> », « /videos/<id> », « /videos/<titre>/<id> », « /reel/<id> »
 *   (chiffres) ; pas « fb.watch/… » ni « /share/… ».
 * Le paramètre « v » d'un lien YouTube ou Facebook, s'il est présent, décide seul.
 * Les clips déjà enregistrés ont reçu leur identifiant en SQL (migration 0012, même règle : test de parité).
 */
export function videoIdOf(platform: string, raw: string): string | null {
  if (!VIDEO_ID_FORMAT[platform]) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const parts = pathParts(url), host = url.hostname.toLowerCase();
  const shared = parts[0]?.toLowerCase() === "share";
  if (platform === "YouTube") {
    return validId(platform, /(^|\.)youtu\.be$/.test(host) ? parts[0] : url.searchParams.get("v") ?? segmentAfter(parts, ["shorts", "live", "embed", "v"]));
  }
  if (platform === "TikTok") {
    return validId(platform, segmentAfter(parts, ["video", "photo"]) ?? segmentAfter(parts, ["v"])?.replace(/\.html$/i, ""));
  }
  if (platform === "Instagram") return shared ? null : validId(platform, segmentAfter(parts, ["reel", "reels", "p", "tv"]));
  // Facebook
  if (shared) return null;
  const v = url.searchParams.get("v");
  if (v !== null) return validId(platform, v);
  const words = ["videos", "reel", "reels"];
  return validId(platform, segmentAfter(parts, words)) ?? validId(platform, segmentAfter(parts, words, 1));
}

/**
 * Clé d'une vidéo contre les doublons : « Plateforme:identifiant » (null si le lien ne contient pas l'identifiant).
 * Une même vidéo n'est acceptée qu'une fois, quelle que soit la forme du lien (publications.video_key, index unique).
 */
export function videoKeyOf(platform: string, url: string): string | null {
  const id = videoIdOf(platform, url);
  return id ? `${platform}:${id}` : null;
}

// ---------- Propriété de la vidéo d'un clip : contrôlée à l'envoi par l'API de la plateforme ----------

/**
 * Ce que l'API d'une plateforme dit de la vidéo d'un clip (fetchVideoInfo, lib/server/platforms.ts), ou pourquoi elle ne dit
 * rien : simulée (développement et tests, sans clés), clés absentes, API en erreur, aucune API autorisée pour ce contrôle,
 * vidéo introuvable ; ou trouvée, avec son auteur comparé au compte vérifié du clipper (owner : null quand l'API ne permet
 * pas la comparaison) et sa date de publication (ms, null si l'API ne la donne pas).
 */
export type VideoFacts =
  | { status: "simulated" | "unconfigured" | "failed" | "unsupported" | "not_found" }
  | { status: "found"; owner: boolean | null; publishedAt: number | null };

/** Résultat du contrôle : clip refusé (message pour le clipper), ou propriété enregistrée avec sa trace (note pour l'équipe). */
export type OwnershipCheck = { refuse: string } | { ownership: Ownership; note: string };

/** Note des clips enregistrés avant le contrôle de propriété (migration 0013 ; même texte en SQL). */
export const OWNERSHIP_LEGACY_NOTE = "Clip soumis avant le contrôle de propriété : propriété à vérifier par l'équipe";
/** Validation refusée tant que l'équipe n'a pas confirmé la propriété d'une vidéo que l'API n'a pas vérifiée. */
export const OWNERSHIP_UNCONFIRMED = "Propriété de la vidéo non vérifiée par l'API : vérifiez qu'elle vient du compte vérifié du clipper et qu'elle a été publiée après la mise en ligne de la campagne, puis confirmez-le pour valider ce clip";

const pad2 = (n: number) => String(n).padStart(2, "0");
/** Date et heure d'Alger, « 15/03/2026 09:12 » (textes du contrôle de propriété). */
export function algiersDateTime(at: number) {
  const d = new Date(at + ALGIERS_OFFSET_MS);
  return `${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

const TO_CHECK = "propriété à vérifier par l'équipe";

/**
 * Décision sur la propriété de la vidéo d'un clip, à son envoi. Refusée : vidéo publiée par un autre compte que le compte
 * vérifié du clipper sur la plateforme (`handle`), ou publiée avant la mise en ligne de la campagne (`startedAt`, ms).
 * Vérifiée : l'API confirme les deux. Sans réponse complète de l'API, rien n'est présumé : vérification manuelle par
 * l'équipe (« manual »), avec la raison dans la note ; simulée en développement et dans les tests (« simulated »).
 */
export function ownershipDecision(platform: string, handle: string, facts: VideoFacts, startedAt: number): OwnershipCheck {
  switch (facts.status) {
    case "simulated": return { ownership: "simulated", note: `Mode simulé (sans clés d'API ${platform}) : propriété non vérifiée` };
    case "unconfigured": return { ownership: "manual", note: `Clés d'API ${platform} absentes : ${TO_CHECK}` };
    case "failed": return { ownership: "manual", note: `API ${platform} indisponible à l'envoi : ${TO_CHECK}` };
    case "unsupported": return { ownership: "manual", note: `Aucune API ${platform} autorisée pour ce contrôle : ${TO_CHECK}` };
    case "not_found": return { ownership: "manual", note: `Vidéo introuvable par l'API ${platform} : ${TO_CHECK}` };
  }
  if (facts.owner === false) return { refuse: `Cette vidéo n'a pas été publiée par votre compte ${platform} vérifié (@${handle})` };
  if (facts.publishedAt !== null && facts.publishedAt < startedAt) {
    return { refuse: `Cette vidéo a été publiée le ${algiersDateTime(facts.publishedAt)}, avant la mise en ligne de la campagne le ${algiersDateTime(startedAt)} (heure d'Alger) : seules les vidéos publiées après sont acceptées` };
  }
  if (facts.owner === null) return { ownership: "manual", note: `L'API ${platform} ne permet pas de comparer l'auteur de la vidéo au compte @${handle} : ${TO_CHECK}` };
  if (facts.publishedAt === null) return { ownership: "manual", note: `Date de publication non communiquée par l'API ${platform} : ${TO_CHECK}` };
  return { ownership: "verified", note: `Vérifiée par l'API ${platform} : vidéo du compte @${handle}, publiée le ${algiersDateTime(facts.publishedAt)} (heure d'Alger)` };
}

/**
 * Propriétés qui permettent de valider sans confirmation et de payer un clip (vues supplémentaires, classement) : vérifiée
 * par l'API ou confirmée par l'équipe ; simulée seulement en mode simulé (`simulation` : simulationAllowed() sur le serveur,
 * toujours vrai dans la version autonome).
 */
export const payableOwnerships = (simulation: boolean): Ownership[] => (simulation ? ["verified", "confirmed", "simulated"] : ["verified", "confirmed"]);
export const ownershipPayable = (ownership: string, simulation: boolean) => (payableOwnerships(simulation) as string[]).includes(ownership);

/** Trace d'une propriété confirmée à la main par l'équipe : la raison de la vérification manuelle (note précédente) est gardée. */
export const ownershipConfirmedNote = (adminName: string, previous: string | null) => `Confirmée par ${adminName} après vérification manuelle${previous ? ` (${previous})` : ""}`;
/** Journal d'activité : propriété confirmée par l'équipe. */
export const ownershipConfirmedText = (title: string, adminName: string) => `Propriété de la vidéo « ${title} » confirmée par ${adminName} (vérification manuelle).`;

// ---------- Relevé des vues : historique jour par jour, score de risque de fraude, mode simulé ----------

/**
 * Un relevé du jour d'un clip (table view_snapshots) : likes null s'ils sont inconnus ; `at` : heure du relevé (ms,
 * recorded_at), à défaut midi UTC de son jour.
 */
export type ViewPoint = { day: string; views: number; likes: number | null; at?: number };

/** Jour UTC « AAAA-MM-JJ » d'un instant (même découpage que les séries de GET /api/state et que view_snapshots). */
export const utcDay = (at: number | Date) => new Date(at).toISOString().slice(0, 10);
const DAY_MS = 86_400_000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/** Fenêtre de l'historique montré à l'équipe et du calcul du risque, en jours. */
export const RISK_WINDOW_DAYS = 14;

/**
 * Vues gagnées par jour : écart avec le relevé précédent, divisé par le nombre de jours écoulés (un jour sans relevé
 * ne crée pas de faux pic). Le premier relevé n'a de gain que si le jour de publication du clip est connu
 * (`publishedDay`) : ses vues ont été gagnées depuis la publication. Sinon (clip suivi après coup), gain null.
 */
export function dailyGains(history: ViewPoint[], publishedDay?: string): (ViewPoint & { gain: number | null })[] {
  const sorted = [...history].sort((a, b) => a.day.localeCompare(b.day));
  return sorted.map((p, i) => {
    const prev = sorted[i - 1];
    if (prev) return { ...p, gain: Math.round(Math.max(0, p.views - prev.views) / Math.max(1, daysBetween(prev.day, p.day))) };
    return { ...p, gain: publishedDay ? Math.round(p.views / (Math.max(0, daysBetween(publishedDay, p.day)) + 1)) : null };
  });
}

/**
 * Intervalle minimal entre deux relevés pour calculer un rythme de vues (heures) : celui du relevé automatique (deux
 * relevés rapprochés, une saisie de l'équipe juste avant le relevé automatique, ne font pas un faux pic). Depuis la
 * publication : une heure seulement (ce rythme ne sert que de référence pour la suite, il ne signale jamais de pic).
 */
export const MIN_RATE_HOURS = 6;
const HOUR_MS = 3_600_000;
const readingAt = (p: ViewPoint) => p.at ?? Date.parse(`${p.day}T12:00:00Z`);

/**
 * Rythme des vues (vues par 24 heures) entre relevés successifs, d'après l'heure réelle de chaque relevé : un jour à
 * peine entamé (clip publié à 21 h, premier relevé à 22 h) n'est pas compté comme un jour entier, ce qui ferait passer
 * la journée complète suivante pour un pic. Chaque intervalle compte au moins MIN_RATE_HOURS heures. Le premier relevé
 * a un rythme depuis la publication si elle est connue (`publishedAt`, ms ; au moins une heure), sinon null (clip suivi
 * après coup).
 */
export function viewRates(history: ViewPoint[], publishedAt?: number) {
  const sorted = [...history].sort((a, b) => a.day.localeCompare(b.day));
  return sorted.map((p, i) => {
    const prev = sorted[i - 1], from = prev ? readingAt(prev) : publishedAt;
    const hours = from === undefined ? null : Math.max(0, (readingAt(p) - from) / HOUR_MS);
    const gained = Math.max(0, p.views - (prev ? prev.views : 0));
    return { ...p, hours, rate: hours === null ? null : (gained / Math.max(prev ? MIN_RATE_HOURS : 1, hours)) * 24 };
  });
}

/** Signaux du score de risque (libellés français, traduits par l'interface) et leur poids ; le score est plafonné à 100. */
export const RISK_SPIKE = "Pic de vues soudain";
export const RISK_LOW_LIKES = "Beaucoup de vues, peu de likes";
export const RISK_NEW_ACCOUNT = "Compte récent";
/** Doublon : la même vidéo a déjà été soumise sous un autre lien (publications.duplicate_of, migration 0012). */
export const RISK_DUPLICATE = "Vidéo déjà soumise";
export const RISK_WEIGHTS: Record<string, number> = { [RISK_DUPLICATE]: 100, [RISK_SPIKE]: 45, [RISK_LOW_LIKES]: 35, [RISK_NEW_ACCOUNT]: 20 };
/**
 * Pic : entre deux relevés, un rythme de plus de 5 000 vues par jour et plus de 5 fois le rythme moyen des intervalles
 * précédents ; ou plus de 50 000 vues par jour au premier relevé, fait dans les 48 heures après la publication.
 */
export const SPIKE_FACTOR = 5, SPIKE_MIN_VIEWS = 5000, FIRST_DAY_SPIKE = 50_000;
/** Peu de likes : moins de 0,5 % des vues, à partir de 5 000 vues (likes connus seulement). */
export const LOW_LIKES_MIN_VIEWS = 5000, LOW_LIKES_RATIO = 0.005;
/** Compte récent : compte ClipBoost, ou compte social vérifié, de moins de 7 jours à l'envoi du clip. */
export const NEW_ACCOUNT_DAYS = 7;

/**
 * Score de risque de fraude d'un clip (0 à 100) et ses signaux, d'après son historique jour par jour (`history`, la
 * fenêtre RISK_WINDOW_DAYS suffit), son dernier relevé (`views`, `likes`) et l'âge des comptes à l'envoi du clip
 * (`accountAgeDays` : compte ClipBoost ; `socialAgeDays` : compte social vérifié de sa plateforme, s'il existe) :
 * - « Pic de vues soudain » (45) : entre deux relevés de la fenêtre, un rythme (viewRates, heures réelles des relevés)
 *   de plus de SPIKE_MIN_VIEWS vues par jour et plus de SPIKE_FACTOR fois le rythme moyen des intervalles précédents ;
 *   ou plus de FIRST_DAY_SPIKE vues par jour au premier relevé, fait moins de 48 heures après la publication
 *   (`publishedAt` connu ; un premier relevé de quelques heures compte pour un jour) ;
 * - « Beaucoup de vues, peu de likes » (35) : au moins LOW_LIKES_MIN_VIEWS vues et moins de 0,5 % de likes ;
 * - « Compte récent » (20) : un des deux comptes a moins de NEW_ACCOUNT_DAYS jours ;
 * - « Vidéo déjà soumise » (100) : le clip est un doublon d'une vidéo déjà soumise (`duplicate`).
 * Un pic reste signalé tant qu'il est dans la fenêtre : l'équipe examine un clip plusieurs jours après son envoi.
 */
export function fraudRisk(input: { history: ViewPoint[]; views: number; likes: number | null; accountAgeDays: number; socialAgeDays?: number | null; publishedAt?: number; duplicate?: boolean }) {
  const flags: string[] = input.duplicate ? [RISK_DUPLICATE] : [];
  const rates = viewRates(input.history, input.publishedAt);
  const before: number[] = [];
  let spike = false;
  for (const [i, { rate, hours, views }] of rates.entries()) {
    if (rate === null || hours === null) continue;
    // Premier relevé : pic seulement s'il suit de près la publication (sinon son rythme n'est qu'une moyenne sur la durée).
    if (i === 0) spike ||= hours <= 48 && (views / Math.max(24, hours)) * 24 > FIRST_DAY_SPIKE;
    else if (before.length) spike ||= rate > SPIKE_MIN_VIEWS && rate > SPIKE_FACTOR * (before.reduce((s, g) => s + g, 0) / before.length);
    before.push(rate);
  }
  if (spike) flags.push(RISK_SPIKE);
  if (input.likes !== null && input.views >= LOW_LIKES_MIN_VIEWS && input.likes / input.views < LOW_LIKES_RATIO) flags.push(RISK_LOW_LIKES);
  const social = input.socialAgeDays;
  if (input.accountAgeDays < NEW_ACCOUNT_DAYS || (social != null && social >= 0 && social < NEW_ACCOUNT_DAYS)) flags.push(RISK_NEW_ACCOUNT);
  return { score: Math.min(100, flags.reduce((s, f) => s + RISK_WEIGHTS[f], 0)), flags };
}

/**
 * Risque d'un clip (fraudRisk) à partir de ses relevés les plus récents (`latest` : au moins RISK_WINDOW_DAYS + 2 s'il
 * en a autant, dans n'importe quel ordre), de la date de son envoi et de celles de ses comptes (inscription du clipper,
 * vérification de son compte social sur la plateforme du clip). Même calcul sur le serveur et hors ligne.
 * La publication ne sert au rythme du premier relevé que si tout l'historique est là (sinon, ce relevé est la base).
 * `duplicate` : le clip est un doublon d'une vidéo déjà soumise (signal « Vidéo déjà soumise »).
 */
export function clipRisk(clip: { createdAt: number; views: number; likes: number | null }, latest: ViewPoint[], accounts: { userCreatedAt: number | null; socialVerifiedAt: number | null }, extra: { duplicate?: boolean } = {}) {
  const sorted = [...latest].sort((a, b) => b.day.localeCompare(a.day));
  const complete = sorted.length <= RISK_WINDOW_DAYS + 1;
  const history = sorted.slice(0, RISK_WINDOW_DAYS + 1).reverse();
  const age = (at: number | null) => (at === null ? null : (clip.createdAt - at) / DAY_MS);
  return fraudRisk({
    history, views: clip.views, likes: clip.likes, accountAgeDays: age(accounts.userCreatedAt) ?? Infinity, socialAgeDays: age(accounts.socialVerifiedAt),
    publishedAt: complete ? clip.createdAt : undefined, duplicate: extra.duplicate,
  });
}

/** Score de risque élevé, à partir de 60 (riskLevel) : aussi cherché tel quel en base (clips à risque des retraits, services/clip-pages.ts). */
export const HIGH_RISK_SCORE = 60;
/** Niveau d'un score de risque : faible (< 30), moyen (30 à 59), élevé (≥ 60). */
export const riskLevel = (score: number): "faible" | "moyen" | "élevé" => (score >= HIGH_RISK_SCORE ? "élevé" : score >= 30 ? "moyen" : "faible");

// ---------- Confirmations de l'équipe sur les actions sensibles (contrôlées par le serveur) ----------
// L'interface affiche un récapitulatif (bénéficiaire, montant, compte, alertes de risque) ; le serveur refuse ensuite
// toute décision qui ne correspond plus à l'état actuel (409) : montant ou budget différent de celui affiché, risque
// élevé non confirmé (le score change à chaque relevé des vues). Même règle hors ligne (web/offline).

/** Clip à risque élevé (riskLevel) : validation seulement si l'équipe confirme avoir examiné ses signaux (confirmRisk). */
export const isHighRisk = (score: number) => riskLevel(score) === "élevé";
export const RISK_UNCONFIRMED = "Clip à risque élevé : examinez ses signaux de risque, puis confirmez-le pour valider ce clip";
/** Ligne du journal d'activité : risque élevé accepté à la validation d'un clip (trace de la décision). */
export const riskAcceptedText = (title: string, score: number, adminName: string) => `Risque élevé accepté par ${adminName} pour le clip « ${title} » (score ${score}/100).`;

/**
 * Alertes de risque d'un retrait, à confirmer par l'équipe avant de le payer (confirmRisk) : le clipper est suspendu, ou
 * des clips validés de ce clipper ont un score de risque élevé (leurs gains sont dans son solde ; le score peut monter
 * après la validation, avec les vues relevées ensuite). Même calcul dans l'interface (web/src/admin).
 */
export function withdrawalRisks(user: { status: string }, clips: { status: string; riskScore: number }[]) {
  return { suspended: user.status === "Suspendu", riskyClips: clips.filter((p) => p.status === "Validée" && isHighRisk(p.riskScore)).length };
}
export const hasWithdrawalRisk = (r: { suspended: boolean; riskyClips: number }) => r.suspended || r.riskyClips > 0;
/** Alertes d'un retrait en clair (journal d'activité) : « compte suspendu, 2 clips validés à risque élevé ». */
export const withdrawalRiskDetail = (r: { suspended: boolean; riskyClips: number }) => [
  r.suspended ? "compte suspendu" : "",
  r.riskyClips ? `${r.riskyClips} clip${r.riskyClips > 1 ? "s" : ""} validé${r.riskyClips > 1 ? "s" : ""} à risque élevé` : "",
].filter(Boolean).join(", ");
export const WITHDRAWAL_RISK_UNCONFIRMED = "Retrait à risque (compte suspendu ou clips à risque élevé) : examinez les alertes, puis confirmez-le pour payer ce retrait";
export const withdrawalRiskAcceptedText = (amount: number, userName: string, detail: string, adminName: string) =>
  `Alerte de risque acceptée par ${adminName} pour le retrait de ${amountText(amount)} de ${userName} : ${detail}.`;
/** Opération validée avec un autre montant que le sien (retrait : montant demandé ; recharge : montant annoncé). */
export const amountChangedText = (actual: number, expected: number) =>
  `Le montant de cette opération est de ${amountText(actual)}, et non ${amountText(expected)} : vérifiez-la de nouveau`;
/** Approbation d'une campagne : le montant débité à l'agence (fundingCost) a changé depuis l'affichage (budget modifié). */
export const fundingChangedText = (cost: number, expected: number) =>
  `Le budget de cette campagne a changé pendant votre examen : ${amountText(cost)} seront débités à l'agence, et non ${amountText(expected)}. Vérifiez-la de nouveau`;
export const EXPECTED_COST_MISSING = "Confirmez le montant débité à l'agence";

/** Ligne du journal d'activité d'un relevé lancé par l'équipe (même texte sur le serveur et hors ligne). */
export const viewsTrackedText = (name: string, updated: number, failed: number) =>
  `Vues relevées par ${name} : ${updated} clip${updated > 1 ? "s" : ""} mis à jour${failed ? `, ${failed} en erreur` : ""}.`;

/** Empreinte stable d'un texte dans [0, 1[ (FNV-1a sur 32 bits) : même tirage sur le serveur et hors ligne. */
function unitHash(s: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0) / 0x1_0000_0000;
}

/**
 * Profil de croissance simulé d'un clip, tiré de son identifiant : audience de base (clip encore sans vues), constante
 * de temps en heures (vitesse à laquelle la croissance ralentit) et taux de likes (3 à 8 % des vues).
 */
export function simulatedProfile(id: string) {
  return { reach: 3000 + Math.round(unitHash(`${id}:reach`) * 57_000), tau: 24 + unitHash(`${id}:tau`) * 48, likeRate: 0.03 + unitHash(`${id}:likes`) * 0.05 };
}
/** Part de l'audience finale atteinte à un âge donné (heures) : 1 − e^(−âge/τ), rapide au début puis de plus en plus lente. */
const reached = (ageHours: number, tau: number) => 1 - Math.exp(-Math.max(0, ageHours) / tau);

/**
 * Vues et likes d'un clip en mode simulé (plateforme sans clé d'API, version autonome) : croissance plausible et
 * déterministe, tirée de son identifiant et de son âge (heures depuis l'envoi). Le dernier relevé (`views` à
 * `lastAgeHours`, ou 6 heures plus tôt s'il n'y en a jamais eu) fixe l'audience finale de la courbe ; un clip sans vues
 * suit l'audience de base de son profil. Les vues ne baissent jamais ; les likes suivent leur taux (ceux qui étaient
 * inconnus sont estimés sur toutes les vues).
 */
export function simulatedStats(id: string, ageHours: number, last: { views: number; likes: number | null; lastAgeHours: number | null }) {
  const { reach, tau, likeRate } = simulatedProfile(id);
  const t0 = Math.max(1, last.lastAgeHours ?? ageHours - 6), t1 = Math.max(t0, ageHours);
  // Audience finale : celle que donne le dernier relevé sur la courbe, bornée (une saisie très tôt ne fait pas exploser la suite).
  const total = last.views > 0 ? Math.min(last.views / reached(t0, tau), Math.max(reach, last.views * 3)) : reach;
  // Variation de ±15 % d'un relevé à l'autre, elle aussi tirée de l'identifiant et de l'âge.
  const jitter = 0.85 + unitHash(`${id}:${Math.floor(t1)}`) * 0.3;
  const gained = last.views > 0 ? Math.round(total * (reached(t1, tau) - reached(t0, tau)) * jitter) : Math.round(total * reached(t1, tau) * jitter);
  const views = last.views + Math.max(0, gained);
  const likes = last.likes === null ? Math.round(views * likeRate) : last.likes + Math.round(Math.max(0, gained) * likeRate);
  return { views, likes };
}

/** Premier relevé possible d'un clip des données d'exemple : une heure après son envoi. */
const FIRST_READING_MS = 3_600_000;

/** Vues à l'instant `at` sur la courbe simulée qui atteint `views` à `endAt` ; pic : 2 % des vues finales par jour (à l'heure près). */
function simulatedViewsAt(id: string, createdAt: number, endAt: number, views: number, spike: boolean | undefined, at: number) {
  const { tau } = simulatedProfile(id), age = (t: number) => (t - createdAt) / 3_600_000;
  return spike ? Math.round((views * 0.02 * age(at)) / 24) : Math.round((views * reached(age(at), tau)) / reached(age(endAt), tau));
}

/**
 * Historique simulé d'un clip jusqu'à un relevé connu (`views` à `endAt`, en ms) : un relevé par jour UTC (à 22 h, le
 * dernier à `endAt`) sur la courbe du mode simulé, likes au taux de son profil ou à `likeRate`. `spike` : vues faibles
 * et régulières (2 % par jour) puis un pic au dernier relevé, à la place de la courbe. Sert aux données d'exemple (serveur et version autonome).
 */
export function simulatedHistory(id: string, createdAt: number, endAt: number, views: number, opts: { likeRate?: number; spike?: boolean } = {}) {
  const rate = opts.likeRate ?? simulatedProfile(id).likeRate;
  const times: number[] = [];
  for (let d = utcDay(createdAt), end = utcDay(endAt); d <= end; d = utcDay(Date.parse(`${d}T12:00:00Z`) + DAY_MS)) {
    const at = d === end ? endAt : Date.parse(`${d}T22:00:00Z`);
    if (at >= createdAt + FIRST_READING_MS) times.push(at);
  }
  return times.map((at, i): ViewPoint & { at: number } => {
    const v = i === times.length - 1 ? views : simulatedViewsAt(id, createdAt, endAt, views, opts.spike, at);
    return { day: utcDay(at), at, views: v, likes: Math.round(v * rate) };
  });
}

/**
 * Vues au premier relevé d'un clip des données d'exemple (publications.first_views) : une heure après son envoi, sur la
 * courbe de simulatedHistory (relevé ensuite remplacé dans l'historique par le relevé du jour, comme sur le serveur) ;
 * null si le clip n'a aucun relevé.
 */
export function simulatedFirstViews(id: string, createdAt: number, endAt: number, views: number, opts: { spike?: boolean } = {}) {
  const at = createdAt + FIRST_READING_MS;
  return endAt < at ? null : Math.min(views, simulatedViewsAt(id, createdAt, endAt, views, opts.spike, at));
}

// ---------- Messagerie par campagne (clipper ↔ agence, ou équipe ClipBoost) ----------

/** Statuts d'une campagne sur lesquels un clipper peut poser une question (rejointe ou non). */
export const ASKABLE_STATUSES = ["Active", "En pause"] as const;
/** Anti-spam : au plus MESSAGE_LIMIT messages envoyés par un utilisateur sur MESSAGE_WINDOW_MS (10 minutes). */
export const MESSAGE_LIMIT = 30, MESSAGE_WINDOW_MS = 10 * 60_000;
/** Longueur maximale de l'extrait d'un message repris dans une notification. */
export const EXCERPT_MAX = 60;

/** Identifiant d'une conversation dans l'app et ses liens : « <campagne>~<clipper> » (les identifiants n'ont pas de « ~ »). */
export const threadKey = (campaignId: string, clipperId: string) => `${campaignId}~${clipperId}`;

/**
 * Campagne de ClipBoost (créée par l'équipe : sans propriétaire, ou propriétaire administrateur) : ce sont les admins
 * qui répondent aux clippers, et non une agence.
 */
export const isTeamCampaign = (ownerId: string | null, ownerRole: string | null | undefined) => !ownerId || ownerRole === "admin";

/** Extrait d'un message pour une notification : une ligne, coupé à EXCERPT_MAX caractères sur un espace, avec « … ». */
export function messageExcerpt(body: string) {
  const line = body.replace(/\s+/g, " ").trim();
  if (line.length <= EXCERPT_MAX) return line;
  const cut = line.slice(0, EXCERPT_MAX), space = cut.lastIndexOf(" ");
  return `${(space > EXCERPT_MAX / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.!?…-]+$/, "")}…`;
}

/**
 * Notification de l'agence (ou des admins) à chaque message d'un clipper : « Nouvelle question » quand il ouvre la
 * conversation ou relance après une réponse, « Nouveau message » quand il complète sa question. Même texte sur le
 * serveur, hors ligne et dans les données d'exemple (traduit par l'interface, web/src/i18n/<langue>/server.js).
 */
export const clipperMessageText = (clipper: string, campaign: string, body: string, question: boolean) =>
  `${question ? "Nouvelle question" : "Nouveau message"} de ${clipper} sur « ${campaign} » : « ${messageExcerpt(body)} »`;

/** Notification du clipper à chaque réponse : de l'agence (son nom), ou de l'équipe pour une campagne de ClipBoost. */
export const replyText = (agency: string | null, campaign: string, body: string) =>
  agency ? `Réponse de ${agency} sur « ${campaign} » : « ${messageExcerpt(body)} »` : `L'équipe ${BRAND_NAME} a répondu sur « ${campaign} » : « ${messageExcerpt(body)} »`;

/** Message tel que stocké (dates en millisecondes), pour messageThreads. */
export type MessageRow = { id: string; campaignId: string; clipperId: string; senderId: string; body: string; createdAt: number; readAt: number | null };

/**
 * Conversations envoyées à l'interface (GET /api/state), de la plus récente à la plus ancienne : messages dans l'ordre,
 * unread : messages de l'autre côté pas encore lus par le lecteur (clipper ou non), awaiting : le dernier message vient du
 * clipper (une réponse est attendue). Même forme sur le serveur et hors ligne.
 */
export function messageThreads(rows: MessageRow[], readerIsClipper: boolean) {
  const sorted = rows.slice().sort((a, b) => a.createdAt - b.createdAt);
  const threads = new Map<string, { id: string; campaignId: string; clipperId: string; unread: number; awaiting: boolean; lastAt: string; messages: { id: string; senderId: string; fromClipper: boolean; body: string; at: string; read: boolean }[] }>();
  for (const m of sorted) {
    const key = threadKey(m.campaignId, m.clipperId), fromClipper = m.senderId === m.clipperId, read = m.readAt !== null;
    let t = threads.get(key);
    if (!t) threads.set(key, (t = { id: key, campaignId: m.campaignId, clipperId: m.clipperId, unread: 0, awaiting: false, lastAt: "", messages: [] }));
    t.messages.push({ id: m.id, senderId: m.senderId, fromClipper, body: m.body, at: new Date(m.createdAt).toISOString(), read });
    if (!read && fromClipper !== readerIsClipper) t.unread++;
    t.awaiting = fromClipper;
    t.lastAt = new Date(m.createdAt).toISOString();
  }
  return [...threads.values()].sort((a, b) => b.lastAt.localeCompare(a.lastAt) || a.id.localeCompare(b.id));
}

// ---------- Classement hebdomadaire des clippers (vues validées) et primes du top 10 ----------

/** Heure d'Alger (Africa/Algiers) : UTC+1 toute l'année, sans heure d'été. Les semaines du classement suivent cette heure. */
export const ALGIERS_OFFSET_MS = 3_600_000;
const WEEK_MS = 7 * DAY_MS;
/** Rangs primés (top 10 : une prime par rang, réglage weeklyPrizes) et semaines rattrapées au plus par une clôture en retard. */
export const PRIZE_RANKS = 10, CATCH_UP_WEEKS = 8;

/** Début de la semaine (ms) qui contient `at` : lundi 00:00, heure d'Alger (dimanche 23:00 UTC). */
export function weekStart(at: number) {
  const local = at + ALGIERS_OFFSET_MS, midnight = local - (((local % DAY_MS) + DAY_MS) % DAY_MS);
  return midnight - ((new Date(midnight).getUTCDay() + 6) % 7) * DAY_MS - ALGIERS_OFFSET_MS;
}

/** Clé ISO de la semaine qui contient `at`, heure d'Alger : « 2026-W43 » (année ISO : celle du jeudi de la semaine). */
export function weekKey(at: number) {
  const thursday = new Date(weekStart(at) + ALGIERS_OFFSET_MS + 3 * DAY_MS), year = thursday.getUTCFullYear();
  return `${year}-W${String(Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / WEEK_MS) + 1).padStart(2, "0")}`;
}

/** Bornes d'une semaine « 2026-W43 » en ms : début (lundi 00:00 à Alger) et fin exclue (lundi suivant) ; null si la clé n'existe pas. */
export function weekBounds(key: string) {
  const m = /^(\d{4})-W(\d{2})$/.exec(key);
  if (!m) return null;
  const jan4 = Date.UTC(+m[1], 0, 4), start = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY_MS + (+m[2] - 1) * WEEK_MS - ALGIERS_OFFSET_MS;
  // Semaine 0, ou semaine 53 d'une année qui n'en a que 52.
  return +m[2] >= 1 && weekKey(start) === key ? { start, end: start + WEEK_MS } : null;
}

/** Numéro de la semaine d'une clé (« 2026-W43 » → 43), cité dans les libellés et les notifications. */
export const weekNumber = (key: string) => Number(key.slice(6));

/**
 * Semaines terminées à clôturer à l'instant `now` : celles qui suivent la dernière semaine clôturée (`lastClosed`),
 * jusqu'à la semaine écoulée ; sans clôture précédente (premier lancement), la semaine écoulée seule. Une tâche arrêtée
 * longtemps ne rattrape que les CATCH_UP_WEEKS dernières semaines.
 */
export function weeksToClose(lastClosed: string | null, now: number) {
  const last = weekKey(weekStart(now) - 1), from = lastClosed ? weekBounds(lastClosed) : null;
  if (!from) return [last];
  const out: string[] = [];
  for (let at = from.end; at < weekStart(now); at += WEEK_MS) out.push(weekKey(at));
  return out.slice(-CATCH_UP_WEEKS);
}

/**
 * Un relevé fait après le début d'une semaine ne remplace pas le relevé du même jour UTC fait avant (dimanche entre
 * 23:00 et minuit UTC) : la semaine terminée garde son dernier relevé, la suivante part du même (aucune vue comptée deux fois).
 */
export const keepsWeekReading = (previousAt: number, now: number) => previousAt < weekStart(now) && weekStart(now) <= now;

/** Relevé d'un clip (view_snapshots : vues et heure du relevé, ms) pour le calcul des vues d'une semaine. */
export type WeekReading = { publicationId: string; views: number; at: number };

/**
 * Vues gagnées par chaque clip pendant la semaine [start, end[ : vues du dernier relevé avant la fin, moins celles de sa
 * référence. Référence : le dernier relevé avant le début ; sans relevé avant (clip relevé pour la première fois pendant
 * la semaine), ses vues au premier relevé (`firstViews`, publications.first_views), à défaut le plus ancien des relevés
 * fournis. Les vues que la vidéo avait déjà à sa soumission, et celles gagnées avant son premier relevé, ne comptent donc
 * jamais. Clip sans relevé dans la semaine : 0 ; jamais de gain négatif (vues corrigées à la baisse par la plateforme).
 */
export function weekGains(readings: WeekReading[], start: number, end: number, firstViews: ReadonlyMap<string, number> = new Map()) {
  const before = new Map<string, WeekReading>(), last = new Map<string, WeekReading>(), oldest = new Map<string, WeekReading>();
  for (const r of readings) {
    if (r.at < start && (before.get(r.publicationId)?.at ?? -Infinity) < r.at) before.set(r.publicationId, r);
    if (r.at < end && (last.get(r.publicationId)?.at ?? -Infinity) < r.at) last.set(r.publicationId, r);
    if ((oldest.get(r.publicationId)?.at ?? Infinity) > r.at) oldest.set(r.publicationId, r);
  }
  const gains = new Map<string, number>();
  for (const [id, r] of last) gains.set(id, Math.max(0, r.views - (before.get(id)?.views ?? firstViews.get(id) ?? oldest.get(id)!.views)));
  return gains;
}

/** Vues au premier relevé des clips qui en ont un (publications.first_views), pour weekGains. */
export const firstViewsOf = (clips: { id: string; firstViews: number | null }[]) =>
  new Map(clips.flatMap((c) => (c.firstViews === null ? [] : [[c.id, c.firstViews] as const])));

/** Ligne du classement : rang (à partir de 1), clipper, vues validées de la semaine, prime de son rang (0 au-delà du 10e). */
export type RankRow = { rank: number; userId: string; views: number; prize: number };

/**
 * Classement d'une semaine : vues gagnées (weekGains) par les clips « Validée » de chaque clipper, additionnées. Les
 * clippers suspendus et ceux sans vue ne sont pas classés. Ex æquo : le plus de vues d'abord, puis l'inscription la plus
 * ancienne. Les PRIZE_RANKS premiers reçoivent la prime de leur rang (`prizes`, réglage weeklyPrizes).
 */
export function weeklyRanking(clips: { id: string; userId: string; status: string }[], gains: Map<string, number>, clippers: { id: string; createdAt: number; status: string }[], prizes: number[]): RankRow[] {
  const total = new Map<string, number>();
  for (const c of clips) if (c.status === "Validée" && gains.get(c.id)) total.set(c.userId, (total.get(c.userId) ?? 0) + gains.get(c.id)!);
  return clippers.filter((u) => u.status !== "Suspendu" && (total.get(u.id) ?? 0) > 0)
    .sort((a, b) => total.get(b.id)! - total.get(a.id)! || a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    .map((u, i) => ({ rank: i + 1, userId: u.id, views: total.get(u.id)!, prize: i < PRIZE_RANKS ? Math.max(0, Math.floor(prizes[i] ?? 0)) : 0 }));
}

/** Rang abrégé des textes du serveur : « 1er », « 2e »… (traduit par l'interface). */
export const rankText = (rank: number) => (rank === 1 ? "1er" : `${rank}e`);
const amountText = (n: number) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} DA`;
/** Libellé de la transaction d'une prime (même texte sur le serveur, hors ligne et dans les données d'exemple). */
export const prizeLabel = (week: string, rank: number) => `Prime classement · semaine ${weekNumber(week)} (${rankText(rank)})`;
/** Notification du gagnant d'une prime. */
export const prizeNotice = (week: string, rank: number, amount: number) => `Vous êtes ${rankText(rank)} du classement de la semaine ${weekNumber(week)} : +${amountText(amount)}`;
/** Ligne du journal d'activité à la clôture d'une semaine. */
export const weekClosedText = (week: string, winners: number, paid: number) =>
  `Classement de la semaine ${weekNumber(week)} clôturé : ${winners ? `${winners} prime${winners > 1 ? "s" : ""} versée${winners > 1 ? "s" : ""} (${amountText(paid)})` : "aucune prime versée"}.`;

// ---------- Parrainage ----------

/** Longueur des codes de parrainage tirés au hasard (mêmes signes que les codes « CB-XXXX », sans signe ambigu). */
export const REFERRAL_CODE_LENGTH = 8;

/** Code de parrainage d'un clipper tiré de 8 octets aléatoires (node:crypto sur le serveur, Web Crypto hors ligne). */
export const referralCode = (bytes: ArrayLike<number>) => Array.from({ length: REFERRAL_CODE_LENGTH }, (_, i) => SOCIAL_CODE_ALPHABET[bytes[i] % 32]).join("");

/**
 * Code reçu dans un lien (« ?ref= ») ou un formulaire, en majuscules et sans espaces ; null s'il ne peut pas être un code
 * (4 à 16 lettres ou chiffres : codes tirés au hasard, et codes des comptes inscrits avant le parrainage, en hexadécimal).
 */
export function normalizeReferralCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z0-9]{4,16}$/.test(code) ? code : null;
}

/** Prénom affiché aux visiteurs d'un lien de parrainage (« Invité par Yacine ») : le premier mot du nom, rien d'autre. */
export const referralFirstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";

/**
 * Boîte mail d'une adresse, pour reconnaître deux comptes d'une même personne : en minuscules, sans la sous-adresse
 * « +étiquette » (acceptée par la plupart des messageries) ; pour Gmail, sans les points, que Gmail ignore
 * (googlemail.com est gmail.com). « Y.acine+2@Gmail.com » et « yacine@gmail.com » sont la même boîte.
 */
export function mailboxKey(email: string) {
  const value = email.trim().toLowerCase(), at = value.lastIndexOf("@");
  if (at < 0) return value;
  let local = value.slice(0, at).split("+")[0], domain = value.slice(at + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") local = local.replace(/\./g, "");
  return `${local}@${domain}`;
}

/**
 * Parrain retenu à l'inscription d'un clipper : un clipper actif, autre que le compte inscrit, et qui n'a pas la même
 * boîte mail (mailboxKey : un second compte de la même personne). Sinon null : un code inconnu ou refusé n'empêche
 * jamais l'inscription, il est simplement ignoré.
 */
export function acceptedReferrer<U extends { id: string; role: string; status: string; email: string }>(referrer: U | null | undefined, signup: { id: string; role: string; email: string }): U | null {
  if (!referrer || signup.role !== "clipper" || referrer.role !== "clipper" || referrer.status !== "Actif" || referrer.id === signup.id) return null;
  if (mailboxKey(referrer.email) === mailboxKey(signup.email)) return null;
  return referrer;
}

/** Compte de retrait comparé sans espaces, tirets ni points, et sans tenir compte des majuscules (« 0021234567 clé 89 »). */
export const payoutKey = (account: string | null | undefined) => (account ?? "").toLowerCase().replace(/[\s.\-_/]+/g, "");

/** Raison d'une prime de parrainage non versée (referralDecision). */
export type ReferralRefusal = "suspended" | "referee-suspended" | "closing" | "same-account" | "same-email" | "risky-clips";

/**
 * Prime de parrainage due au premier retrait validé d'un filleul : « pay » (la prime est versée), sinon la raison du
 * refus : parrain suspendu (« suspended ») ou filleul suspendu (« referee-suspended ») ; premier retrait du filleul qui est
 * un retrait de clôture sous le minimum (« closing », lib/server/deletion.ts : sinon un compte à peine utilisé, qui
 * demande sa suppression, ferait payer la prime à son parrain) ; même personne probable, quand le
 * filleul et son parrain ont un compte de retrait en commun (« same-account », payoutKey : comptes de leur profil et de
 * leurs demandes de retrait, payoutAccounts) ou la même boîte mail (« same-email », mailboxKey) ; filleul dont des clips
 * validés sont à risque élevé (`riskyClips` de withdrawalRisks : vues suspectes, « risky-clips »), même si l'équipe a
 * accepté ce risque pour payer le retrait. Les cas sans prime du tout (pas de parrain, retrait qui n'est pas le premier,
 * prime déjà traitée) sont écartés avant.
 */
export function referralDecision(
  referrer: { status: string; payoutAccounts: (string | null)[]; email: string },
  referee: { status: string; payoutAccounts: (string | null)[]; email: string; riskyClips: number; closing?: boolean },
): "pay" | ReferralRefusal {
  if (referrer.status !== "Actif") return "suspended";
  if (referee.status !== "Actif") return "referee-suspended";
  if (referee.closing) return "closing";
  const theirs = new Set(referrer.payoutAccounts.map(payoutKey).filter(Boolean));
  if (referee.payoutAccounts.some((a) => theirs.has(payoutKey(a)))) return "same-account";
  if (mailboxKey(referee.email) === mailboxKey(referrer.email)) return "same-email";
  if (referee.riskyClips > 0) return "risky-clips";
  return "pay";
}

/** Libellé du gain versé au parrain (même texte sur le serveur, hors ligne et dans les données d'exemple). */
export const referralLabel = (refereeName: string) => `Parrainage · premier retrait de ${refereeName}`;
/** Notification du parrain. */
export const referralNotice = (refereeName: string, amount: number) => `${refereeName} a fait son premier retrait : +${amountText(amount)} de parrainage`;
/** Lignes du journal d'activité : prime versée, ou refusée avec sa raison. */
export const referralPaidText = (referrerName: string, refereeName: string, amount: number) => `Prime de parrainage de ${amountText(amount)} versée à ${referrerName} (premier retrait de ${refereeName}).`;
export const referralRefusedText = (referrerName: string, refereeName: string, reason: ReferralRefusal) => ({
  suspended: `Prime de parrainage non versée : ${referrerName}, parrain de ${refereeName}, est suspendu.`,
  "referee-suspended": `Prime de parrainage non versée : ${refereeName}, filleul de ${referrerName}, est suspendu.`,
  closing: `Prime de parrainage non versée : le premier retrait de ${refereeName}, filleul de ${referrerName}, est un retrait de clôture sous le minimum.`,
  "same-account": `Prime de parrainage non versée : ${refereeName} retire vers le même compte que son parrain ${referrerName}.`,
  "same-email": `Prime de parrainage non versée : ${refereeName} utilise la même boîte mail que son parrain ${referrerName}.`,
  "risky-clips": `Prime de parrainage non versée : ${refereeName}, filleul de ${referrerName}, a des clips validés à risque élevé.`,
})[reason];
