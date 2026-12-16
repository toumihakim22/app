// Remplace `next/headers` dans les tests des routes (tests/routes/tsconfig.json, « paths ») : les vraies routes de app/api
// sont appelées directement, hors du serveur Next.js, et lib/server/auth.ts ou lib/server/oauth.ts lisent et écrivent
// les cookies du client de test qui fait la requête (harness.ts, requestJar.run). Next.js fait la même chose avec les
// en-têtes Cookie et Set-Cookie : un cookie écrit pendant une requête est relu par la suivante, un cookie expiré (date
// passée ou maxAge à 0) est effacé.
import { AsyncLocalStorage } from "node:async_hooks";

export type CookieJar = Map<string, string>;
export const requestJar = new AsyncLocalStorage<CookieJar>();

type CookieOptions = { expires?: Date | number; maxAge?: number; httpOnly?: boolean; secure?: boolean; sameSite?: string; path?: string };
/** Options du dernier cookie écrit sous chaque nom, par client de test : HttpOnly, Secure, SameSite, chemin, durée. */
export const cookieOptions = new WeakMap<CookieJar, Map<string, CookieOptions>>();

function currentJar(): CookieJar {
  const jar = requestJar.getStore();
  if (!jar) throw new Error("cookies() appelé hors d'une requête de test (tests/routes/harness.ts)");
  return jar;
}

const expired = (o?: CookieOptions) =>
  (o?.maxAge !== undefined && o.maxAge <= 0) || (o?.expires !== undefined && new Date(o.expires).getTime() <= Date.now());

export async function cookies() {
  const jar = currentJar();
  const store = {
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    has: (name: string) => jar.has(name),
    set(name: string | ({ name: string; value: string } & CookieOptions), value?: string, options?: CookieOptions) {
      const c = typeof name === "string" ? { name, value: value ?? "", ...options } : name;
      const { name: cookieName, value: _value, ...attributes } = c;
      if (!cookieOptions.has(jar)) cookieOptions.set(jar, new Map());
      cookieOptions.get(jar)!.set(cookieName, attributes);
      if (expired(c) || c.value === "") jar.delete(c.name);
      else jar.set(c.name, c.value);
      return store;
    },
    delete(name: string) {
      jar.delete(name);
      return store;
    },
  };
  return store;
}

export async function headers(): Promise<Headers> {
  throw new Error("headers() n'est pas utilisé par le serveur : à ajouter à tests/routes/next-headers.ts si besoin");
}
