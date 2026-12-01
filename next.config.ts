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
  async rewrites() {
    return [{ source: "/espace", destination: "/espace.html" }];
  },
  // En-têtes de sécurité (Content-Security-Policy, Strict-Transport-Security, Permissions-Policy…) : lib/security-headers.ts.
  async headers() {
    return securityHeaders(process.env.NODE_ENV !== "production");
  },
};

export default nextConfig;
