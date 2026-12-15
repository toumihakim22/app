// Assemble l'application LOOP (connexion, inscription, espaces Clipper, Agence et Admin)
// en une seule page servie par Next.js à l'adresse /espace. Les données viennent de l'API (/api/*).
// Usage : node web/build.mjs [fichier-de-sortie]   (par défaut : public/espace.html)
//
// Avec --offline : tout le site (accueil, application et API simulée dans le navigateur) en un seul
// fichier HTML qui s'ouvre sans serveur, voir web/offline/build.mjs. Nécessite `next build` au préalable.
// Usage : node web/build.mjs --offline [fichier-de-sortie]   (par défaut : web/dist/loop-site.html)
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const dir = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const offline = args.includes("--offline");
const outArg = args.find((a) => a !== "--offline");
const out = resolve(outArg ?? (offline ? join(dir, "dist", "loop-site.html") : join(dir, "..", "public", "espace.html")));

const cssPath = join(dir, "styles.css");
const { css: compiled } = await postcss([tailwind({ base: dir, optimize: true })]).process(readFileSync(cssPath, "utf8"), { from: cssPath });
// Polices : les fichiers /fonts/*.woff2 de app/theme.css viennent de node_modules/@fontsource-variable/<police>/files.
// Ils sont copiés dans public/fonts/, servis à l'accueil (Next.js) comme à /espace ; la version autonome (un seul fichier,
// sans serveur) les intègre en data: base64.
const FONT_URL = /url\((["']?)\/fonts\/([^)"'/]+\.woff2)\1\)/g;
const fontDir = join(dir, "..", "node_modules", "@fontsource-variable");
const fontFiles = [...new Set([...compiled.matchAll(FONT_URL)].map((m) => m[2]))];
const fontSource = (file) => (existsSync(fontDir) ? readdirSync(fontDir).map((pkg) => join(fontDir, pkg, "files", file)).find((p) => existsSync(p)) : undefined);
const fontPaths = new Map(fontFiles.map((file) => [file, fontSource(file)]));
if (fontFiles.length !== 4 || [...fontPaths.values()].some((p) => !p)) throw new Error("Polices introuvables : lancez npm install.");
const publicFonts = join(dir, "..", "public", "fonts");
mkdirSync(publicFonts, { recursive: true });
for (const [file, source] of fontPaths) {
  const target = join(publicFonts, file), data = readFileSync(source);
  if (!existsSync(target) || !readFileSync(target).equals(data)) writeFileSync(target, data);
}
const css = offline ? compiled.replace(FONT_URL, (_, _q, file) => `url(data:font/woff2;base64,${readFileSync(fontPaths.get(file)).toString("base64")})`) : compiled;
// Préchargements de /espace : les deux polices latines (texte et titres), puis les données de la session (/api/state, lues
// au démarrage par refresh() de web/src/data.js), demandées dès l'en-tête de la page, pendant que le navigateur
// télécharge et analyse le script de l'application. Même requête que fetch() (mode cors, cookies du site) : réutilisée.
const preloads = [
  ...fontFiles.filter((f) => f.endsWith("-latin-wght-normal.woff2")).map((f) => `<link rel="preload" href="/fonts/${f}" as="font" type="font/woff2" crossorigin="anonymous" />`),
  '<link rel="preload" href="/api/state" as="fetch" crossorigin="anonymous" />',
];

// Langues : le moteur (i18n.js), puis les dictionnaires web/src/i18n/<langue>/<zone>.js (ordre alphabétique).
const i18nDir = join(dir, "src", "i18n");
const dictionaries = existsSync(i18nDir)
  ? readdirSync(i18nDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()
    .flatMap((lang) => readdirSync(join(i18nDir, lang)).filter((f) => f.endsWith(".js")).sort().map((f) => join("i18n", lang, f)))
  : [];

// /espace : les dictionnaires anglais et arabe (40 % du poids de la page) ne sont pas dans la page. Chaque langue est
// écrite en un fichier i18n/<langue>.<empreinte>.json à côté de la page (public/i18n/), chargé par l'application la
// première fois que la langue s'affiche (ensureLang, web/src/i18n.js) : un visiteur en français ne les télécharge pas.
// Les dictionnaires sont exécutés à part (vm) : Object.assign(I18N.<langue>, { … }) et I18N_RX.<langue>.push([motif,
// texte]) ; les motifs passent en [source, drapeaux, texte]. Le nom change avec le contenu : le navigateur le garde en
// cache sans le redemander (next.config.ts). La version autonome garde les dictionnaires dans la page (un seul fichier).
function writeDictionaries(target) {
  const sandbox = vm.createContext({ I18N: {}, I18N_RX: {} });
  for (const f of dictionaries) {
    const lang = f.split(/[\\/]/)[1];
    vm.runInContext(`I18N.${lang} ??= {}; I18N_RX.${lang} ??= [];`, sandbox);
    vm.runInContext(readFileSync(join(dir, "src", f), "utf8"), sandbox, { filename: join("web", "src", f) });
  }
  mkdirSync(target, { recursive: true });
  for (const old of readdirSync(target)) if (/^[a-z]{2}\.[0-9a-f]{10}\.json$/.test(old)) rmSync(join(target, old));
  const urls = {};
  for (const lang of Object.keys(sandbox.I18N).sort()) {
    const dict = sandbox.I18N[lang], rx = sandbox.I18N_RX[lang];
    for (const [key, value] of Object.entries(dict)) {
      const plural = value && typeof value === "object" && Object.values(value).every((v) => typeof v === "string");
      if (typeof value !== "string" && !plural) throw new Error(`Dictionnaire ${lang} : « ${key} » n'est ni un texte ni un pluriel.`);
    }
    const rows = rx.map((row) => {
      if (!Array.isArray(row) || row.length !== 2 || Object.prototype.toString.call(row[0]) !== "[object RegExp]" || typeof row[1] !== "string") {
        throw new Error(`Dictionnaire ${lang} : I18N_RX attend des paires [motif, texte] (${String(row).slice(0, 80)}).`);
      }
      return [row[0].source, row[0].flags, row[1]];
    });
    const data = JSON.stringify({ dict, rx: rows });
    const name = `${lang}.${createHash("sha256").update(data).digest("hex").slice(0, 10)}.json`;
    writeFileSync(join(target, name), data);
    urls[lang] = `/i18n/${name}`;
  }
  return urls;
}
// Nom de la plateforme (brand.json, voir lib/brand.ts) : constante BRAND de l'application, et titre de la page.
const brand = JSON.parse(readFileSync(join(dir, "..", "brand.json"), "utf8"));
if (!brand.name?.trim() || !/^[a-z0-9-]+$/.test(brand.slug ?? "")) throw new Error("brand.json : « name » non vide et « slug » en minuscules (lettres, chiffres, tirets) sont obligatoires.");
// Espaces Clipper, Admin et Agence : un dossier chacun, ses fichiers collés dans l'ordre de leur numéro (01-commun.js…).
const area = (name) => readdirSync(join(dir, "src", name)).filter((f) => f.endsWith(".js")).sort().map((f) => join(name, f));
const i18nFiles = offline ? null : writeDictionaries(join(dirname(out), "i18n"));
const files = ["i18n.js", ...(offline ? dictionaries : []), "data.js", "ui.js", "auth.js", ...area("clipper"), ...area("admin"), ...area("agency"), "main.js"];
const parts = files.map((f) => `// ---- web/src/${f.replace(/\\/g, "/")} ----\n${readFileSync(join(dir, "src", f), "utf8")}`);
const js = `${readFileSync(join(dir, "theme.js"), "utf8")}\n(function () {\n"use strict";\nconst BRAND = ${JSON.stringify(brand.name)};\nconst BRAND_SLOGAN = ${JSON.stringify(brand.slogan ?? "")};\nconst BRAND_MARK = ${JSON.stringify(brand.mark ?? null)};\nconst I18N_FILES = ${JSON.stringify(i18nFiles)};\n${parts.join("\n")}\n})();`;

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

// %I18N_FILES% : dictionnaires de la page (null dans la version autonome) ; le script de <head> fait précharger celui de
// la langue gardée dans le navigateur, en même temps que la suite de la page.
const template = readFileSync(join(dir, "index.html"), "utf8").replaceAll("%BRAND%", () => esc(brand.name)).replace("%I18N_FILES%", () => JSON.stringify(i18nFiles));
const html = offline
  ? await (await import("./offline/build.mjs")).buildOffline({ template, css, js })
  : withScriptPolicy(template
    .replace("<!--STYLES-->", () => `${preloads.join("\n  ")}\n  <style>${css}</style>`)
    .replace("<!--SCRIPT-->", () => `<script>${js.replace(/<\/script/gi, "<\\/script")}</script>`));

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`${out} (${(html.length / 1024).toFixed(0)} Ko)`);
