// Accès aux API officielles des plateformes (TikTok, Instagram, YouTube, Facebook), sans SDK : fetch et JSON.
// Identifiants dans les variables d'environnement (voir .env.example). Une plateforme sans ses identifiants est :
// - en développement (`next dev`) et dans les tests : en « mode simulé », l'appel n'a pas lieu et le service fait comme
//   s'il avait réussi (démonstration) ;
// - partout ailleurs, production comprise : non configurée, chaque appel lève PlatformNotConfigured (aucune vérification
//   accordée, aucune vue inventée). Aucune variable ne permet d'activer la simulation en production (simulation.ts).
// Utilisé par la vérification des comptes sociaux (services/social.ts : fetchProfileBio), le contrôle de propriété des clips
// à leur envoi (services/ownership.ts : fetchVideoInfo, fetchAccountId) et le relevé automatique des vues
// (services/tracking.ts : fetchClipStats) ; les clients (jeton TikTok, Graph API de Meta, requête avec délai) sont communs.
// Seules les API officielles sont appelées, avec les droits de l'application : rien n'est lu en contournant une plateforme.
import { BRAND_NAME } from "../brand";
import { videoIdOf, type VideoFacts } from "./rules";
import { simulationAllowed } from "./simulation";

const TIMEOUT_MS = 10_000;
const GRAPH = "https://graph.facebook.com/v21.0";

const env = (key: string) => process.env[key]?.trim() ?? "";

/** Variables nécessaires à chaque plateforme : toutes définies, appels réels ; sinon mode simulé (développement) ou refus. */
export const PLATFORM_ENV: Record<string, string[]> = {
  TikTok: ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET"],
  Instagram: ["INSTAGRAM_ACCESS_TOKEN", "INSTAGRAM_BUSINESS_ID"],
  YouTube: ["YOUTUBE_API_KEY"],
  Facebook: ["FACEBOOK_ACCESS_TOKEN"],
};

export const platformConfigured = (platform: string) => !!PLATFORM_ENV[platform]?.every((k) => env(k) !== "");

/** Plateformes sans toutes leurs clés d'API : simulées en développement et dans les tests, refusées ailleurs. */
export const platformsWithoutKeys = () => Object.keys(PLATFORM_ENV).filter((p) => !platformConfigured(p));

/** Échec d'un appel à une plateforme (réseau, délai, quota, identifiants refusés…) ; le détail va dans les journaux. */
export class PlatformError extends Error {}

/** Plateforme sans ses clés d'API hors développement : rien n'est appelé, rien n'est accordé. */
export class PlatformNotConfigured extends PlatformError {
  constructor(public platform: string) {
    super(`${platform} : ${PLATFORM_ENV[platform]?.join(", ") ?? "clés d'API"} absent(s), appel refusé (mode simulé interdit hors développement)`);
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
    console.error(`[${BRAND_NAME}] ${platform} : ${PLATFORM_ENV[platform]?.join(", ")} absent(s). Vérifications et relevés refusés.`);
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

// Jeton d'application TikTok (« client credentials », environ 2 heures), réutilisé jusqu'à une minute avant son expiration.
let tiktokToken: { value: string; expires: number } | null = null;

export async function tiktokAccessToken(): Promise<string> {
  if (tiktokToken && tiktokToken.expires > Date.now() + 60_000) return tiktokToken.value;
  const { ok, status, data } = await requestJson("https://open.tiktokapis.com/v2/oauth/token/", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_key: env("TIKTOK_CLIENT_KEY"), client_secret: env("TIKTOK_CLIENT_SECRET"), grant_type: "client_credentials" }),
  });
  const token = dig(data, "access_token");
  if (!ok || typeof token !== "string") throw new PlatformError(`TikTok : jeton refusé (${status} ${String(dig(data, "error") ?? "")})`);
  tiktokToken = { value: token, expires: Date.now() + Number(dig(data, "expires_in") ?? 7200) * 1000 };
  return tiktokToken.value;
}

