// Polices (app/theme.css) : une seule copie, servie à /fonts pour l'accueil comme pour /espace, préchargée et gardée en
// cache ; /espace demande aussi ses données (/api/state) dès son en-tête.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import nextConfig from "../next.config";

const ROOT = join(import.meta.dirname, "..");
const FONTSOURCE = join(ROOT, "node_modules", "@fontsource-variable");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const themeFonts = () => [...read("app/theme.css").matchAll(/url\("\/fonts\/([^"]+\.woff2)"\)/g)].map((m) => m[1]);
const latin = (files: string[]) => files.filter((f) => f.endsWith("-latin-wght-normal.woff2")).sort();

test("polices de app/theme.css : quatre fichiers Fontsource, les deux latins préchargés par l'accueil", () => {
  const files = themeFonts();
  assert.equal(files.length, 4);
  for (const f of files) assert.ok(readdirSync(FONTSOURCE).some((pkg) => existsSync(join(FONTSOURCE, pkg, "files", f))), f);
  const preloaded = [...read("app/[lang]/layout.tsx").matchAll(/<link rel="preload" href="\/fonts\/([^"]+)" as="font"/g)].map((m) => m[1]);
  assert.deepEqual(preloaded.sort(), latin(files));
  assert.deepEqual(latin(files), ["geist-latin-wght-normal.woff2", "plus-jakarta-sans-latin-wght-normal.woff2"]);
});

test("polices : gardées en cache par le navigateur (next.config.ts)", async () => {
  const rules = await nextConfig.headers!();
  const fonts = rules.find((r) => r.source === "/fonts/:file*");
  const cache = fonts?.headers.find((h) => h.key === "Cache-Control")?.value ?? "";
  assert.ok(Number(/max-age=(\d+)/.exec(cache)?.[1]) >= 86_400, cache);
});

const dir = mkdtempSync(join(tmpdir(), "cb-fonts-"));
after(() => rmSync(dir, { recursive: true, force: true }));

test("/espace : polices à /fonts (plus en data:), préchargées avec les données de la session", () => {
  const file = join(dir, "espace.html");
  execFileSync(process.execPath, ["web/build.mjs", file], { cwd: ROOT, stdio: "pipe" });
  const html = readFileSync(file, "utf8");
  assert.ok(!html.includes("data:font/"), "aucune police intégrée en base64");
  const files = themeFonts();
  for (const f of files) assert.ok(html.includes(`/fonts/${f}`), f);
  const preloads = [...html.matchAll(/<link rel="preload" href="([^"]+)" as="(\w+)"[^>]*crossorigin="anonymous" \/>/g)].map((m) => `${m[2]} ${m[1]}`);
  assert.deepEqual(preloads, [...latin(files).map((f) => `font /fonts/${f}`), "fetch /api/state"]);
  // Préchargements dans l'en-tête, avant la feuille de style et le script de l'application.
  assert.ok(html.indexOf('rel="preload"') < html.indexOf("<style>") && html.indexOf("<style>") < html.indexOf("</head>"));
  // Copies servies par le site : identiques aux fichiers de Fontsource.
  for (const f of files) {
    const source = readdirSync(FONTSOURCE).map((pkg) => join(FONTSOURCE, pkg, "files", f)).find((p) => existsSync(p))!;
    assert.ok(readFileSync(join(ROOT, "public", "fonts", f)).equals(readFileSync(source)), f);
  }
});
