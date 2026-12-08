// Accès aux API officielles des plateformes (TikTok, Instagram, YouTube, Facebook), sans SDK : fetch et JSON.
// Identifiants dans les variables d'environnement (voir .env.example). Une plateforme sans ses identifiants est :
// - en développement (`next dev`) et dans les tests : en « mode simulé », l'appel n'a pas lieu et le service fait comme
//   s'il avait réussi (démonstration) ;
// - partout ailleurs, production comprise : non configurée, chaque appel lève PlatformNotConfigured (aucune vérification
//   accordée, aucune vue inventée). Aucune variable ne permet d'activer la simulation en production (simulation.ts).
// Utilisé par la vérification des comptes sociaux (services/social.ts : fetchProfileBio), le contrôle de propriété des clips
// à leur envoi (services/ownership.ts : fetchVideoInfo, fetchAccountId) et le relevé automatique des vues
// (services/tracking.ts : fetchClipStats) ; les clients (Graph API de Meta, requête avec délai) sont communs.
// Seules les API officielles sont appelées, avec les droits de l'application : rien n'est lu en contournant une plateforme.
// TikTok n'a aucune API branchée (voir PLATFORM_ENV) ; l'API de Facebook ne donne pas les vues des clips (STATS_WITHOUT_API).
import { BRAND_NAME } from "../brand";
import { videoIdOf, type VideoFacts } from "./rules";
import { simulationAllowed } from "./simulation";

const TIMEOUT_MS = 10_000;
// Version de la Graph API de Meta : v24.0, disponible jusqu'au 18 février 2028 (calendrier des versions de Meta). Passé ce
// délai, Meta répond avec la plus ancienne version encore disponible : la monter avant, après lecture de ses changements.
const GRAPH = "https://graph.facebook.com/v24.0";

const env = (key: string) => process.env[key]?.trim() ?? "";

/**
 * Variables nécessaires à chaque plateforme : toutes définies, appels réels ; sinon mode simulé (développement) ou refus.
 * TikTok : aucune API branchée, donc aucune variable (audit final, C1). Sa seule API lisible sans le compte du clipper,
 * l'API Research, est réservée par TikTok à des chercheurs indépendants de tout intérêt commercial : elle a été retirée.
 * Jusqu'à ce que le clipper relie lui-même son compte TikTok (Login Kit, docs/tiktok-connexion-clipper.md), TikTok est
 * simulé en développement et dans les tests, et refusé ailleurs, comme une plateforme sans clés.
 */
export const PLATFORM_ENV: Record<string, string[]> = {
  TikTok: [],
  Instagram: ["INSTAGRAM_ACCESS_TOKEN", "INSTAGRAM_BUSINESS_ID"],
  YouTube: ["YOUTUBE_API_KEY"],
  Facebook: ["FACEBOOK_ACCESS_TOKEN"],
};

export const platformConfigured = (platform: string) => {
  const keys = PLATFORM_ENV[platform] ?? [];
  return keys.length > 0 && keys.every((k) => env(k) !== "");
};

/** Plateformes sans toutes leurs clés d'API (TikTok compris) : simulées en développement et dans les tests, refusées ailleurs. */
export const platformsWithoutKeys = () => Object.keys(PLATFORM_ENV).filter((p) => !platformConfigured(p));
/** Plateformes sans API branchée (TikTok) : aucune clé ne peut les activer. */
export const platformsWithoutApi = () => Object.keys(PLATFORM_ENV).filter((p) => PLATFORM_ENV[p].length === 0);
/** Ce qui manque à une plateforme pour être interrogée : ses variables, ou une API (TikTok). */
const missing = (platform: string) => (PLATFORM_ENV[platform]?.length ? `${PLATFORM_ENV[platform].join(", ")} absent(s)` : "aucune API branchée");

/**
 * Plateformes branchées dont l'API ne donne pas les vues des clips : Facebook. Le nœud vidéo de la Graph API n'a pas de
 * champ de vues ; elles ne se lisent que dans les statistiques de la vidéo (video_insights), avec un jeton de la page qui
 * l'a publiée, que le clipper n'a aujourd'hui aucun moyen de donner (connexion de sa page non développée). Avec leurs
 * clés, leurs comptes sont vérifiés et la propriété de leurs clips contrôlée, mais leurs vues sont relevées à la main par
 * l'équipe (« Relever les vues » d'un clip) ; sans clés, elles sont simulées en développement et refusées ailleurs.
 */
