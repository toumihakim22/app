// Démarrage de production (après npm run build) : sans configuration valide, `next start` doit s'arrêter aussitôt avec
// la liste des problèmes (instrumentation.ts, lib/server/config.ts) ; avec une configuration complète, il doit servir le
// site, avec ses en-têtes de sécurité (lib/security-headers.ts) et la politique de contenu de /espace (web/build.mjs).
// Lancement : node scripts/check-production-start.mjs (la CI le lance après le build de production).
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const NEXT = require.resolve("next/dist/bin/next");
const PORT = 3190;
const REQUIRED = ["DATABASE_URL", "RESEND_API_KEY", "EMAIL_FROM", "CRON_SECRET", "APP_URL", "CHARGILY_SECRET_KEY", "VERCEL_ENV"];
const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !REQUIRED.includes(k)));

function start(env) {
  const child = spawn(process.execPath, [NEXT, "start", "-p", String(PORT)], { env: { ...base, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  return { child, output: () => output };
}

const fail = (message, output) => {
  console.error(`✗ ${message}\n${output}`);
  process.exit(1);
};

// 1. Sans configuration : arrêt avec le code 1 et la liste des variables manquantes.
{
  const { child, output } = start({});
  const code = await new Promise((resolve) => {
    const timer = setTimeout(() => (child.kill("SIGKILL"), resolve("délai dépassé")), 60_000);
    child.on("exit", (c) => (clearTimeout(timer), resolve(c)));
  });
  if (code !== 1) fail(`sans configuration, next start devait s'arrêter avec le code 1 (reçu : ${code})`, output());
  for (const name of ["DATABASE_URL", "RESEND_API_KEY", "EMAIL_FROM", "CRON_SECRET"]) {
    if (!output().includes(`${name} manquante`)) fail(`message attendu pour ${name}`, output());
  }
  console.log("✓ sans configuration : démarrage refusé (code 1), variables manquantes listées");
}

// 2. Configuration complète (valeurs factices : la page d'accueil n'interroge pas la base) : le site répond.
{
  const { child, output } = start({
    DATABASE_URL: "postgres://ci:ci@127.0.0.1:5/ci",
    RESEND_API_KEY: "re_ci_demarrage",
    EMAIL_FROM: "ClipBoost <no-reply@exemple.dz>",
    CRON_SECRET: "secret-de-la-ci-0123456789",
  });
  let status = 0;
  for (let i = 0; i < 60 && status !== 200 && child.exitCode === null; i++) {
    await new Promise((r) => setTimeout(r, 1_000));
    status = await fetch(`http://127.0.0.1:${PORT}/`).then((r) => r.status, () => 0);
  }
  if (status !== 200) {
    child.kill("SIGTERM");
    fail(`avec une configuration complète, la page d'accueil devait répondre 200 (reçu : ${status || "aucune réponse"})`, output());
  }
  console.log("✓ configuration complète : le site répond (200)");

  // 3. En-têtes de sécurité servis : toutes les réponses ; politique de contenu sur les pages seulement (pas sur /api).
  const problems = [];
  const expect = (label, ok) => ok || problems.push(label);
  // Accueil en trois langues (/, /en, /ar) : chaque version porte les mêmes en-têtes.
  const pages = { "/": 200, "/en": 200, "/ar": 200, "/espace": 200, "/page-introuvable": 404, "/api/health": 503 };
  const bodies = {};
  for (const [path, code] of Object.entries(pages)) {
    const res = await fetch(`http://127.0.0.1:${PORT}${path}`);
    bodies[path] = await res.text();
    const h = (name) => res.headers.get(name) ?? "";
    expect(`${path} : statut ${res.status} au lieu de ${code}`, res.status === code);
    expect(`${path} : Strict-Transport-Security`, /^max-age=\d{8,}; includeSubDomains$/.test(h("strict-transport-security")));
    expect(`${path} : X-Content-Type-Options`, h("x-content-type-options") === "nosniff");
    expect(`${path} : X-Frame-Options`, h("x-frame-options") === "DENY");
    expect(`${path} : Permissions-Policy`, h("permissions-policy").includes("camera=()"));
    expect(`${path} : Cross-Origin-Opener-Policy`, h("cross-origin-opener-policy") === "same-origin");
    expect(`${path} : Cross-Origin-Resource-Policy`, h("cross-origin-resource-policy") === "same-origin");
    expect(`${path} : X-Powered-By absent`, !res.headers.has("x-powered-by"));
    const csp = h("content-security-policy");
    if (path.startsWith("/api/")) {
      expect(`${path} : pas de politique de contenu`, !csp);
      expect(`${path} : Cache-Control no-store`, h("cache-control") === "no-store");
    } else {
      expect(`${path} : politique de contenu`, csp.includes("frame-ancestors 'none'") && csp.includes("object-src 'none'"));
      expect(`${path} : politique de contenu de production (sans eval)`, csp.includes("script-src 'self' 'unsafe-inline';") && !csp.includes("unsafe-eval"));
    }
  }
  // /espace : sa balise <meta> permet ses scripts en ligne, et eux seuls, par leur empreinte.
  const page = bodies["/espace"];
  const meta = /<meta http-equiv="Content-Security-Policy" content="script-src ([^;"]+);/.exec(page);
  const hashes = [...page.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(([, body]) => `'sha256-${createHash("sha256").update(body).digest("base64")}'`);
  expect("/espace : balise <meta> de la politique de contenu", meta && meta.index < page.indexOf("<script"));
  expect("/espace : empreintes de ses scripts", meta && hashes.length === 3 && meta[1] === hashes.join(" "));
  child.kill("SIGTERM");
  if (problems.length) fail(`en-têtes de sécurité :\n- ${problems.join("\n- ")}`, "");
  console.log("✓ en-têtes de sécurité servis (HSTS, politique de contenu des pages et de /espace, Permissions-Policy, COOP, CORP)");
}
