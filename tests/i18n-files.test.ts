// Dictionnaires de /espace chargés à la demande (web/build.mjs, writeDictionaries ; web/src/i18n.js, ensureLang) : la
// page ne contient plus les dictionnaires anglais et arabe ; chaque langue est un fichier JSON au nom tiré de son contenu,
// avec toutes les entrées des fichiers web/src/i18n/<langue>/*.js, motifs des textes du serveur compris.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import vm from "node:vm";
import nextConfig from "../next.config";

const ROOT = join(import.meta.dirname, "..");
const dir = mkdtempSync(join(tmpdir(), "cb-i18n-"));
after(() => rmSync(dir, { recursive: true, force: true }));

type Dict = Record<string, string | Record<string, string>>;
type Files = { dict: Dict; rx: [string, string, string][] };

// Dictionnaires tels que la version autonome les exécute (fichiers collés dans la page).
function sourceDictionaries(lang: string) {
  const sandbox = vm.createContext({ I18N: { [lang]: {} }, I18N_RX: { [lang]: [] } });
  const folder = join(ROOT, "web", "src", "i18n", lang);
  for (const f of readdirSync(folder).filter((x) => x.endsWith(".js")).sort()) vm.runInContext(readFileSync(join(folder, f), "utf8"), sandbox);
  return { dict: sandbox.I18N[lang] as Dict, rx: sandbox.I18N_RX[lang] as [RegExp, string][] };
}

test("/espace : dictionnaires anglais et arabe hors de la page, un fichier JSON par langue", () => {
  const target = join(dir, "i18n");
  mkdirSync(target, { recursive: true });
  // Fichier d'une version précédente : retiré ; un autre fichier du dossier : gardé.
  writeFileSync(join(target, "en.0123456789.json"), "{}");
  writeFileSync(join(target, "notes.txt"), "à garder");
  const page = join(dir, "espace.html");
  execFileSync(process.execPath, ["web/build.mjs", page], { cwd: ROOT, stdio: "pipe" });
  const html = readFileSync(page, "utf8");
  const files = JSON.parse(/const I18N_FILES = (\{[^;]*\});/.exec(html)![1]) as Record<string, string>;
  assert.deepEqual(Object.keys(files), ["ar", "en"]);
  assert.deepEqual(readdirSync(target).sort(), [...Object.values(files).map((u) => u.replace("/i18n/", "")), "notes.txt"].sort());
  for (const [lang, url] of Object.entries(files)) assert.match(url, new RegExp(`^/i18n/${lang}\\.[0-9a-f]{10}\\.json$`));
  // Script de <head> : le dictionnaire de la langue gardée dans le navigateur est préchargé avant la suite de la page.
  assert.ok(html.includes(`var f=${JSON.stringify(files)};`) && html.indexOf("var f=") < html.indexOf("<style>"), "préchargement dans <head>");
  // Aucun dictionnaire dans la page : ni ses fichiers, ni une traduction reconnaissable.
  assert.ok(!html.includes("web/src/i18n/en/") && !html.includes("web/src/i18n/ar/"));
  assert.ok(!html.includes("Insufficient agency credit") && !html.includes("صفحات القائمة"));

  for (const [lang, url] of Object.entries(files)) {
    const data = JSON.parse(readFileSync(join(dir, url), "utf8")) as Files;
    const src = sourceDictionaries(lang);
    assert.deepEqual(data.dict, JSON.parse(JSON.stringify(src.dict)), `${lang} : toutes les entrées, pluriels compris`);
    assert.deepEqual(data.rx.map(([source, flags, text]) => [source, flags, text]), src.rx.map(([rx, text]) => [rx.source, rx.flags, text]), `${lang} : motifs dans le même ordre`);
  }
  const en = JSON.parse(readFileSync(join(dir, files.en), "utf8")) as Files;
  assert.equal(en.dict["Pages de la liste"], "List pages");
  // Motif rechargé comme le fait ensureLang : un texte du serveur avec paramètres trouve sa traduction.
  const rows = en.rx.map(([source, flags, text]) => [new RegExp(source, flags), text] as const);
  const message = "Le budget minimum est de 5 000 DA";
  const hit = rows.find(([rx]) => rx.test(message));
  assert.ok(hit, message);
  assert.equal(message.replace(hit[0], hit[1]), "The minimum budget is 5 000 DA");

  // Même contenu, même nom (le cache du navigateur reste valable d'une construction à l'autre).
  execFileSync(process.execPath, ["web/build.mjs", page], { cwd: ROOT, stdio: "pipe" });
  assert.equal(/const I18N_FILES = (\{[^;]*\});/.exec(readFileSync(page, "utf8"))![1], JSON.stringify(files));
});

test("dictionnaires : gardés un an par le navigateur, sans être redemandés (next.config.ts)", async () => {
  const rules = await nextConfig.headers!();
  const rule = rules.find((r) => r.source === "/i18n/:file*");
  assert.equal(rule?.headers.find((h) => h.key === "Cache-Control")?.value, "public, max-age=31536000, immutable");
});