export const STATS_WITHOUT_API = ["Facebook"];
/** Plateformes avec leurs clés dont les vues ne sont pas relevées automatiquement (montré dans la modération). */
export const platformsWithoutStats = () => STATS_WITHOUT_API.filter(platformConfigured);

/** Échec d'un appel à une plateforme (réseau, délai, quota, identifiants refusés…) ; le détail va dans les journaux. */
export class PlatformError extends Error {}

/** Plateforme sans ses clés d'API hors développement : rien n'est appelé, rien n'est accordé. */
export class PlatformNotConfigured extends PlatformError {
  constructor(public platform: string) {
    super(`${platform} : ${missing(platform)}, appel refusé (mode simulé interdit hors développement)`);
  }
}

/**
 * Vues d'un clip d'une plateforme dont l'API ne les donne pas (STATS_WITHOUT_API), clés présentes : rien n'est appelé,
 * aucune vue n'est inventée. Le relevé la compte comme une plateforme non configurée (`unconfigured`), sans erreur suivie.
 */
export class StatsUnavailable extends PlatformNotConfigured {
  constructor(platform: string) {
    super(platform);
    this.message = `${platform} : l'API ne donne pas les vues des clips, relevé à faire à la main par l'équipe`;
  }
}

// Une plateforme non configurée hors développement est signalée une fois dans les journaux du serveur.
const warned = new Set<string>();
/**
 * Sans clés : mode simulé (renvoie true) en développement et dans les tests ; ailleurs, PlatformNotConfigured est levée
 * (signalée une fois par plateforme dans les journaux).
 */
function simulateOrRefuse(platform: string): true {
  if (simulationAllowed()) return true;
  if (!warned.has(platform)) {
    warned.add(platform);
    console.error(`[${BRAND_NAME}] ${platform} : ${missing(platform)}. Vérifications et relevés refusés.`);
  }
  throw new PlatformNotConfigured(platform);
}

type JsonReply = { ok: boolean; status: number; data: unknown };

/** Valeur au bout d'un chemin dans un corps JSON (forme propre à chaque API), undefined si un maillon manque. */
export const dig = (value: unknown, ...path: (string | number)[]): unknown =>
  path.reduce<unknown>((o, k) => (o !== null && typeof o === "object" ? (o as Record<string | number, unknown>)[k] : undefined), value);

/**
 * Requête avec délai maximal ; une réponse en erreur garde son corps JSON (codes d'erreur de la plateforme).
 * Le message d'une erreur réseau ne cite que l'hôte : l'adresse peut contenir une clé ou un jeton.
 */
export async function requestJson(url: string, init: RequestInit = {}): Promise<JsonReply> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    throw new PlatformError(`${new URL(url).host} : ${(err as Error).message}`);
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // Corps vide ou non JSON.
  }
  return { ok: res.ok, status: res.status, data };
}

/** Appel GET à la Graph API de Meta (Instagram, Facebook) avec le jeton d'accès donné. */
export const graphGet = (path: string, params: Record<string, string>, token: string) =>
  requestJson(`${GRAPH}/${path}?${new URLSearchParams({ ...params, access_token: token })}`);

/**
 * Bio d'un compte : simulée (pas d'identifiants), lue, ou compte introuvable (inexistant, privé, non professionnel…).
 * Lue, avec l'identifiant stable du compte quand la plateforme en donne un (chaîne YouTube, page Facebook), gardé pour
 * reconnaître l'auteur des vidéos (social_accounts.external_id).
 */
export type BioResult = { status: "simulated" } | { status: "found"; bio: string; externalId?: string | null } | { status: "not_found" };

const failed = (platform: string, reply: JsonReply) =>
  new PlatformError(`${platform} : ${reply.status} ${String(dig(reply.data, "error", "message") ?? dig(reply.data, "error", "code") ?? "")}`.trim());
const idText = (v: unknown) => (typeof v === "string" && v !== "" ? v : null);
// Erreurs Graph API d'un compte Instagram introuvable par la Business Discovery : inconnu, ou personnel (seuls les comptes
// professionnels, créateur ou entreprise, sont visibles).
const igUnknown = (reply: JsonReply) => dig(reply.data, "error", "code") === 110 || dig(reply.data, "error", "error_subcode") === 2207013;
// Erreurs Graph API d'une page ou d'une vidéo Facebook introuvable : 803 (nom de page inconnu), 100/33 (objet inexistant ou
// inaccessible).
const fbUnknown = (reply: JsonReply) => {
  const code = dig(reply.data, "error", "code");
  return code === 803 || (code === 100 && dig(reply.data, "error", "error_subcode") === 33);
};

