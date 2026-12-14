"use client";

import { useEffect } from "react";

// Pages d'erreur : Next.js les rend parfois dans un document de secours où le script d'en-tête (app/theme-init.ts) ne
// s'exécute pas. Le thème choisi (clair, sombre ou celui du système) est donc réappliqué ici, après l'affichage.
export default function ThemeSync() {
  useEffect(() => {
    try {
      const t = localStorage.getItem("loop-theme");
      const dark = t === "dark" || (t !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
      document.documentElement.classList.toggle("dark", dark);
    } catch {
      // Stockage indisponible (navigation privée stricte) : le thème clair reste.
    }
  }, []);
  return null;
}
