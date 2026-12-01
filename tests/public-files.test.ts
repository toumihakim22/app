// Fichiers publics du dépôt et de l'application en ligne : aucun mot de passe de démonstration (ils ne sont que dans la
// version autonome et dans les données d'exemple), aucun numéro fiscal d'exemple, et le script qui crée le vrai compte
// administrateur refuse un mot de passe de démonstration.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DEMO_ACCOUNTS } from "../web/offline/seed";

const ROOT = join(import.meta.dirname, "..");
const DEMO_PASSWORDS = [...new Set(DEMO_ACCOUNTS.map((d) => d.password))];
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const filesUnder = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true, recursive: true })
  .filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(ROOT.length + 1));

test("mots de passe de démonstration : ni dans l'application en ligne, ni dans le README ou .env.example", () => {
  assert.deepEqual(DEMO_PASSWORDS.sort(), ["AdminClip2026", "Clipboost2026"]);
  // web/src forme l'application servie à tous les visiteurs (public/espace.html) ; app et components, l'accueil.
  const files = [...filesUnder("web/src"), ...filesUnder("app"), ...filesUnder("components"), "README.md", ".env.example"];
  assert.ok(files.length > 50);
  for (const f of files) for (const pwd of DEMO_PASSWORDS) assert.ok(!read(f).includes(pwd), `${pwd} dans ${f}`);
});

test(".env.example : aucun identifiant fiscal ni raison sociale d'exemple", () => {
  const company = read(".env.example").split("\n").filter((l) => /COMPANY_(NAME|ADDRESS|TAX_ID)=/.test(l));
  assert.equal(company.length, 6, "trois variables et leur format");
  for (const l of company) assert.ok(!/\d/.test(l.split("=")[1]) && !/SARL|SPA|EURL|ClipBoost/.test(l), l);
});

test("compte administrateur : un mot de passe de démonstration est refusé avant toute écriture", () => {
  for (const password of DEMO_PASSWORDS) {
    // Base injoignable : si le refus venait trop tard, le script échouerait autrement, en voulant s'y connecter.
    const r = spawnSync(process.execPath, ["--import", "tsx", "scripts/seed.mts"], {
      cwd: ROOT, encoding: "utf8", timeout: 60_000,
      env: { ...process.env, ADMIN_EMAIL: "equipe@essai.invalid", ADMIN_PASSWORD: password, DATABASE_URL: "postgres://x:y@127.0.0.1:1/aucune", NODE_ENV: "production" },
    });
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /ADMIN_PASSWORD est un mot de passe de démonstration/);
  }
});
