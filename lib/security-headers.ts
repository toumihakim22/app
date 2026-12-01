// En-têtes de sécurité de toutes les réponses, posés par next.config.ts. Aucune dépendance au serveur : ce module est
// aussi lu par les tests (tests/security-headers.test.ts).
//
// Politique de contenu (Content-Security-Policy) des pages : ressources du site seulement (images aussi en data: et
// blob: pour une photo choisie avant son envoi ; polices servies par le site, à /fonts), aucune requête vers un autre
// site, aucun plugin, aucune balise <base>, formulaires envoyés au site seulement, page jamais affichée dans un cadre
// d'un autre site.
// Les scripts en ligne y sont permis parce que Next.js écrit les données de ses pages (accueil, 404) dans des scripts en
// ligne qui changent à chaque build ; ces pages statiques n'affichent aucun contenu venu des utilisateurs.
// L'application /espace, qui affiche les contenus des utilisateurs (clips, campagnes, messages), ajoute sa propre
// politique dans sa page (balise <meta> écrite par web/build.mjs) : seuls ses scripts, reconnus à leur empreinte sha256,
// s'exécutent. Un navigateur applique les deux politiques à la fois : un script injecté ou un attribut onclick y est
// bloqué. Les routes /api (JSON, CSV, PDF, images) ne servent aucune page : pas de politique de contenu.

export type Header = { key: string; value: string };

/** Politique de contenu des pages. `dev` : next dev (rechargement à chaud de Next.js : eval et WebSocket). */
export function pageContentSecurityPolicy(dev = false) {
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'", ...(dev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:"],
    "font-src": ["'self'"],
    "connect-src": ["'self'", ...(dev ? ["ws:", "wss:"] : [])],
    "object-src": ["'none'"],
    "base-uri": ["'none'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  return Object.entries(directives).map(([name, sources]) => `${name} ${sources.join(" ")}`).join("; ");
}

/** Fonctions du navigateur dont le site n'a pas besoin, refusées à toutes ses pages et à tout cadre qu'elles contiendraient. */
export const PERMISSIONS_POLICY = [
  "camera", "microphone", "geolocation", "payment", "usb", "serial", "hid", "midi", "display-capture", "browsing-topics",
].map((feature) => `${feature}=()`).join(", ");

/** Strict-Transport-Security : HTTPS seul pendant deux ans, sous-domaines compris (sans « preload », voir le README). */
export const HSTS = "max-age=63072000; includeSubDomains";

/** En-têtes de next.config.ts (headers()). `dev` : next dev, sans HSTS (le site y est servi en HTTP). */
export function securityHeaders(dev = false): { source: string; headers: Header[] }[] {
  return [
    {
      source: "/:path*",
      headers: [
        ...(dev ? [] : [{ key: "Strict-Transport-Security", value: HSTS }]),
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: PERMISSIONS_POLICY },
        // Une page d'un autre site ouverte depuis le site (ou qui l'ouvre) ne peut pas manipuler sa fenêtre.
        { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        // Images, PDF et réponses de l'API ne peuvent pas être chargés par les pages d'un autre site.
        { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
      ],
    },
    // Toutes les pages, pas les routes /api.
    { source: "/:path((?!api/).*)", headers: [{ key: "Content-Security-Policy", value: pageContentSecurityPolicy(dev) }] },
  ];
}
