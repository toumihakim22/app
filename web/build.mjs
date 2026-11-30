// Assemble l'application ClipBoost (connexion, inscription, espaces Clipper, Agence et Admin)
// en une seule page servie par Next.js à l'adresse /espace. Les données viennent de l'API (/api/*).
// Usage : node web/build.mjs [fichier-de-sortie]   (par défaut : public/espace.html)
//
// Avec --offline : tout le site (accueil, application et API simulée dans le navigateur) en un seul
// fichier HTML qui s'ouvre sans serveur, voir web/offline/build.mjs. Nécessite `next build` au préalable.
// Usage : node web/build.mjs --offline [fichier-de-sortie]   (par défaut : web/dist/clipboost-site.html)
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const dir = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const offline = args.includes("--offline");
const outArg = args.find((a) => a !== "--offline");
const out = resolve(outArg ?? (offline ? join(dir, "dist", "clipboost-site.html") : join(dir, "..", "public", "espace.html")));

const cssPath = join(dir, "styles.css");
const { css: compiled } = await postcss([tailwind({ base: dir, optimize: true })]).process(readFileSync(cssPath, "utf8"), { from: cssPath });
// Polices : les url() Fontsource de app/theme.css deviennent des data: base64 (fichier autonome, aucune requête).
const fontDir = join(dir, "..", "node_modules", "@fontsource-variable");
const css = compiled.replace(/url\((["']?)[^)"']*@fontsource-variable\/([^/]+)\/files\/([^)"']+\.woff2)\1\)/g,
  (_, _q, pkg, file) => `url(data:font/woff2;base64,${readFileSync(join(fontDir, pkg, "files", file)).toString("base64")})`);
if ((css.match(/data:font\/woff2/g) || []).length !== 4) throw new Error("Polices non inlinées : lancez npm install.");

// Langues : le moteur (i18n.js), puis les dictionnaires web/src/i18n/<langue>/<zone>.js (ordre alphabétique).
const i18nDir = join(dir, "src", "i18n");
const dictionaries = existsSync(i18nDir)
  ? readdirSync(i18nDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()
    .flatMap((lang) => readdirSync(join(i18nDir, lang)).filter((f) => f.endsWith(".js")).sort().map((f) => join("i18n", lang, f)))
  : [];
// Nom de la plateforme (brand.json, voir lib/brand.ts) : constante BRAND de l'application, et titre de la page.
const brand = JSON.parse(readFileSync(join(dir, "..", "brand.json"), "utf8"));
if (!brand.name?.trim() || !/^[a-z0-9-]+$/.test(brand.slug ?? "")) throw new Error("brand.json : « name » non vide et « slug » en minuscules (lettres, chiffres, tirets) sont obligatoires.");
// Espaces Clipper, Admin et Agence : un dossier chacun, ses fichiers collés dans l'ordre de leur numéro (01-commun.js…).
const area = (name) => readdirSync(join(dir, "src", name)).filter((f) => f.endsWith(".js")).sort().map((f) => join(name, f));
const files = ["i18n.js", ...dictionaries, "data.js", "ui.js", "auth.js", ...area("clipper"), ...area("admin"), ...area("agency"), "main.js"];
const parts = files.map((f) => `// ---- web/src/${f.replace(/\\/g, "/")} ----\n${readFileSync(join(dir, "src", f), "utf8")}`);
const js = `${readFileSync(join(dir, "theme.js"), "utf8")}\n(function () {\n"use strict";\nconst BRAND = ${JSON.stringify(brand.name)};\n${parts.join("\n")}\n})();`;

// Politique de contenu de /espace, en plus de celle de l'en-tête (lib/security-headers.ts) : seuls les scripts en ligne de
// la page, reconnus à leur empreinte sha256, s'exécutent ; un script injecté ou un attribut onclick est bloqué. Le
// navigateur calcule l'empreinte sur le texte du script après la normalisation des fins de ligne du HTML (\r\n → \n).
function withScriptPolicy(page) {
  const hashes = [...page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
    .filter(([, attrs]) => !/\bsrc\s*=/i.test(attrs))
    .map(([, , body]) => `'sha256-${createHash("sha256").update(body.replace(/\r\n?/g, "\n"), "utf8").digest("base64")}'`);
  const meta = `<meta http-equiv="Content-Security-Policy" content="script-src ${hashes.join(" ")}; object-src 'none'; base-uri 'none'" />`;
  if (!page.includes('<meta charset="utf-8" />')) throw new Error("web/index.html : <meta charset=\"utf-8\" /> introuvable (politique de contenu).");
  return page.replace('<meta charset="utf-8" />', (m) => `${m}\n  ${meta}`);
}

const template = readFileSync(join(dir, "index.html"), "utf8").replaceAll("%BRAND%", () => esc(brand.name));
const html = offline
  ? await (await import("./offline/build.mjs")).buildOffline({ template, css, js })
  : withScriptPolicy(template
    .replace("<!--STYLES-->", () => `<style>${css}</style>`)
    .replace("<!--SCRIPT-->", () => `<script>${js.replace(/<\/script/gi, "<\\/script")}</script>`));

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`${out} (${(html.length / 1024).toFixed(0)} Ko)`);
