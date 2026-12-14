// Commandes du workflow .github/workflows/staging.yml (logique dans scripts/staging.ts) :
//   lire-env <deployer|verifier|tester>
//                                 lit le secret STAGING_ENV, masque chaque valeur dans les journaux, refuse ce qui manque
//                                 ou serait dangereux (clé Chargily réelle…), puis passe les clés aux étapes suivantes
//   projet-vercel                 crée ou met à jour le projet Vercel du staging et les variables du site
//   config-vercel [fichier]       retire la tâche planifiée du vercel.json construit pour le staging (offre gratuite)
//   page-de-garde <dossier>       écrit la toute première mise en ligne du projet (page statique, voir placeholderHtml)
//   chercher-secrets <dossier>…   échoue si une valeur secrète se trouve dans les fichiers construits
//   url-deploiement               lit la sortie de « vercel deploy » sur l'entrée standard et écrit l'adresse du déploiement
//   verifier [adresse]            contrôle l'adresse publique du staging, ou celle donnée (pages, en-têtes, état, secrets)
//   tester [adresse]              parcours automatiques sur le staging, ou sur l'adresse donnée (scripts/staging-tests.ts)
//   releve                        appelle le relevé des vues du staging (workflow staging-releve.yml) ; sans STAGING_ENV,
//                                 ne fait rien et réussit (dépôt sans staging)
// Aucune valeur de clé n'est jamais affichée : seuls les noms le sont.
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  KNOWN_KEYS, STAGING_REGION, VercelApiError, deploymentUrlFrom, githubEnvLines, maskCommands, parseStagingEnv,
  placeholderHtml, prepareVercelProject, runStagingViews, secretNeedles, secretsInDirectory, stagingCronSecret,
  stagingDomain, stagingProblems, stagingSummary, stagingVercelConfig, verifyStaging, type StagingEnv,
} from "./staging";

const fail = (message: string): never => {
  console.log(`::error::${message}`);
  process.exit(1);
};

/** Clés connues déjà passées par lire-env aux étapes suivantes. */
function envFromProcess(): StagingEnv {
  const env: StagingEnv = {};
  for (const key of KNOWN_KEYS) if (process.env[key]) env[key] = process.env[key]!;
  return env;
}

/** Variables pour les étapes suivantes du même job ($GITHUB_ENV). */
function exportToSteps(vars: Record<string, string>) {
  if (!process.env.GITHUB_ENV) return;
  appendFileSync(process.env.GITHUB_ENV, githubEnvLines(vars, `FIN_${randomBytes(16).toString("hex")}`));
}

/** Résumé affiché sur la page de l'exécution du workflow. */
function summary(markdown: string) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}

const [command, ...args] = process.argv.slice(2);