/** Appel POST à l'API Research de TikTok (jeton d'application) ; un jeton refusé est oublié pour le prochain appel. */
export async function tiktokResearch(path: string, fields: string, body: unknown): Promise<JsonReply> {
  const reply = await requestJson(`https://open.tiktokapis.com/v2/research/${path}?fields=${encodeURIComponent(fields)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await tiktokAccessToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (reply.status === 401) tiktokToken = null;
  return reply;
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
 * - TikTok : bio_description (API Research, jeton d'application obtenu avec TIKTOK_CLIENT_KEY et TIKTOK_CLIENT_SECRET).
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
  if (platform === "TikTok") {
    const reply = await tiktokResearch("user/info/", "bio_description", { username: handle });
    const bio = dig(reply.data, "data", "bio_description");
    if (reply.ok && bio !== undefined) return { status: "found", bio: String(bio ?? "") };
    // Compte inexistant ou privé : erreur « invalid_params » avec un message explicite.
    if (/not exist|not found|private/i.test(String(dig(reply.data, "error", "message") ?? ""))) return { status: "not_found" };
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
const compactDay = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "");

/**
 * Vues et likes d'un clip par l'API officielle de sa plateforme (`url` : le lien soumis par le clipper) :
 * - YouTube : videos?part=statistics (viewCount, likeCount ; likeCount absent si les likes sont masqués) ;
 * - TikTok : API Research, video/query (view_count, like_count) sur les vidéos créées dans les 30 jours avant l'envoi du
 *   clip (`submittedAt`, fenêtre imposée par l'API) ;
 * - Instagram : Business Discovery du compte vérifié du clipper (`handle`), ses 50 dernières publications, retrouvée par
 *   son code (like_count, view_count : compte professionnel seulement ; sans view_count, le clip est introuvable) ;
 * - Facebook : nœud vidéo de la Graph API (views, likes.summary).
 * Lève PlatformError si l'API ne répond pas ou refuse la requête, PlatformNotConfigured si la plateforme n'a pas ses
 * clés hors développement ; { status: "not_found" } si la vidéo n'est pas trouvée ou si l'API ne donne pas ses vues ;
 * { status: "simulated" } seulement en développement et dans les tests.
 */
export async function fetchClipStats(platform: string, url: string, opts: { handle?: string | null; submittedAt?: Date } = {}): Promise<StatsResult> {
  if (!platformConfigured(platform) && simulateOrRefuse(platform)) return { status: "simulated" };
  const id = videoIdOf(platform, url);
  if (!id) return { status: "not_found" };
  if (platform === "YouTube") {
    const reply = await requestJson(`https://www.googleapis.com/youtube/v3/videos?${new URLSearchParams({ part: "statistics", id, key: env("YOUTUBE_API_KEY") })}`);
    if (!reply.ok) throw failed(platform, reply);
    const stats = dig(reply.data, "items", 0, "statistics"), views = count(dig(stats, "viewCount"));
    return views === null ? { status: "not_found" } : { status: "found", views, likes: count(dig(stats, "likeCount")) };
  }
  if (platform === "TikTok") {
    const sent = opts.submittedAt ?? new Date();
    const body = {
      query: { and: [{ operation: "EQ", field_name: "video_id", field_values: [id] }] },
      start_date: compactDay(new Date(sent.getTime() - 28 * 86_400_000)), end_date: compactDay(new Date(sent.getTime() + 86_400_000)), max_count: 1,
    };
    const reply = await tiktokResearch("video/query/", "id,view_count,like_count", body);
    if (!reply.ok) throw failed(platform, reply);
    // L'identifiant revient en entier JSON de 64 bits, arrondi par JSON.parse au-delà de 2^53 : il est comparé tel quel,
    // ou après le même arrondi (Number). Une vidéo renvoyée qui n'est pas celle du lien n'est jamais acceptée.
    const videos = dig(reply.data, "data", "videos");
    const video = Array.isArray(videos) ? videos.find((v) => String(dig(v, "id")) === id || Number(dig(v, "id")) === Number(id)) : undefined;
    const views = count(dig(video, "view_count"));
    return views === null ? { status: "not_found" } : { status: "found", views, likes: count(dig(video, "like_count")) };
  }
  if (platform === "Instagram") {
    if (!opts.handle) return { status: "not_found" };
    const reply = await graphGet(env("INSTAGRAM_BUSINESS_ID"), { fields: `business_discovery.username(${opts.handle}){media.limit(50){permalink,like_count,view_count}}` }, env("INSTAGRAM_ACCESS_TOKEN"));
    if (!reply.ok) {
      if (igUnknown(reply)) return { status: "not_found" };
      throw failed(platform, reply);
    }
    const post = igPost(reply, id);
    const views = count(dig(post, "view_count"));
    return views === null ? { status: "not_found" } : { status: "found", views, likes: count(dig(post, "like_count")) };
  }
  if (platform === "Facebook") {
    const reply = await graphGet(id, { fields: "views,likes.summary(true)" }, env("FACEBOOK_ACCESS_TOKEN"));
    if (!reply.ok) {
      if (dig(reply.data, "error", "code") === 100 && dig(reply.data, "error", "error_subcode") === 33) return { status: "not_found" };
      throw failed(platform, reply);
    }
    const views = count(dig(reply.data, "views"));
    return views === null ? { status: "not_found" } : { status: "found", views, likes: count(dig(reply.data, "likes", "summary", "total_count")) };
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
 * - TikTok : { status: "unsupported" }, aucune API utilisable pour ce contrôle. L'API Research, seule API TikTok branchée
 *   ici, est réservée par TikTok à la recherche non commerciale : elle n'est pas appelée pour un contrôle de paiement.
 * Sans identifiant de chaîne ou de page connu, l'auteur n'est pas comparé (owner : null). Lève PlatformError si l'API ne
 * répond pas ou refuse la requête, PlatformNotConfigured si la plateforme n'a pas ses clés hors développement ;
 * { status: "simulated" } seulement en développement et dans les tests.
 */
export async function fetchVideoInfo(platform: string, url: string, account: { handle: string; externalId: string | null }): Promise<VideoFacts> {
  if (platform === "TikTok") return !platformConfigured(platform) && simulationAllowed() ? { status: "simulated" } : { status: "unsupported" };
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