/**
 * Bio publique d'un compte (`handle` normalisé, sans « @ ») par l'API officielle de sa plateforme :
 * - YouTube : description de la chaîne (Data API v3, channels?forHandle=@…, clé YOUTUBE_API_KEY) ;
 * - Instagram : biographie d'un compte professionnel (Business Discovery de la Graph API, via le compte INSTAGRAM_BUSINESS_ID) ;
 * - Facebook : champs « about » et « description » d'une page (Graph API) ;
 * - TikTok : aucune API branchée (voir PLATFORM_ENV) : simulée en développement et dans les tests, refusée ailleurs.
 * Lève PlatformError si l'API ne répond pas ou refuse la requête, PlatformNotConfigured si la plateforme n'a pas ses clés
 * hors développement ; { status: "simulated" } seulement en développement et dans les tests.
 */
export async function fetchProfileBio(platform: string, handle: string): Promise<BioResult> {
  if (!platformConfigured(platform) && simulateOrRefuse(platform)) return { status: "simulated" };
  if (platform === "YouTube") {
    const reply = await requestJson(`https://www.googleapis.com/youtube/v3/channels?${new URLSearchParams({ part: "snippet", forHandle: `@${handle}`, key: env("YOUTUBE_API_KEY") })}`);
    if (!reply.ok) throw failed(platform, reply);
    const item = dig(reply.data, "items", 0);
    return item ? { status: "found", bio: String(dig(item, "snippet", "description") ?? ""), externalId: idText(dig(item, "id")) } : { status: "not_found" };
  }
  if (platform === "Instagram") {
    const reply = await graphGet(env("INSTAGRAM_BUSINESS_ID"), { fields: `business_discovery.username(${handle}){biography}` }, env("INSTAGRAM_ACCESS_TOKEN"));
    if (reply.ok) return { status: "found", bio: String(dig(reply.data, "business_discovery", "biography") ?? "") };
    if (igUnknown(reply)) return { status: "not_found" };
    throw failed(platform, reply);
  }
  if (platform === "Facebook") {
    const reply = await graphGet(encodeURIComponent(handle), { fields: "id,about,description" }, env("FACEBOOK_ACCESS_TOKEN"));
    if (reply.ok) return { status: "found", bio: [dig(reply.data, "about"), dig(reply.data, "description")].filter(Boolean).join("\n"), externalId: idText(dig(reply.data, "id")) };
    if (fbUnknown(reply)) return { status: "not_found" };
    throw failed(platform, reply);
  }
  throw new PlatformError(`Plateforme inconnue : ${platform}`);
}

// ---------- Statistiques d'un clip (relevé automatique des vues) ----------

/** Statistiques d'un clip : simulées (pas d'identifiants), lues (likes null s'ils sont masqués), ou introuvables. */
export type StatsResult = { status: "simulated" } | { status: "found"; views: number; likes: number | null } | { status: "not_found" };

// Identifiant de la vidéo dans le lien d'un clip : règle partagée avec le contrôle des doublons (lib/server/rules.ts).
export { videoIdOf };

const count = (v: unknown) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.floor(Number(v))));
/** Statistiques lues dans une réponse (vues et likes sous les noms de champ de l'API) : sans vues, le clip est introuvable. */
const statsOf = (source: unknown, viewsField: string, likesField: string): StatsResult => {
  const views = count(dig(source, viewsField));
  return views === null ? { status: "not_found" } : { status: "found", views, likes: count(dig(source, likesField)) };
};

/** Vidéos lues au plus par appel à videos.list de l'API YouTube Data : une unité de quota pour l'appel, quel que soit leur nombre. */
export const YOUTUBE_IDS_PER_CALL = 50;
/** Plateformes dont plusieurs clips se lisent en un appel (fetchClipsStats) : YouTube par paquets, Instagram par compte. */
export const STATS_GROUPED = ["YouTube", "Instagram"];

/**
 * Vues et likes d'un clip par l'API officielle de sa plateforme (`url` : le lien soumis par le clipper) :
 * - YouTube : videos?part=statistics (viewCount, likeCount ; likeCount absent si les likes sont masqués) ;
 * - TikTok : aucune API branchée (voir PLATFORM_ENV) : simulées en développement et dans les tests, refusées ailleurs ;
 * - Instagram : Business Discovery du compte vérifié du clipper (`handle`), ses 50 dernières publications, retrouvée par
 *   son code (like_count, view_count : compte professionnel seulement ; sans view_count, le clip est introuvable) ;
 * - Facebook : aucun appel, l'API ne donne pas les vues (STATS_WITHOUT_API) : StatsUnavailable avec ses clés.
 * Lève PlatformError si l'API ne répond pas ou refuse la requête, PlatformNotConfigured si la plateforme n'a pas ses
 * clés hors développement, StatsUnavailable si son API ne donne pas les vues ; { status: "not_found" } si la vidéo n'est
 * pas trouvée ou si l'API ne donne pas ses vues ; { status: "simulated" } seulement en développement et dans les tests.
 */
