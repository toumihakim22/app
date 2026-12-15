// Commandes du workflow .github/workflows/staging.yml (logique dans scripts/staging.ts) :
//   lire-env <deployer|verifier|tester>
//                                 lit le secret STAGING_ENV et les secrets à part (STAGING_YOUTUBE_API_KEY…,
//                                 withSeparateSecrets), masque chaque valeur dans les journaux, refuse ce qui manque ou
//                                 serait dangereux (clé Chargily réelle…), choisit l'adresse du staging (STAGING_DOMAIN,
//                                 sinon celle du compte Vercel), puis passe les clés aux étapes suivantes
//   projet-vercel                 crée ou met à jour le projet Vercel du staging et les variables du site
//   config-vercel [fichier]       retire la tâche planifiée du vercel.json construit pour le staging (offre gratuite)
//                                 et y ajoute l'en-tête noindex (copie de test jamais indexée)
//   page-de-garde <dossier>       écrit la toute première mise en ligne du projet (page statique, voir placeholderHtml)
//   chercher-secrets <dossier>…   échoue si une valeur secrète se trouve dans les fichiers construits
//   url-deploiement               lit la sortie de « vercel deploy » sur l'entrée standard et écrit l'adresse du déploiement
//   verifier [adresse]            contrôle l'adresse publique du staging, ou celle donnée (pages, en-têtes, état, secrets)
//   tester [adresse]              parcours automatiques sur le staging, ou sur l'adresse donnée (scripts/staging-tests.ts),
//                                 après avoir vérifié que l'adresse du staging mène bien à son projet Vercel
//   releve                        appelle le relevé des vues du staging (workflow staging-releve.yml), avec la même
//                                 vérification ; sans STAGING_ENV, ne fait rien et réussit (dépôt sans staging)
// Aucune valeur de clé n'est jamais affichée : seuls les noms le sont.
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  KNOWN_KEYS, STAGING_REGION, VercelApiError, deploymentUrlFrom, githubEnvLines, maskCommands, parseStagingEnv,
  placeholderHtml, prepareVercelProject, resolveStagingDomain, runStagingViews, secretNeedles, secretsInDirectory,
  separateSecretName, stagingAddressOwned, stagingCronSecret, stagingDomain, stagingProblems, stagingSummary,
  stagingVercelConfig, verifyStaging, withSeparateSecrets, type StagingEnv,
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
  const parsed = parseStagingEnv(text);
  // Clés ajoutées plus tard, chacune dans son propre secret : elles remplacent la ligne de STAGING_ENV.
  const separate = withSeparateSecrets(parsed.env, process.env);
  const env = separate.env;
  // Masquage avant tout autre affichage, valeurs dérivées comprises (secret de la tâche planifiée, mot de passe de la base).
  process.stdout.write(maskCommands([...Object.values(env), stagingCronSecret(env), ...secretNeedles(env).map((n) => n.text)]));
  for (const key of parsed.unknown) console.log(`::warning::${key} n'est pas une clé connue du staging : ignorée.`);
  const all = [...parsed.problems, ...separate.problems, ...stagingProblems(env, mode)];
  console.log(`Clés lues : ${Object.keys(env).sort().join(", ") || "aucune"}`);
  for (const key of separate.used) {
    console.log(`${key} : lue dans le secret ${separateSecretName(key)}${parsed.env[key] ? ", à la place de la ligne de STAGING_ENV" : ""}.`);
  }
  // Adresse du staging : STAGING_DOMAIN, sinon celle du compte Vercel du jeton (jamais une adresse supposée).
  if (!all.length) {
    try {
      env.STAGING_DOMAIN = await resolveStagingDomain(env);
    } catch (err) {
      all.push(err instanceof VercelApiError ? err.message : `Adresse du staging : ${(err as Error).message}`);
    }
  }
  for (const line of stagingSummary(env)) console.log(line);
  if (all.length) {
    for (const problem of all) console.log(`::error::${problem}`);
    fail("Clés du staging incomplètes ou invalides (STAGING_ENV ou un secret à part) : rien n'a été modifié.");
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
    if (project.placeholderNeeded) console.log("Page de garde à mettre en ligne : premier déploiement du projet, ou adresse du staging changée.");
    if (project.region) console.log(`Fonctions dans la région ${project.region} (Francfort), près de la base.`);
    else console.log(`::warning::Vercel a refusé la région ${STAGING_REGION} (offre gratuite) : les fonctions restent dans la région par défaut du compte, plus loin de la base. Le staging marche, en répondant plus lentement.`);
    exportToSteps({ VERCEL_ORG_ID: project.orgId, VERCEL_PROJECT_ID: project.projectId, STAGING_PAGE_DE_GARDE: project.placeholderNeeded ? "1" : "0" });
  } catch (err) {
    fail(err instanceof VercelApiError ? err.message : `Projet Vercel : ${(err as Error).message}`);
  }
} else if (command === "config-vercel") {
  const file = args[0] ?? "vercel.json";
  const { config, removed } = stagingVercelConfig(readFileSync(file, "utf8"));
  writeFileSync(file, config);
  console.log(`${file} du staging : ${removed ? `${removed} tâche${removed > 1 ? "s" : ""} planifiée${removed > 1 ? "s" : ""} retirée${removed > 1 ? "s" : ""}` : "aucune tâche planifiée"} (relevé des vues par GitHub Actions, staging-releve.yml), en-tête noindex ajouté.`);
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
  // Comptes, codes et secret du relevé ne partent que vers le projet du staging de ce compte Vercel.
  if (!args[0] && env.VERCEL_TOKEN) {
    const owned = await stagingAddressOwned(env, stagingDomain(env)).catch((err: Error) => fail(err instanceof VercelApiError ? err.message : `Adresse du staging : ${err.message}`));
    if (!owned.ok) fail(owned.label);
    console.log(`Adresse contrôlée : ${owned.label}.`);
  }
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
  const domain = await resolveStagingDomain(env).catch((err: Error) => fail(err instanceof VercelApiError ? err.message : `Adresse du staging : ${err.message}`));
  // Le secret ne part que vers le projet du staging de ce compte Vercel ; pas encore déployé : rien à relever.
  if (env.VERCEL_TOKEN) {
    const owned = await stagingAddressOwned(env, domain).catch((err: Error) => fail(err instanceof VercelApiError ? err.message : `Adresse du staging : ${err.message}`));
    if (!owned.ok && owned.missing) {
      console.log(`::warning::Relevé des vues : ${owned.label}`);
      summary(`### Relevé des vues du staging\n\n- ⚠️ ${owned.label}`);
      process.exit(0);
    }
    if (!owned.ok) fail(owned.label);
  }
  const result = await runStagingViews({ ...env, STAGING_DOMAIN: domain });
  const mark = result.ok ? (result.warning ? "⚠️" : "✅") : "❌";
  console.log(result.warning ? `::warning::${result.label}` : `${mark} ${result.label}`);
  summary(`### Relevé des vues du staging\n\n- ${mark} ${result.label}`);
  if (!result.ok) fail(result.label);
} else {
  fail(`Commande inconnue : ${command ?? "(aucune)"}. Voir l'en-tête de scripts/staging.mts.`);
}
