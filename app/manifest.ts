import type { MetadataRoute } from "next";
import { BRAND_NAME, BRAND_SLOGAN } from "../lib/brand";

// Manifeste de l'application (/manifest.webmanifest) : nom, icônes LOOP (public/brand/), couleurs. Permet d'ajouter LOOP
// à l'écran d'accueil d'un téléphone ; l'application s'ouvre alors sur l'espace (/espace).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: BRAND_NAME,
    short_name: BRAND_NAME,
    description: `${BRAND_NAME} — ${BRAND_SLOGAN}`,
    start_url: "/espace",
    scope: "/",
    display: "standalone",
    background_color: "#0b0b0b",
    theme_color: "#0b0b0b",
    icons: [
      { src: "/brand/loop-icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/loop-icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/brand/loop-icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/favicon.svg", sizes: "any", type: "image/svg+xml" },
    ],
  };
}