export async function fetchClipStats(platform: string, url: string, opts: { handle?: string | null } = {}): Promise<StatsResult> {
  return (await fetchClipsStats(platform, [url], opts))[0];
}

/**
 * Vues et likes de plusieurs clips d'une même plateforme (`urls`, résultats dans le même ordre), en un seul appel à son
 * API : YouTube jusqu'à YOUTUBE_IDS_PER_CALL vidéos (videos?part=statistics&id=<id1>,<id2>,…) ; Instagram, les clips d'un
 * même compte (`handle`), retrouvés dans une seule Business Discovery de ses 50 dernières publications. Mêmes règles et
 * mêmes erreurs que fetchClipStats : une erreur de l'API vaut pour tous les clips de l'appel ; un lien sans identifiant de
 * vidéo, ou une vidéo absente de la réponse, est introuvable. Le relevé des vues groupe ainsi ses lectures
 * (services/tracking.ts) : moins d'appels, et 50 fois moins de quota YouTube qu'un appel par clip.
 */
export async function fetchClipsStats(platform: string, urls: string[], opts: { handle?: string | null } = {}): Promise<StatsResult[]> {
  if (!platformConfigured(platform) && simulateOrRefuse(platform)) return urls.map(() => ({ status: "simulated" }));
  if (STATS_WITHOUT_API.includes(platform)) throw new StatsUnavailable(platform);
  const ids = urls.map((url) => videoIdOf(platform, url));
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  const notFound = (): StatsResult[] => ids.map(() => ({ status: "not_found" }));
  if (platform === "YouTube") {
    if (wanted.length > YOUTUBE_IDS_PER_CALL) throw new PlatformError(`YouTube : ${wanted.length} vidéos demandées en un appel, ${YOUTUBE_IDS_PER_CALL} au plus`);
    if (!wanted.length) return notFound();
    const reply = await requestJson(`https://www.googleapis.com/youtube/v3/videos?${new URLSearchParams({ part: "statistics", id: wanted.join(","), key: env("YOUTUBE_API_KEY") })}`);
    if (!reply.ok) throw failed(platform, reply);
    const items = dig(reply.data, "items");
    const byId = new Map((Array.isArray(items) ? items : []).map((item) => [dig(item, "id"), dig(item, "statistics")]));
    return ids.map((id) => statsOf(id === null ? undefined : byId.get(id), "viewCount", "likeCount"));
  }
  if (platform === "Instagram") {
    if (!opts.handle || !wanted.length) return notFound();
    const reply = await graphGet(env("INSTAGRAM_BUSINESS_ID"), { fields: `business_discovery.username(${opts.handle}){media.limit(50){permalink,like_count,view_count}}` }, env("INSTAGRAM_ACCESS_TOKEN"));
    if (!reply.ok) {
      if (igUnknown(reply)) return notFound();
      throw failed(platform, reply);
    }
    return ids.map((id) => statsOf(id === null ? undefined : igPost(reply, id), "view_count", "like_count"));
  }
  throw new PlatformError(`Plateforme inconnue : ${platform}`);
}

// ---------- Vidéo d'un clip : auteur et date de publication (contrôle de propriété à l'envoi) ----------

