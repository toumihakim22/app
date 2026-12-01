import { NextResponse, type NextRequest } from "next/server";
import { ZodError, type ZodType } from "zod";

export class ApiError extends Error {
  /** headers : en-têtes ajoutés à la réponse d'erreur (Retry-After d'une limite de requêtes). */
  constructor(public status: number, message: string, public headers?: Record<string, string>) {
    super(message);
  }
}

export const badRequest = (message: string) => new ApiError(400, message);
export const forbidden = (message = "Accès refusé") => new ApiError(403, message);
export const notFound = (message = "Introuvable") => new ApiError(404, message);
/** L'état a changé depuis l'affichage (montant, budget, risque) : l'interface recharge ses données. */
export const conflict = (message: string) => new ApiError(409, message);

/** Réponse JSON, jamais gardée en cache (données du compte connecté) sauf en-tête Cache-Control donné par la route. */
export function json(data: unknown, init?: ResponseInit) {
  const res = NextResponse.json(data, init);
  if (!res.headers.has("Cache-Control")) res.headers.set("Cache-Control", "no-store");
  return res;
}

type Handler<C> = (req: NextRequest, ctx: C) => Promise<Response>;

/** Hôte d'une origine (« https://clipboost.dz » → « clipboost.dz »), null si ce n'en est pas une. */
function hostOf(origin: string) {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

/**
 * Route d'une requête pour le suivi des erreurs : méthode et chemin, paramètres remplacés par leur nom
 * (« POST /api/clips/[id]/review ») pour qu'une même erreur sur deux clips soit une seule sorte d'erreur.
 */
async function routeLabel(req: NextRequest, ctx: unknown) {
  let path = req.nextUrl.pathname;
  try {
    const params = await (ctx as { params?: Promise<Record<string, string | string[]>> } | undefined)?.params;
    for (const [name, value] of Object.entries(params ?? {})) {
      for (const v of [value].flat()) path = path.replace(`/${encodeURIComponent(v)}`, `/[${name}]`);
    }
  } catch {
    // Paramètres illisibles : chemin brut.
  }
  return `${req.method} ${path}`;
}

/**
 * Erreur inattendue d'une route (réponse 500) : suivie par lib/server/monitoring.ts (journaux, table server_errors,
 * alerte). Import dynamique : monitoring.ts dépend de modules qui importent celui-ci.
 */
async function reportUnexpected(req: NextRequest, ctx: unknown, err: unknown) {
  try {
    const { captureError } = await import("./monitoring");
    await captureError(await routeLabel(req, ctx), err);
  } catch {
    console.error(err);
  }
}

/**
 * Enveloppe commune des routes : erreurs JSON homogènes et protection CSRF
 * (une requête qui modifie des données doit venir du site lui-même).
 * `crossSite` : route appelée par un autre serveur (webhook de Chargily), sans contrôle de l'origine ; elle doit
 * authentifier la requête elle-même (signature).
 */
export function route<C>(handler: Handler<C>, { crossSite = false } = {}): Handler<C> {
  return async (req, ctx) => {
    try {
      if (!crossSite && req.method !== "GET" && req.method !== "HEAD") {
        const origin = req.headers.get("origin");
        // « Origin: null » (page locale, iframe isolée, redirection d'un autre site) n'est pas une adresse : refusée aussi.
        if (origin && hostOf(origin) !== req.headers.get("host")) throw forbidden("Origine non autorisée");
      }
      return await handler(req, ctx);
    } catch (err) {
      if (err instanceof ApiError) return json({ error: err.message }, { status: err.status, headers: err.headers });
      if (err instanceof ZodError) return json({ error: err.issues[0]?.message ?? "Données invalides" }, { status: 400 });
      await reportUnexpected(req, ctx, err);
      return json({ error: "Erreur interne du serveur" }, { status: 500 });
    }
  };
}

/**
 * Taille maximale d'un corps de requête : les plus gros sont les formulaires avec images (profil d'agence : photo
 * et couverture, 1,5 Mo chacune au plus une fois décodées). Au-delà, la requête est refusée avant d'être lue en entier.
 */
const MAX_BODY_BYTES = 8_000_000;
const tooLarge = () => new ApiError(413, "Requête trop volumineuse");

/** Corps brut de la requête (texte UTF-8), limité à MAX_BODY_BYTES : sert aussi à vérifier la signature d'un webhook. */
export async function readText(req: NextRequest): Promise<string> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) throw tooLarge();
  if (!req.body) return "";
  // Lecture par morceaux : un envoi sans Content-Length (« chunked ») est arrêté dès qu'il dépasse la limite.
  const reader = req.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function body<T>(req: NextRequest, schema: ZodType<T>): Promise<T> {
  let data: unknown;
  try {
    data = JSON.parse(await readText(req));
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw badRequest("Corps de requête JSON attendu");
  }
  return schema.parse(data);
}

/**
 * Adresse IP du client, sujet des limites de requêtes par adresse (lib/server/rate-limit.ts) : première adresse de
 * X-Forwarded-For. Sur Vercel, cet en-tête est réécrit par la plateforme (le client ne peut pas l'imposer) ; derrière
 * un autre hébergeur, son proxy doit faire de même.
 */
export const clientIp = (req: NextRequest) => req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
