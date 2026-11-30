import type { NextConfig } from "next";
import { assertProductionConfig } from "./lib/server/config";

// Déploiement de production sur Vercel : une configuration invalide (lib/server/config.ts) fait échouer la construction,
// et la version déjà en ligne reste en place. Ailleurs, chaque instance la vérifie à son démarrage (instrumentation.ts).
if (process.env.VERCEL_ENV === "production") assertProductionConfig();

const nextConfig: NextConfig = {
  serverExternalPackages: ["@electric-sql/pglite"],
  // L'application (connexion, espaces Clipper, Agence et Admin) est une page unique générée par web/build.mjs.
  async rewrites() {
    return [{ source: "/espace", destination: "/espace.html" }];
  },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      ],
    }];
  },
};

export default nextConfig;
