// Démarrage de production (après npm run build) : sans configuration valide, `next start` doit s'arrêter aussitôt avec
// la liste des problèmes (instrumentation.ts, lib/server/config.ts) ; avec une configuration complète, il doit servir le
// site. Lancement : node scripts/check-production-start.mjs (la CI le lance après le build de production).
import { spawn } from "node:child_process";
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
  child.kill("SIGTERM");
  if (status !== 200) fail(`avec une configuration complète, la page d'accueil devait répondre 200 (reçu : ${status || "aucune réponse"})`, output());
  console.log("✓ configuration complète : le site répond (200)");
}
