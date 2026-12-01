import type { NextConfig } from "next";
import { securityHeaders } from "./lib/security-headers";
import { assertProductionConfig } from "./lib/server/config";

// Déploiement de production sur Vercel : une configuration invalide (lib/server/config.ts) fait échouer la construction,
// et la version déjà en ligne reste en place. Ailleurs, chaque instance la vérifie à son démarrage (instrumentation.ts).
if (process.env.VERCEL_ENV === "production") assertProductionConfig();

const nextConfig: NextConfig = {
  serverExternalPackages: ["@electric-sql/pglite"],
  // Pas d'en-tête « X-Powered-By: Next.js ».
  poweredByHeader: false,
  // L'application (connexion, espaces Clipper, Agence et Admin) est une page unique générée par web/build.mjs.
  // L'accueil existe en trois langues (app/[lang]) : le français reste à la racine (/ affiche /fr), l'anglais et
  // l'arabe sont à /en et /ar.
  async rewrites() {
    return [
      { source: "/espace", destination: "/espace.html" },
      { source: "/", destination: "/fr" },
    ];
  },
  // Une seule adresse par page : /fr renvoie vers /.
  async redirects() {
    return [{ source: "/fr", destination: "/", permanent: true }];
  },
  // En-têtes de sécurité (Content-Security-Policy, Strict-Transport-Security, Permissions-Policy…) : lib/security-headers.ts.
  // Polices (public/fonts, copiées par web/build.mjs) : gardées une semaine par le navigateur, puis revalidées en
  // arrière-plan. Leurs noms ne changent pas d'une version à l'autre : pas de « immutable ».
  // Dictionnaires de /espace (public/i18n, écrits par web/build.mjs) : leur nom contient l'empreinte de leur contenu, une
  // nouvelle version porte un autre nom ; gardés un an sans être redemandés.
  async headers() {
    const fontCache = "public, max-age=604800, stale-while-revalidate=2592000";
    return [
      ...securityHeaders(process.env.NODE_ENV !== "production"),
      { source: "/fonts/:file*", headers: [{ key: "Cache-Control", value: fontCache }] },
      { source: "/i18n/:file*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    ];
  },
};

export default nextConfig;
