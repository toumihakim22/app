// Signature des id_token OpenID Connect de Google et d'Apple (audit du 14 décembre, point 4), sans dépendance :
// node:crypto lit les clés publiques publiées par le fournisseur (JWKS, format JWK) et vérifie la signature RS256.
// Les clés sont gardées en mémoire une heure ; un identifiant de clé (kid) inconnu relit la liste une fois, car les
// fournisseurs changent régulièrement de clé.
import { createPublicKey, verify } from "node:crypto";

type Jwk = { kty?: string; kid?: string; alg?: string; use?: string; n?: string; e?: string };
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const CACHE_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 10_000;
const cache = new Map<string, { keys: Jwk[]; at: number }>();

/** Vide le cache des clés (tests). */
export const clearJwksCache = () => cache.clear();

async function fetchKeys(url: string, fetchImpl: Fetch): Promise<Jwk[]> {
  const res = await fetchImpl(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`clés publiques illisibles (${url} : ${res.status})`);
  const data = (await res.json()) as { keys?: unknown };
  if (!Array.isArray(data.keys)) throw new Error(`clés publiques illisibles (${url})`);
  const keys = data.keys as Jwk[];
  cache.set(url, { keys, at: Date.now() });
  return keys;
}

async function keyFor(url: string, kid: string, fetchImpl: Fetch): Promise<Jwk | undefined> {
  const cached = cache.get(url);
  const fresh = cached && Date.now() - cached.at < CACHE_MS ? cached.keys : await fetchKeys(url, fetchImpl);
  const found = fresh.find((k) => k.kid === kid);
  if (found || fresh !== cached?.keys) return found;
  // Clé inconnue dans une liste gardée en cache : le fournisseur a peut-être changé de clé, relecture une fois.
  return (await fetchKeys(url, fetchImpl)).find((k) => k.kid === kid);
}

/**
 * Vérifie la signature d'un JWT avec la clé publique de `jwksUrl` désignée par son en-tête (kid). Seul RS256 est
 * accepté (Google et Apple) : « none », HS256 ou tout autre algorithme est refusé. Renvoie un message d'erreur, ou null
 * si la signature est valable.
 */
export async function jwtSignatureError(token: string, jwksUrl: string, fetchImpl: Fetch = fetch): Promise<string | null> {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[2]) return "jeton mal formé";
  let header: { alg?: unknown; kid?: unknown };
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  } catch {
    return "en-tête illisible";
  }
  if (header.alg !== "RS256") return `algorithme refusé (${String(header.alg)})`;
  if (typeof header.kid !== "string" || !header.kid) return "clé non désignée (kid)";
  let jwk: Jwk | undefined;
  try {
    jwk = await keyFor(jwksUrl, header.kid, fetchImpl);
  } catch (err) {
    return (err as Error).message;
  }
  if (!jwk || jwk.kty !== "RSA" || (jwk.alg && jwk.alg !== "RS256") || (jwk.use && jwk.use !== "sig")) return "clé publique inconnue";
  try {
    const key = createPublicKey({ key: { kty: "RSA", n: jwk.n, e: jwk.e }, format: "jwk" });
    const ok = verify("sha256", Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], "base64url"));
    return ok ? null : "signature invalide";
  } catch {
    return "signature invalide";
  }
}