if (command === "lire-env") {
  const mode = (["verifier", "tester"] as const).find((m) => m === args[0]) ?? "deployer";
  const text = process.env.STAGING_ENV ?? "";
  if (!text.trim()) {
    fail("Le secret STAGING_ENV est absent ou vide. Dans GitHub : Settings, Secrets and variables, Actions, New repository secret, nom STAGING_ENV, une ligne CLÉ=valeur par clé (liste dans le README, section Staging).");
  }
  const { env, problems, unknown } = parseStagingEnv(text);
  // Masquage avant tout autre affichage, valeurs dérivées comprises (secret de la tâche planifiée, mot de passe de la base).
  process.stdout.write(maskCommands([...Object.values(env), stagingCronSecret(env), ...secretNeedles(env).map((n) => n.text)]));
  for (const key of unknown) console.log(`::warning::${key} n'est pas une clé connue du staging : ignorée.`);
  const all = [...problems, ...stagingProblems(env, mode)];
  console.log(`Clés lues : ${Object.keys(env).sort().join(", ") || "aucune"}`);
  for (const line of stagingSummary(env)) console.log(line);
  if (all.length) {
    for (const problem of all) console.log(`::error::${problem}`);
    fail("STAGING_ENV incomplet ou invalide : rien n'a été modifié.");
  }
  const known = Object.fromEntries(Object.entries(env).filter(([key]) => KNOWN_KEYS.includes(key)));
  exportToSteps({ ...known, STAGING_DOMAIN: stagingDomain(env), CRON_SECRET: stagingCronSecret(env) });
  summary(`### Clés du staging\n\n${stagingSummary(env).map((line) => `- ${line}`).join("\n")}`);
} else if (command === "projet-vercel") {
  try {
    const project = await prepareVercelProject(envFromProcess());
    console.log(project.created ? "Projet Vercel créé." : "Projet Vercel existant.");
    console.log(`Variables du site envoyées : ${project.envSet.join(", ")}`);
    if (project.envRemoved.length) console.log(`Variables retirées (absentes de STAGING_ENV) : ${project.envRemoved.join(", ")}`);
    if (project.firstDeployment) console.log("Aucun déploiement encore : la première mise en ligne sera la page de garde.");
    if (project.region) console.log(`Fonctions dans la région ${project.region} (Francfort), près de la base.`);
    else console.log(`::warning::Vercel a refusé la région ${STAGING_REGION} (offre gratuite) : les fonctions restent dans la région par défaut du compte, plus loin de la base. Le staging marche, en répondant plus lentement.`);
    exportToSteps({ VERCEL_ORG_ID: project.orgId, VERCEL_PROJECT_ID: project.projectId, STAGING_PREMIER: project.firstDeployment ? "1" : "0" });
  } catch (err) {
    fail(err instanceof VercelApiError ? err.message : `Projet Vercel : ${(err as Error).message}`);
  }
} else if (command === "config-vercel") {
  const file = args[0] ?? "vercel.json";
  const { config, removed } = stagingVercelConfig(readFileSync(file, "utf8"));
  writeFileSync(file, config);
  console.log(`${file} du staging : ${removed ? `${removed} tâche${removed > 1 ? "s" : ""} planifiée${removed > 1 ? "s" : ""} retirée${removed > 1 ? "s" : ""}` : "aucune tâche planifiée"} (relevé des vues par GitHub Actions, staging-releve.yml).`);
} else if (command === "page-de-garde") {
  const dir = args[0] ?? fail("Dossier de la page de garde manquant.");
  mkdirSync(join(dir, ".vercel/output/static"), { recursive: true });
  writeFileSync(join(dir, ".vercel/output/config.json"), `${JSON.stringify({ version: 3 })}\n`);
  writeFileSync(join(dir, ".vercel/output/static/index.html"), placeholderHtml(stagingDomain(envFromProcess())));
  console.log(`Page de garde écrite dans ${dir}/.vercel/output.`);
} else if (command === "chercher-secrets") {
  if (!args.length) fail("Indiquez le ou les dossiers à contrôler.");
  const needles = secretNeedles(envFromProcess());
  if (!needles.length) fail("Aucune valeur secrète à chercher : lire-env doit passer avant ce contrôle.");
  let leaks = 0;
  for (const dir of args) {
    const { files, found } = await secretsInDirectory(dir, needles);
    for (const item of found) console.log(`::error::${item.keys.join(", ")} trouvé dans ${join(dir, item.file)}`);
    leaks += found.length;
    console.log(`${dir} : ${files} fichiers lus, ${found.length ? `${found.length} avec un secret` : "aucun secret"} (${needles.length} valeurs cherchées).`);
  }
  if (leaks) fail("Une valeur secrète est dans les fichiers construits : rien n'est mis en ligne.");
} else if (command === "url-deploiement") {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const url = deploymentUrlFrom(Buffer.concat(chunks).toString("utf8"));
  if (!url) fail("Adresse du déploiement introuvable dans la sortie de vercel deploy.");
  console.log(url);
} else if (command === "verifier") {
  // Adresse contrôlée : celle du staging, ou une autre donnée en argument (un déploiement précis, un serveur local).
  const env = envFromProcess();
  const base = args[0] ?? `https://${stagingDomain(env)}`;
  const checks = await verifyStaging(base, secretNeedles(env));
  const lines = checks.map((check) => `${check.ok ? (check.warning ? "⚠️" : "✅") : "❌"} ${check.label}`);
  for (const line of lines) console.log(line);
  summary(`### Contrôle de ${base}\n\n${lines.map((line) => `- ${line}`).join("\n")}`);
  if (checks.some((check) => !check.ok)) fail(`Le staging ne passe pas tous les contrôles : ${base}`);
  console.log(`Staging vérifié : ${base}`);
} else if (command === "tester") {
  // Adresse testée : celle du staging, ou une autre donnée en argument (serveur local pour l'essai).
  const env = envFromProcess();
  const base = args[0] ?? `https://${stagingDomain(env)}`;
  const { openDb } = await import("./db");
  const { runStagingTests, testsSummary } = await import("./staging-tests");
  const { db, close } = await openDb();
  let results: Awaited<ReturnType<typeof runStagingTests>>;
  try {
    results = await runStagingTests({ base, env, db, log: (line) => console.log(line) });
  } finally {
    await close();
  }
  const report = testsSummary(results);
  summary(report);
  console.log(`\n${report.split("\n")[0].replace(/^### /, "")}`);
  const failed = results.filter((r) => r.status === "echec").length;
  if (failed) fail(`${failed} test${failed > 1 ? "s" : ""} du staging en échec : ${base}`);
  console.log(`Tests du staging terminés : ${base}`);
} else if (command === "releve") {
  // Workflow planifié : il tourne aussi sur un dépôt sans staging (copie, staging pas encore créé) et réussit alors sans rien faire.
  const text = process.env.STAGING_ENV ?? "";
  if (!text.trim()) {
    console.log("::notice::Pas de secret STAGING_ENV : aucun staging à relever.");
    process.exit(0);
  }
  const { env } = parseStagingEnv(text);
  process.stdout.write(maskCommands([...Object.values(env), stagingCronSecret(env), ...secretNeedles(env).map((n) => n.text)]));
  const result = await runStagingViews(env);
  const mark = result.ok ? (result.warning ? "⚠️" : "✅") : "❌";
  console.log(result.warning ? `::warning::${result.label}` : `${mark} ${result.label}`);
  summary(`### Relevé des vues du staging\n\n- ${mark} ${result.label}`);
  if (!result.ok) fail(result.label);
} else {
  fail(`Commande inconnue : ${command ?? "(aucune)"}. Voir l'en-tête de scripts/staging.mts.`);
}