/** Date d'une API (ISO 8601, « +0000 » de la Graph API compris) en millisecondes ; null si absente ou illisible. */
export function apiDate(value: unknown): number | null {
  if (typeof value !== "string" || !value) return null;
  const at = Date.parse(value.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return Number.isFinite(at) ? at : null;
}

/** Publication Instagram d'identifiant `id` parmi celles d'une réponse Business Discovery (retrouvée par son lien). */
function igPost(reply: JsonReply, id: string) {
  const media = dig(reply.data, "business_discovery", "media", "data");
  return Array.isArray(media) ? media.find((m) => videoIdOf("Instagram", String(dig(m, "permalink") ?? "")) === id) : undefined;
}

/**
 * Identifiant stable d'un compte, pour reconnaître l'auteur d'une vidéo : chaîne YouTube (channels?forHandle) ou page
 * Facebook (nœud de la page) ; null pour TikTok et Instagram, pour un compte introuvable, et en mode simulé. Sert aux
 * comptes vérifiés avant que fetchProfileBio le donne (migration 0013). Lève PlatformError ou PlatformNotConfigured comme
 * fetchProfileBio.
 */
export async function fetchAccountId(platform: string, handle: string): Promise<string | null> {
  if (platform !== "YouTube" && platform !== "Facebook") return null;
  if (!platformConfigured(platform) && simulateOrRefuse(platform)) return null;
  if (platform === "YouTube") {
    const reply = await requestJson(`https://www.googleapis.com/youtube/v3/channels?${new URLSearchParams({ part: "id", forHandle: `@${handle}`, key: env("YOUTUBE_API_KEY") })}`);
    if (!reply.ok) throw failed(platform, reply);
    return idText(dig(reply.data, "items", 0, "id"));
  }
  const reply = await graphGet(encodeURIComponent(handle), { fields: "id" }, env("FACEBOOK_ACCESS_TOKEN"));
  if (reply.ok) return idText(dig(reply.data, "id"));
  if (fbUnknown(reply)) return null;
  throw failed(platform, reply);
}

/**
 * Auteur et date de publication de la vidéo d'un clip (`url`), l'auteur comparé au compte vérifié du clipper (`account` :
 * son identifiant normalisé et, pour YouTube et Facebook, l'identifiant stable de sa chaîne ou de sa page) :
 * - YouTube : videos?part=snippet (channelId comparé à la chaîne du compte, publishedAt) ;
 * - Instagram : Business Discovery du compte vérifié, ses 50 dernières publications (une publication trouvée est la sienne ;
 *   timestamp) ; introuvable si elle est plus ancienne, ou si le compte n'est pas professionnel ;
 * - Facebook : nœud vidéo de la Graph API (from.id comparé à la page du compte, created_time) ;
 * - TikTok : { status: "unsupported" } hors développement, aucune API TikTok branchée (voir PLATFORM_ENV) ; la propriété
 *   est vérifiée par l'équipe.
 * Sans identifiant de chaîne ou de page connu, l'auteur n'est pas comparé (owner : null). Lève PlatformError si l'API ne
 * répond pas ou refuse la requête, PlatformNotConfigured si la plateforme n'a pas ses clés hors développement ;
 * { status: "simulated" } seulement en développement et dans les tests.
 */
export async function fetchVideoInfo(platform: string, url: string, account: { handle: string; externalId: string | null }): Promise<VideoFacts> {
  if (platform === "TikTok") return simulationAllowed() ? { status: "simulated" } : { status: "unsupported" };
  if (!platformConfigured(platform) && simulateOrRefuse(platform)) return { status: "simulated" };
  const id = videoIdOf(platform, url);
  if (!id) return { status: "not_found" };
  const owner = (author: unknown) => (account.externalId && idText(author) ? author === account.externalId : null);
  if (platform === "YouTube") {
    const reply = await requestJson(`https://www.googleapis.com/youtube/v3/videos?${new URLSearchParams({ part: "snippet", id, key: env("YOUTUBE_API_KEY") })}`);
    if (!reply.ok) throw failed(platform, reply);
    const snippet = dig(reply.data, "items", 0, "snippet");
    if (!snippet) return { status: "not_found" };
    return { status: "found", owner: owner(dig(snippet, "channelId")), publishedAt: apiDate(dig(snippet, "publishedAt")) };
  }
  if (platform === "Instagram") {
    const reply = await graphGet(env("INSTAGRAM_BUSINESS_ID"), { fields: `business_discovery.username(${account.handle}){media.limit(50){permalink,timestamp}}` }, env("INSTAGRAM_ACCESS_TOKEN"));
    if (!reply.ok) {
      if (igUnknown(reply)) return { status: "not_found" };
      throw failed(platform, reply);
    }
    const post = igPost(reply, id);
    return post ? { status: "found", owner: true, publishedAt: apiDate(dig(post, "timestamp")) } : { status: "not_found" };
  }
  if (platform === "Facebook") {
    const reply = await graphGet(id, { fields: "from,created_time" }, env("FACEBOOK_ACCESS_TOKEN"));
    if (!reply.ok) {
      if (fbUnknown(reply)) return { status: "not_found" };
      throw failed(platform, reply);
    }
    return { status: "found", owner: owner(dig(reply.data, "from", "id")), publishedAt: apiDate(dig(reply.data, "created_time")) };
  }
  throw new PlatformError(`Plateforme inconnue : ${platform}`);
}
