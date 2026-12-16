// Outils du staging (scripts/staging.ts, workflow .github/workflows/staging.yml) : lecture du secret STAGING_ENV sans
// jamais citer une valeur, refus d'une clé Chargily réelle et des clés qui empêcheraient le site de démarrer, variables
// envoyées au site (et celles qui restent dans GitHub), masquage dans les journaux, recherche des secrets dans les
// fichiers construits et dans ce que sert le site, préparation du projet Vercel (API simulée, région refusée par l'offre
// gratuite), contrôle d'une adresse (vrai serveur HTTP local), vercel.json du staging sans tâche planifiée, boîte unique
// des emails, double authentification de l'équipe facultative, appel du relevé des vues, et outils des tests
// automatiques (session, codes, mots de passe). Les valeurs ci-dessous sont des valeurs de test, pas des clés.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { codeKey, hashCode } from "../lib/server/codes";
import { adminTwoFactorOptional, emailRedirect, productionConfigErrors } from "../lib/server/config";
import { strongEnough } from "../lib/server/rules";
import {
  KNOWN_KEYS, SEPARATE_KEYS, VercelApiError, appEnvFor, assetPaths, defaultStagingDomain, deploymentUrlFrom,
  githubEnvLines, maskCommands, parseStagingEnv, prepareVercelProject, resolveStagingDomain, runStagingViews,
  secretNeedles, secretsIn, secretsInDirectory, separateSecretName, stagingAddressOwned, stagingAdmin2faOptional,
  stagingCronSecret, stagingDomain, stagingEmailBox, stagingProblems, stagingSummary, stagingVercelConfig, verifyStaging,
  withSeparateSecrets, type StagingEnv,
} from "../scripts/staging";
import { ApiSession, codeFromHash, testerPassword, testsSummary } from "../scripts/staging-tests";

/** Clés complètes de test (aucune n'est une vraie clé), avec l'adresse que lire-env choisit pour l'équipe « equipe-test ». */
const FULL: StagingEnv = {
  STAGING_DOMAIN: "loop-staging-equipe-test.vercel.app",
  VERCEL_TOKEN: "jeton_vercel_de_test_0123456789",
  DATABASE_URL: "postgresql://staging:mot-de-passe-base-test@base.example.test/clipboost?sslmode=require",
  RESEND_API_KEY: "re_cle_resend_de_test_0123",
  EMAIL_FROM: "LOOP Test <test@example.test>",
  ADMIN_EMAIL: "equipe@example.test",
  ADMIN_PASSWORD: "mot-de-passe-equipe-test",
  YOUTUBE_API_KEY: "cle-youtube-de-test-0123456789",
  CHARGILY_SECRET_KEY: "test_sk_cle_chargily_de_test",
  R2_SECRET_ACCESS_KEY: "secret-r2-de-test-0123456789",
};

test("STAGING_ENV : lignes, commentaires, guillemets, valeurs vides, sans jamais citer une ligne fautive", () => {
  const text = "﻿# Clés du staging\r\nVERCEL_TOKEN=abc=def==\r\n\r\nexport EMAIL_FROM=\"LOOP Test <t@example.test>\"\nADMIN_EMAIL='a@example.test'\nRESEND_API_KEY=\nre_valeur_collee_sans_nom\nmauvais-nom=valeur-secrete-1\nAUTRE_CLE=x\nVERCEL_TOKEN=deux\n";
  const { env, problems, unknown } = parseStagingEnv(text);
  assert.deepEqual(env, { VERCEL_TOKEN: "abc=def==", EMAIL_FROM: "LOOP Test <t@example.test>", ADMIN_EMAIL: "a@example.test", AUTRE_CLE: "x" });
  assert.deepEqual(unknown, ["AUTRE_CLE"]);
  assert.equal(problems.length, 3);
  assert.match(problems[0], /^Ligne 7 : pas de signe « = »/);
  assert.match(problems[1], /^Ligne 8 : nom de clé invalide/);
  assert.match(problems[2], /VERCEL_TOKEN apparaît deux fois/);
  // Une valeur collée sans son nom ou sous un nom invalide n'apparaît dans aucun message.
  assert.ok(!problems.join("\n").includes("re_valeur_collee_sans_nom"));
  assert.ok(!problems.join("\n").includes("valeur-secrete-1"));
});

test("STAGING_ENV : clés complètes acceptées, clés manquantes nommées, règles de démarrage du site appliquées", () => {
  assert.deepEqual(stagingProblems(FULL, "deployer"), []);
  const missing = stagingProblems({ VERCEL_TOKEN: FULL.VERCEL_TOKEN }, "deployer");
  assert.deepEqual(missing, ["Clés manquantes dans STAGING_ENV : DATABASE_URL, RESEND_API_KEY, EMAIL_FROM, ADMIN_EMAIL, ADMIN_PASSWORD."]);
  const wrong = stagingProblems({ ...FULL, VERCEL_TOKEN: "jeton-avec-tirets", DATABASE_URL: "mysql://x", ADMIN_EMAIL: "pas-une-adresse", ADMIN_PASSWORD: "court", RESEND_API_KEY: "cle sans prefixe", EMAIL_FROM: "sans arobase", INSTAGRAM_ACCESS_TOKEN: "jeton-instagram-test" }, "deployer");
  assert.ok(wrong.some((p) => p.startsWith("VERCEL_TOKEN invalide")));
  assert.ok(wrong.some((p) => p.startsWith("DATABASE_URL invalide")));
  assert.ok(wrong.some((p) => p.startsWith("ADMIN_EMAIL invalide")));
  assert.ok(wrong.some((p) => p.startsWith("ADMIN_PASSWORD trop court")));
  assert.ok(wrong.some((p) => p.startsWith("Instagram : INSTAGRAM_ACCESS_TOKEN et INSTAGRAM_BUSINESS_ID vont ensemble")));
  // Règles de lib/server/config.ts, celles que le serveur applique à son démarrage.
  assert.ok(wrong.some((p) => p.startsWith("Site : RESEND_API_KEY invalide")));
  assert.ok(wrong.some((p) => p.startsWith("Site : EMAIL_FROM invalide")));
  assert.ok(!wrong.join("\n").includes("cle sans prefixe") && !wrong.join("\n").includes("jeton-avec-tirets"), "aucune valeur citée");
  // Base joignable depuis Internet : mot de passe absent ou court refusé, sans le citer.
  for (const url of ["postgresql://staging:postgres@base.example.test/clipboost", "postgresql://staging@base.example.test/clipboost"]) {
    const weak = stagingProblems({ ...FULL, DATABASE_URL: url }, "deployer");
    assert.ok(weak.some((p) => p.startsWith("DATABASE_URL : mot de passe de la base absent ou trop court")), url);
    assert.ok(!weak.join("\n").includes(":postgres@"), "mot de passe non cité");
  }
});

test("STAGING_ENV : une clé Chargily réelle est refusée, quelle que soit l'action ; une clé de test passe", () => {
  for (const mode of ["deployer", "verifier"] as const) {
    const problems = stagingProblems({ ...FULL, CHARGILY_SECRET_KEY: "live_sk_cle_reelle_de_test" }, mode);
    assert.ok(problems.some((p) => p.startsWith("CHARGILY_SECRET_KEY n'est pas une clé de test")), mode);
    assert.ok(!problems.join("\n").includes("live_sk_cle_reelle_de_test"));
  }
  assert.deepEqual(stagingProblems({ CHARGILY_SECRET_KEY: FULL.CHARGILY_SECRET_KEY, VERCEL_TOKEN: FULL.VERCEL_TOKEN }, "verifier"), []);
  assert.deepEqual(stagingProblems({ STAGING_DOMAIN: "staging.example.test" }, "verifier"), [], "le contrôle seul n'exige que l'adresse");
  const unknownAddress = stagingProblems({}, "verifier");
  assert.equal(unknownAddress.length, 1);
  assert.match(unknownAddress[0], /VERCEL_TOKEN \(ou STAGING_DOMAIN\)/);
  assert.ok(stagingProblems({ STAGING_DOMAIN: "https://staging.example.test/" }, "verifier")[0].startsWith("STAGING_DOMAIN invalide"));
});

test("secrets à part : une clé ajoutée sans retaper STAGING_ENV, valeur seule ou « CLÉ=valeur », la plus récente gagne", () => {
  const { YOUTUBE_API_KEY: _youtube, ...noYoutube } = FULL;
  // Clé absente de STAGING_ENV : ajoutée, espaces et retour à la ligne de fin retirés.
  const added = withSeparateSecrets(noYoutube, { STAGING_YOUTUBE_API_KEY: "  cle-youtube-a-part-0123456789\n" });
  assert.deepEqual(added, { env: { ...noYoutube, YOUTUBE_API_KEY: "cle-youtube-a-part-0123456789" }, problems: [], used: ["YOUTUBE_API_KEY"] });
  assert.ok(!("YOUTUBE_API_KEY" in noYoutube), "les clés de STAGING_ENV ne sont pas modifiées");
  // Clé déjà dans STAGING_ENV : le secret à part, plus récent, la remplace ; « CLÉ=valeur » et guillemets acceptés.
  for (const pasted of ['CHARGILY_SECRET_KEY="test_sk_nouvelle_cle_de_test"', "STAGING_CHARGILY_SECRET_KEY=test_sk_nouvelle_cle_de_test", "'test_sk_nouvelle_cle_de_test'"]) {
    const replaced = withSeparateSecrets(FULL, { STAGING_CHARGILY_SECRET_KEY: pasted });
    assert.equal(replaced.env.CHARGILY_SECRET_KEY, "test_sk_nouvelle_cle_de_test", pasted);
    assert.deepEqual(replaced.used, ["CHARGILY_SECRET_KEY"]);
  }
  // Secret absent ou vide (GitHub donne une valeur vide pour un secret qui n'existe pas) : rien ne change.
  assert.deepEqual(withSeparateSecrets(FULL, { STAGING_YOUTUBE_API_KEY: "", STAGING_CHARGILY_SECRET_KEY: "  \n" }), { env: FULL, problems: [], used: [] });
  // Seuls les secrets de SEPARATE_KEYS sont lus : ni les autres variables du processus, ni un STAGING_<clé> hors liste.
  assert.deepEqual(withSeparateSecrets(FULL, { YOUTUBE_API_KEY: "autre-valeur-0123", STAGING_VERCEL_TOKEN: "autre_jeton_0123" }).env, FULL);
  // Deux valeurs ou du texte autour : refusé, sans citer la valeur, et la ligne de STAGING_ENV reste en place.
  const messy = withSeparateSecrets(FULL, { STAGING_YOUTUBE_API_KEY: "cle-youtube-une 0123\ncle-youtube-deux" });
  assert.equal(messy.problems.length, 1);
  assert.match(messy.problems[0], /^STAGING_YOUTUBE_API_KEY : la valeur contient un espace ou un retour à la ligne/);
  assert.ok(!messy.problems[0].includes("cle-youtube-une"), "valeur non citée");
  assert.equal(messy.env.YOUTUBE_API_KEY, FULL.YOUTUBE_API_KEY);
  // Une clé Chargily réelle reste refusée, qu'elle arrive par STAGING_ENV ou par son propre secret.
  const live = withSeparateSecrets(FULL, { STAGING_CHARGILY_SECRET_KEY: "live_sk_cle_reelle_de_test" });
  for (const mode of ["deployer", "verifier", "tester"] as const) {
    assert.ok(stagingProblems(live.env, mode).some((p) => p.startsWith("CHARGILY_SECRET_KEY n'est pas une clé de test")), mode);
  }
  // Une clé prise à part est envoyée au site comme les autres, et masquée comme les autres (secretNeedles).
  assert.equal(appEnvFor(added.env).YOUTUBE_API_KEY, "cle-youtube-a-part-0123456789");
  assert.ok(secretNeedles(added.env).some((n) => n.key === "YOUTUBE_API_KEY" && n.text === "cle-youtube-a-part-0123456789"));
});

test("connexion avec Google ou Discord : l'identifiant et le secret vont ensemble, et le bilan dit si le bouton est proposé", () => {
  const google = withSeparateSecrets(FULL, { STAGING_GOOGLE_CLIENT_ID: "id-client-test.apps.googleusercontent.com", STAGING_GOOGLE_CLIENT_SECRET: "secret-client-google-de-test" });
  assert.deepEqual(google.used, ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);
  assert.deepEqual(stagingProblems(google.env, "deployer"), []);
  assert.deepEqual(Object.keys(appEnvFor(google.env)).filter((k) => k.startsWith("GOOGLE_")).sort(), ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"], "envoyées au site");
  const summary = stagingSummary(google.env).join("\n");
  assert.match(summary, /Connexion avec Google : clés présentes, bouton proposé/);
  assert.match(summary, /Connexion avec Discord : pas de clé, bouton caché/);
  // Une seule des deux valeurs : refusé avant tout déploiement (le bouton resterait caché sans rien dire), sans citer la valeur.
  const half = stagingProblems(withSeparateSecrets(FULL, { STAGING_DISCORD_CLIENT_ID: "123456789012345678" }).env, "deployer");
  assert.ok(half.includes("Discord : DISCORD_CLIENT_ID et DISCORD_CLIENT_SECRET vont ensemble ; donnez les deux ou aucun."));
  assert.ok(!half.join("\n").includes("123456789012345678"));
  assert.ok(stagingProblems({ ...FULL, GOOGLE_CLIENT_SECRET: "secret-client-google-de-test" }, "deployer").some((p) => p.startsWith("Google : GOOGLE_CLIENT_ID et GOOGLE_CLIENT_SECRET vont ensemble")));
});

test("secrets à part : chaque clé de SEPARATE_KEYS est passée par le workflow à lire-env, et aucune autre", () => {
  for (const key of SEPARATE_KEYS) assert.ok(KNOWN_KEYS.includes(key), key);
  const workflow = readFileSync(join(import.meta.dirname, "..", ".github", "workflows", "staging.yml"), "utf8");
  const step = workflow.slice(workflow.indexOf("- name: Clés du secret STAGING_ENV"), workflow.indexOf("lire-env"));
  const passed = [...step.matchAll(/^\s+([A-Z0-9_]+): \$\{\{ secrets\.([A-Z0-9_]+) \}\}$/gm)].map(([, name, secret]) => {
    assert.equal(name, secret, "chaque variable porte le nom de son secret");
    return name;
  });
  assert.deepEqual(passed.sort(), ["STAGING_ENV", ...SEPARATE_KEYS.map(separateSecretName)].sort());
  // Noms acceptés par GitHub : lettres, chiffres et « _ », sans le préfixe GITHUB_.
  for (const name of passed) assert.match(name, /^(?!GITHUB_)[A-Z][A-Z0-9_]*$/);
});

test("variables du site : clés du site seulement, adresse publique et secret de la tâche planifiée stable", () => {
  const app = appEnvFor(FULL);
  assert.deepEqual(Object.keys(app).sort(), ["ADMIN_2FA_OPTIONAL", "APP_URL", "CHARGILY_SECRET_KEY", "CRON_SECRET", "DATABASE_URL", "EMAIL_FROM", "RESEND_API_KEY", "YOUTUBE_API_KEY"]);
  assert.equal(app.APP_URL, `https://${FULL.STAGING_DOMAIN}`);
  assert.equal(appEnvFor({ ...FULL, STAGING_DOMAIN: "Staging.Example.test" }).APP_URL, "https://staging.example.test");
  // Adresse pas encore choisie (contrôle des clés) : aucune APP_URL, jamais une adresse supposée.
  const { STAGING_DOMAIN: _domain, ...noDomain } = FULL;
  assert.ok(!("APP_URL" in appEnvFor(noDomain)));
  assert.throws(() => stagingDomain(noDomain), /Adresse du staging inconnue/);
  // Jamais envoyés au site : jeton Vercel, compte de l'équipe, sauvegarde.
  for (const key of ["VERCEL_TOKEN", "ADMIN_EMAIL", "ADMIN_PASSWORD", "R2_SECRET_ACCESS_KEY"]) assert.ok(!(key in app), key);
  const cron = stagingCronSecret(FULL);
  assert.match(cron, /^[0-9a-f]{64}$/);
  assert.equal(stagingCronSecret({ ...FULL }), cron, "le même à chaque exécution");
  assert.notEqual(stagingCronSecret({ ...FULL, VERCEL_TOKEN: "autre_jeton_de_test_012345" }), cron);
  assert.equal(stagingCronSecret({ ...FULL, CRON_SECRET: "secret-donne-de-test-0123" }), "secret-donne-de-test-0123");
});

test("journaux : chaque valeur masquée, ligne par ligne, et variables passées sans ambiguïté", () => {
  assert.equal(maskCommands(["a%b", "", "l1\nl2"]), "::add-mask::a%25b\n::add-mask::l1%0Al2\n::add-mask::l1\n::add-mask::l2\n");
  assert.equal(githubEnvLines({ A: "1", B: "x\ny" }, "FIN"), "A<<FIN\n1\nFIN\nB<<FIN\nx\ny\nFIN\n");
  assert.throws(() => githubEnvLines({ A: "avant FIN après" }, "FIN"), /contient le délimiteur/);
});

test("secrets recherchés : chaque valeur, le mot de passe de la base seul, rien de trop court", () => {
  const needles = secretNeedles({ ...FULL, FACEBOOK_ACCESS_TOKEN: "court", APPLE_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\\nMIGTAgEAMBMGByqGSM49AgEG\\n-----END PRIVATE KEY-----" });
  const texts = needles.map((n) => n.text);
  assert.ok(texts.includes("mot-de-passe-base-test"));
  assert.ok(texts.includes(FULL.DATABASE_URL));
  assert.ok(texts.includes(stagingCronSecret(FULL)));
  assert.ok(texts.includes("MIGTAgEAMBMGByqGSM49AgEG"));
  assert.ok(!texts.includes("court"));
  assert.ok(!needles.some((n) => n.key === "EMAIL_FROM" || n.key === "ADMIN_EMAIL"), "adresses publiques non cherchées");
  assert.deepEqual(secretsIn("<script>const k='cle-youtube-de-test-0123456789'</script>", needles), ["YOUTUBE_API_KEY"]);
  assert.deepEqual(secretsIn("rien ici", needles), []);
  // Mot de passe court : seule l'adresse complète est cherchée, pas le mot « postgres » présent partout dans node_modules.
  const weakUrl = "postgresql://staging:postgres@base.example.test/clipboost";
  const weak = secretNeedles({ ...FULL, DATABASE_URL: weakUrl }).map((n) => n.text);
  assert.ok(weak.includes(weakUrl));
  assert.ok(!weak.includes("postgres"));
});

test("fichiers construits : un secret trouvé n'importe où dans l'arborescence, nommé par sa clé", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-staging-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "static/_next/chunks"), { recursive: true });
  writeFileSync(join(dir, "static/index.html"), "<html>rien</html>");
  writeFileSync(join(dir, "static/_next/chunks/a.js"), `var x="${FULL.RESEND_API_KEY}";`);
  writeFileSync(join(dir, "config.json"), "{}");
  const result = await secretsInDirectory(dir, secretNeedles(FULL));
  assert.equal(result.files, 3);
  assert.deepEqual(result.found, [{ file: join("static", "_next", "chunks", "a.js"), keys: ["RESEND_API_KEY"] }]);
});

test("adresse du déploiement lue dans la sortie de vercel deploy", () => {
  assert.equal(deploymentUrlFrom('{"url":"loop-staging-abc.vercel.app"}'), "https://loop-staging-abc.vercel.app");
  assert.equal(deploymentUrlFrom('{"deployment":{"url":"https://d-1.vercel.app"}}'), "https://d-1.vercel.app");
  assert.equal(deploymentUrlFrom("Vercel CLI\nhttps://loop-staging-xyz.vercel.app\n"), "https://loop-staging-xyz.vercel.app");
  assert.equal(deploymentUrlFrom("Erreur"), null);
  assert.deepEqual(assetPaths('<script src="/_next/static/a.js?v=1"></script><link href="/x.css" rel="stylesheet"><a href="/espace">e</a><script src="https://cdn.example.test/b.js"></script>'), ["/_next/static/a.js", "/x.css"]);
});

/** Serveur local qui imite le staging ; « leak » met une clé dans un script, « bare » retire les en-têtes, « open » ouvre l'API de l'équipe. */
async function fakeStaging(variant: "good" | "leak" | "bare" | "open"): Promise<{ server: Server; base: string }> {
  const headers = variant === "bare" ? {} : {
    "content-security-policy": "default-src 'self'", "strict-transport-security": "max-age=63072000",
    "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "strict-origin-when-cross-origin",
  };
  const page = '<html><head><script src="/_next/static/app.js"></script><link rel="stylesheet" href="/theme.css"></head><body>LOOP</body></html>';
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://local").pathname;
    if (["/", "/en", "/ar", "/espace"].includes(path)) res.writeHead(200, { "content-type": "text/html", ...headers }).end(page);
    else if (path === "/_next/static/app.js") res.writeHead(200, { "content-type": "text/javascript" }).end(variant === "leak" ? `const k="${FULL.YOUTUBE_API_KEY}"` : "const k=1");
    else if (path === "/theme.css") res.writeHead(200, { "content-type": "text/css" }).end("body{}");
    else if (path === "/api/health") res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, database: "ok", views: "never", email: "ok", lastViewsRunAt: null }));
    else if (path === "/api/admin/users") res.writeHead(variant === "open" ? 200 : 401, { "content-type": "application/json" }).end("{}");
    else res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

test("contrôle de l'adresse : tout passe sur un site conforme, une clé dans un script ou des en-têtes absents échouent", async () => {
  const needles = secretNeedles(FULL);
  const fast = { tries: 1, delayMs: 0 };
  for (const variant of ["good", "leak", "bare", "open"] as const) {
    const { server, base } = await fakeStaging(variant);
    try {
      const checks = await verifyStaging(base, needles, fetch, fast);
      const failed = checks.filter((c) => !c.ok).map((c) => c.label);
      if (variant === "good") {
        assert.deepEqual(failed, []);
        assert.ok(checks.some((c) => c.label.startsWith("Aucun secret dans les 4 pages et leurs 2 fichiers")));
      } else if (variant === "leak") {
        assert.deepEqual(failed, ["Secret visible par le navigateur : YOUTUBE_API_KEY dans /_next/static/app.js"]);
      } else if (variant === "open") {
        assert.deepEqual(failed, ["API de l'équipe sans session : 200 (401 attendu)"]);
      } else {
        assert.equal(failed.length, 1);
        assert.match(failed[0], /^En-têtes de sécurité absents : content-security-policy, strict-transport-security/);
      }
      assert.ok(!checks.map((c) => c.label).join("\n").includes(FULL.YOUTUBE_API_KEY), "aucune valeur citée");
    } finally {
      server.close();
    }
  }
  const { server, base } = await fakeStaging("good");
  server.close();
  const down = await verifyStaging(base, needles, fetch, fast);
  assert.deepEqual(down, [{ ok: false, label: "Accueil : aucune réponse au lieu de 200" }]);
});

type Call = { method: string; path: string; query: Record<string, string>; auth: string | null; body: unknown };

/**
 * API de Vercel simulée : projet absent puis créé, variables existantes, aucun déploiement de production (ou le dernier
 * avec `productionMeta` et `productionState`), alias du staging rattaché au projet `aliasProject` (null : projet non
 * indiqué, celui du déploiement `deploymentProject` ; absent : 404).
 */
function fakeVercel(options: {
  teams?: { id: string; slug: string }[]; projectExists?: boolean; failOn?: string; refuseRegion?: boolean;
  productionMeta?: Record<string, string>; productionState?: string; aliasProject?: string | null; deploymentProject?: string;
  username?: string;
} = {}) {
  const calls: Call[] = [];
  const fetchImpl = async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: url.pathname, query: Object.fromEntries(url.searchParams), auth: new Headers(init.headers).get("authorization"), body });
    const reply = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    if (options.failOn && `${method} ${url.pathname}` === options.failOn) return reply(403, { error: { code: "forbidden", message: "Not authorized" } });
    if (url.pathname === "/v2/teams") return reply(200, { teams: options.teams ?? [{ id: "team_test", slug: "equipe-test" }], pagination: {} });
    if (url.pathname.startsWith("/v2/teams/")) return reply(200, { id: url.pathname.slice("/v2/teams/".length), slug: "equipe-donnee" });
    if (url.pathname === "/v2/user") return reply(200, { user: { id: "user_test", username: options.username ?? "perso-test", email: "perso@example.test" } });
    if (url.pathname.startsWith("/v4/aliases/")) {
      if (options.aliasProject === undefined) return reply(404, { error: { code: "not_found", message: "The alias was not found" } });
      return reply(200, { alias: decodeURIComponent(url.pathname.slice("/v4/aliases/".length)), projectId: options.aliasProject, deploymentId: "dpl_test", uid: "als_test" });
    }
    if (url.pathname === "/v13/deployments/dpl_test") return reply(200, { id: "dpl_test", projectId: options.deploymentProject ?? "prj_test" });
    if (url.pathname === "/v9/projects/loop-staging" && method === "GET") return options.projectExists ? reply(200, { id: "prj_test", accountId: "team_test" }) : reply(404, { error: { code: "not_found" } });
    if (url.pathname === "/v11/projects") return reply(200, { id: "prj_test", accountId: "team_test" });
    if (url.pathname === "/v9/projects/prj_test" && method === "PATCH") {
      if (options.refuseRegion && (body as Record<string, unknown>).serverlessFunctionRegion) return reply(400, { error: { code: "bad_request", message: "Region not available on your plan" } });
      return reply(200, { id: "prj_test" });
    }
    if (url.pathname === "/v10/projects/prj_test/env" && method === "GET") {
      return reply(200, { envs: [
        { id: "env_youtube", key: "YOUTUBE_API_KEY", target: ["preview"] },
        { id: "env_ig", key: "INSTAGRAM_ACCESS_TOKEN", target: ["preview"] },
        { id: "env_autre", key: "CLE_AJOUTEE_A_LA_MAIN", target: ["preview"] },
        { id: "env_prod", key: "FACEBOOK_ACCESS_TOKEN", target: ["production"] },
      ] });
    }
    if (method === "DELETE") return reply(200, {});
    if (url.pathname === "/v10/projects/prj_test/env" && method === "POST") return reply(201, { created: [] });
    if (url.pathname === "/v7/deployments") {
      const garde = { uid: "dpl_garde", target: "production", state: options.productionState ?? "READY", meta: options.productionMeta };
      return reply(200, { deployments: options.productionMeta ? [garde] : [], pagination: {} });
    }
    return reply(500, { error: { code: "inattendu" } });
  };
  return { calls, fetchImpl };
}

test("projet Vercel : créé, public, à Francfort, construit comme la CI, variables du site seules et à jour", async () => {
  const { calls, fetchImpl } = fakeVercel();
  const env = { ...FULL };
  delete env.YOUTUBE_API_KEY;
  const result = await prepareVercelProject(env, fetchImpl);
  assert.deepEqual(result, {
    orgId: "team_test", projectId: "prj_test", created: true, placeholderNeeded: true,
    envSet: ["DATABASE_URL", "RESEND_API_KEY", "EMAIL_FROM", "CHARGILY_SECRET_KEY", "ADMIN_2FA_OPTIONAL", "APP_URL", "CRON_SECRET"],
    envRemoved: ["YOUTUBE_API_KEY", "INSTAGRAM_ACCESS_TOKEN"],
    region: "fra1",
  });
  assert.ok(calls.every((c) => c.auth === `Bearer ${FULL.VERCEL_TOKEN}`));
  assert.ok(calls.filter((c) => c.path !== "/v2/teams").every((c) => c.query.teamId === "team_test"), "chaque appel vise l'équipe");
  assert.deepEqual(calls.find((c) => c.path === "/v11/projects")!.body, { name: "loop-staging", framework: "nextjs" });
  assert.deepEqual(calls.find((c) => c.method === "PATCH")!.body, {
    ssoProtection: null, serverlessFunctionRegion: "fra1", framework: "nextjs", nodeVersion: "22.x", installCommand: "npm ci", buildCommand: "npm run build",
  });
  // Retirées : les clés du site absentes de STAGING_ENV ; jamais une clé ajoutée à la main ni une clé de la production.
  assert.deepEqual(calls.filter((c) => c.method === "DELETE").map((c) => c.path), ["/v9/projects/prj_test/env/env_youtube", "/v9/projects/prj_test/env/env_ig"]);
  const upsert = calls.find((c) => c.method === "POST" && c.path === "/v10/projects/prj_test/env")!;
  assert.equal(upsert.query.upsert, "true");
  const sent = upsert.body as { key: string; value: string; type: string; target: string[] }[];
  assert.ok(sent.every((v) => v.type === "encrypted" && v.target.length === 1 && v.target[0] === "preview"), "déploiements de test seulement");
  assert.ok(!sent.some((v) => ["VERCEL_TOKEN", "ADMIN_PASSWORD", "R2_SECRET_ACCESS_KEY"].includes(v.key)));
  assert.equal(sent.find((v) => v.key === "APP_URL")!.value, `https://${FULL.STAGING_DOMAIN}`);
  assert.deepEqual(calls.find((c) => c.path === "/v7/deployments")!.query, { teamId: "team_test", projectId: "prj_test", target: "production", limit: "1" });
});

test("projet Vercel : équipe donnée par VERCEL_TEAM, plusieurs équipes refusées, erreur de Vercel sans le jeton", async () => {
  const bySlug = fakeVercel({ projectExists: true });
  const result = await prepareVercelProject({ ...FULL, VERCEL_TEAM: "mon-equipe" }, bySlug.fetchImpl);
  assert.equal(result.created, false);
  assert.ok(!bySlug.calls.some((c) => c.path === "/v2/teams"));
  assert.ok(bySlug.calls.every((c) => c.query.slug === "mon-equipe"));

  const several = fakeVercel({ teams: [{ id: "team_a", slug: "perso" }, { id: "team_b", slug: "societe" }] });
  await assert.rejects(prepareVercelProject(FULL, several.fetchImpl), (err: Error) => err instanceof VercelApiError && /2 équipes \(perso, societe\).*VERCEL_TEAM=/.test(err.message));
  assert.equal(several.calls.length, 1, "rien d'autre n'est fait");

  const denied = fakeVercel({ failOn: "PATCH /v9/projects/prj_test" });
  await assert.rejects(prepareVercelProject(FULL, denied.fetchImpl), (err: Error) => {
    assert.ok(err instanceof VercelApiError);
    assert.equal(err.message, "Réglages du projet (accès public, région, construction) : réponse 403 de Vercel (forbidden) : Not authorized");
    assert.ok(!err.message.includes(FULL.VERCEL_TOKEN));
    return true;
  });
  assert.ok(!denied.calls.some((c) => c.path.includes("/env")), "aucune variable envoyée après un refus");
});

test("projet Vercel, offre gratuite : région refusée, second essai sans elle ; autre refus rapporté tel quel", async () => {
  const hobby = fakeVercel({ refuseRegion: true });
  const result = await prepareVercelProject(FULL, hobby.fetchImpl);
  assert.equal(result.region, null);
  const patches = hobby.calls.filter((c) => c.method === "PATCH").map((c) => c.body as Record<string, unknown>);
  assert.equal(patches.length, 2);
  assert.equal(patches[0].serverlessFunctionRegion, "fra1");
  assert.deepEqual(patches[1], { ssoProtection: null, framework: "nextjs", nodeVersion: "22.x", installCommand: "npm ci", buildCommand: "npm run build" });
  assert.ok(hobby.calls.some((c) => c.method === "POST" && c.path.endsWith("/env")), "variables envoyées après le second essai");
  // Refus qui ne vient pas de la région : les deux essais échouent, la première réponse est rapportée.
  const denied = fakeVercel({ failOn: "PATCH /v9/projects/prj_test" });
  await assert.rejects(prepareVercelProject(FULL, denied.fetchImpl), (err: Error) => err instanceof VercelApiError && /^Réglages du projet .*réponse 403/.test(err.message));
  assert.equal(denied.calls.filter((c) => c.method === "PATCH").length, 2);
});

test("adresse du staging : STAGING_DOMAIN donnée, sinon propre au compte Vercel du jeton, jamais une adresse supposée", async () => {
  // Donnée : prise telle quelle (en minuscules), sans appel à Vercel.
  const given = fakeVercel();
  assert.equal(await resolveStagingDomain({ ...FULL, STAGING_DOMAIN: "Mon-Staging.example.test" }, given.fetchImpl), "mon-staging.example.test");
  assert.equal(given.calls.length, 0);
  const { STAGING_DOMAIN: _domain, ...noDomain } = FULL;
  // Compte Hobby : la seule équipe du jeton (son équipe personnelle).
  const hobby = fakeVercel();
  assert.equal(await resolveStagingDomain(noDomain, hobby.fetchImpl), "loop-staging-equipe-test.vercel.app");
  assert.deepEqual(hobby.calls.map((c) => c.path), ["/v2/teams"]);
  assert.ok(hobby.calls.every((c) => c.auth === `Bearer ${FULL.VERCEL_TOKEN}`));
  // VERCEL_TEAM : son nom court tel quel, ou celui de l'équipe team_… lu chez Vercel.
  const bySlug = fakeVercel();
  assert.equal(await resolveStagingDomain({ ...noDomain, VERCEL_TEAM: "Mon-Equipe" }, bySlug.fetchImpl), "loop-staging-mon-equipe.vercel.app");
  assert.equal(bySlug.calls.length, 0);
  const byId = fakeVercel();
  assert.equal(await resolveStagingDomain({ ...noDomain, VERCEL_TEAM: "team_donnee" }, byId.fetchImpl), "loop-staging-equipe-donnee.vercel.app");
  assert.deepEqual(byId.calls.map((c) => c.path), ["/v2/teams/team_donnee"]);
  // Aucune équipe : le compte personnel du jeton.
  const personal = fakeVercel({ teams: [] });
  assert.equal(await resolveStagingDomain(noDomain, personal.fetchImpl), "loop-staging-perso-test.vercel.app");
  assert.deepEqual(personal.calls.map((c) => c.path), ["/v2/teams", "/v2/user"]);
  // Refus : plusieurs équipes, ni jeton ni adresse, nom de compte inutilisable, réponse d'erreur (sans citer le jeton).
  const several = fakeVercel({ teams: [{ id: "team_a", slug: "perso" }, { id: "team_b", slug: "societe" }] });
  await assert.rejects(resolveStagingDomain(noDomain, several.fetchImpl), (err: Error) => err instanceof VercelApiError && /VERCEL_TEAM=/.test(err.message));
  const { VERCEL_TOKEN: _token, ...nothing } = noDomain;
  const none = fakeVercel();
  await assert.rejects(resolveStagingDomain(nothing, none.fetchImpl), (err: Error) => err instanceof VercelApiError && /ni STAGING_DOMAIN ni VERCEL_TOKEN/.test(err.message));
  assert.equal(none.calls.length, 0);
  for (const username of ["", "nom_invalide"]) {
    await assert.rejects(resolveStagingDomain(noDomain, fakeVercel({ teams: [], username }).fetchImpl), /STAGING_DOMAIN=<nom>\.vercel\.app/);
  }
  await assert.rejects(resolveStagingDomain(noDomain, fakeVercel({ failOn: "GET /v2/teams" }).fetchImpl), (err: Error) => {
    assert.ok(err instanceof VercelApiError);
    assert.ok(!err.message.includes(FULL.VERCEL_TOKEN));
    return /réponse 403/.test(err.message);
  });
  // Les étapes suivantes n'utilisent que l'adresse choisie par lire-env.
  assert.throws(() => stagingDomain(noDomain), /Adresse du staging inconnue/);
  assert.equal(defaultStagingDomain("Loop-0990"), "loop-staging-loop-0990.vercel.app");
});

test("adresse contrôlée avant tout secret : ce projet seulement ; pas encore déployée, autre projet ou refus de Vercel", async () => {
  const domain = FULL.STAGING_DOMAIN!;
  const ours = fakeVercel({ projectExists: true, aliasProject: "prj_test" });
  assert.deepEqual(await stagingAddressOwned(FULL, domain, ours.fetchImpl), { ok: true, label: `${domain} mène au projet loop-staging de ce compte Vercel` });
  assert.deepEqual(ours.calls.map((c) => `${c.method} ${c.path}`), ["GET /v2/teams", "GET /v9/projects/loop-staging", `GET /v4/aliases/${domain}`]);
  assert.ok(ours.calls.filter((c) => c.path !== "/v2/teams").every((c) => c.query.teamId === "team_test"), "lue dans l'équipe du staging");
  assert.ok(ours.calls.every((c) => c.method === "GET"), "rien n'est modifié chez Vercel");
  // Projet non indiqué sur l'adresse : celui du déploiement vers lequel elle mène.
  const viaDeployment = fakeVercel({ projectExists: true, aliasProject: null });
  assert.equal((await stagingAddressOwned(FULL, domain, viaDeployment.fetchImpl)).ok, true);
  assert.ok(viaDeployment.calls.some((c) => c.path === "/v13/deployments/dpl_test" && c.query.teamId === "team_test"));
  // Pas encore déployé : aucune adresse de ce nom dans ce compte, ou pas de projet du tout.
  const notYet = await stagingAddressOwned(FULL, domain, fakeVercel({ projectExists: true }).fetchImpl);
  assert.deepEqual([notYet.ok, notYet.missing], [false, true]);
  assert.match(notYet.label, /lancez d'abord l'action deployer/);
  const noProject = fakeVercel();
  const noProjectResult = await stagingAddressOwned(FULL, domain, noProject.fetchImpl);
  assert.deepEqual([noProjectResult.ok, noProjectResult.missing], [false, true]);
  assert.ok(!noProject.calls.some((c) => c.path.startsWith("/v4/aliases/")));
  // Adresse qui mène à un autre projet : refus (pas un simple « pas encore déployé »).
  for (const other of [fakeVercel({ projectExists: true, aliasProject: "prj_autre" }), fakeVercel({ projectExists: true, aliasProject: null, deploymentProject: "prj_autre" })]) {
    const result = await stagingAddressOwned(FULL, domain, other.fetchImpl);
    assert.deepEqual([result.ok, result.missing], [false, undefined]);
    assert.match(result.label, /autre projet Vercel que loop-staging : rien n'est envoyé/);
  }
  // Refus de Vercel : une erreur, jamais un « oui », et le jeton jamais cité.
  const denied = fakeVercel({ projectExists: true, aliasProject: "prj_test", failOn: `GET /v4/aliases/${domain}` });
  await assert.rejects(stagingAddressOwned(FULL, domain, denied.fetchImpl), (err: Error) => err instanceof VercelApiError && /réponse 403/.test(err.message) && !err.message.includes(FULL.VERCEL_TOKEN));
});

test("page de garde : remise en ligne seulement si elle ne renvoie pas déjà, en ligne, vers l'adresse du staging", async () => {
  const same = await prepareVercelProject(FULL, fakeVercel({ projectExists: true, productionMeta: { loopStagingDomain: FULL.STAGING_DOMAIN! } }).fetchImpl);
  assert.equal(same.placeholderNeeded, false);
  // Ancienne page de garde (sans meta, ou vers une autre adresse), ou mise en ligne échouée : remise en ligne.
  const stale: { productionMeta: Record<string, string>; productionState?: string }[] = [
    { productionMeta: {} },
    { productionMeta: { loopStagingDomain: "loop-staging.vercel.app" } },
    { productionMeta: { loopStagingDomain: FULL.STAGING_DOMAIN! }, productionState: "ERROR" },
  ];
  for (const options of stale) {
    assert.equal((await prepareVercelProject(FULL, fakeVercel({ projectExists: true, ...options }).fetchImpl)).placeholderNeeded, true);
  }
  // Adresse inconnue : rien n'est fait chez Vercel.
  const { STAGING_DOMAIN: _domain, ...noDomain } = FULL;
  const unknown = fakeVercel();
  await assert.rejects(prepareVercelProject(noDomain, unknown.fetchImpl), /Adresse du staging inconnue/);
  assert.equal(unknown.calls.length, 0);
});

test("vercel.json du staging : sans tâche planifiée, non indexé, le reste gardé ; celui du dépôt n'est pas touché", () => {
  const noindex = { source: "/(.*)", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] };
  const { config, removed } = stagingVercelConfig(JSON.stringify({ crons: [{ path: "/api/cron/views", schedule: "0 * * * *" }], regions: ["fra1"], cleanUrls: true }));
  assert.equal(removed, 1);
  assert.deepEqual(JSON.parse(config), { regions: ["fra1"], cleanUrls: true, headers: [noindex] });
  assert.deepEqual(stagingVercelConfig("{}"), { config: `${JSON.stringify({ headers: [noindex] }, null, 2)}\n`, removed: 0 });
  // En-têtes déjà donnés : gardés, dans le même ordre, l'en-tête noindex ajouté après eux.
  const own = { source: "/api/(.*)", headers: [{ key: "Cache-Control", value: "no-store" }] };
  assert.deepEqual(JSON.parse(stagingVercelConfig(JSON.stringify({ headers: [own] })).config).headers, [own, noindex]);
  // vercel.json réel du dépôt : sa tâche horaire (production) est retirée, l'en-tête noindex ajouté, rien d'autre.
  const real = readFileSync(join(import.meta.dirname, "..", "vercel.json"), "utf8");
  assert.ok(JSON.parse(real).crons.length >= 1);
  const staging = JSON.parse(stagingVercelConfig(real).config);
  assert.equal(staging.crons, undefined);
  const { crons: _crons, ...rest } = JSON.parse(real);
  assert.deepEqual(staging, { ...rest, headers: [...(rest.headers ?? []), noindex] });
  assert.ok(!("headers" in JSON.parse(real)) || !JSON.stringify(JSON.parse(real).headers).includes("noindex"), "la production reste indexable");
});

test("boîte unique du staging : automatique avec l'expéditeur de test de Resend, donnée explicite prioritaire, jamais citée", () => {
  const resendTest = { ...FULL, EMAIL_FROM: "LOOP <onboarding@resend.dev>" };
  assert.equal(stagingEmailBox(FULL), null, "expéditeur sur un domaine vérifié : chaque email à son destinataire");
  assert.equal(stagingEmailBox(resendTest), FULL.ADMIN_EMAIL);
  assert.equal(stagingEmailBox({ ...resendTest, EMAIL_FROM: "onboarding@resend.dev" }), FULL.ADMIN_EMAIL);
  assert.equal(stagingEmailBox({ ...FULL, EMAIL_REDIRECT_TO: "boite@example.test" }), "boite@example.test");
  assert.equal(stagingEmailBox({ ...resendTest, EMAIL_REDIRECT_TO: "boite@example.test" }), "boite@example.test");
  // Envoyée au site, et acceptée par ses règles de démarrage sur un déploiement de test (refusée en production).
  const app = appEnvFor(resendTest);
  assert.equal(app.EMAIL_REDIRECT_TO, FULL.ADMIN_EMAIL);
  assert.deepEqual(stagingProblems(resendTest, "deployer"), []);
  assert.equal(emailRedirect({ ...app, VERCEL_ENV: "preview", NODE_ENV: "production" }), FULL.ADMIN_EMAIL);
  assert.match(productionConfigErrors({ ...app, VERCEL_ENV: "production" }).join(), /EMAIL_REDIRECT_TO est réservée au staging/);
  assert.ok(stagingProblems({ ...FULL, EMAIL_REDIRECT_TO: "pas-une-adresse" }, "deployer").some((p) => p.startsWith("Site : EMAIL_REDIRECT_TO invalide")));
  // Résumé des journaux (publics) : des noms de clés, jamais l'adresse.
  const summary = stagingSummary(resendTest).join("\n");
  assert.match(summary, /Emails : tous vers une seule boîte \(ADMIN_EMAIL, expéditeur de test de Resend\)/);
  assert.ok(!summary.includes(FULL.ADMIN_EMAIL));
  assert.match(stagingSummary(FULL).join("\n"), /Emails : envoyés à leurs destinataires/);
});

test("double authentification de l'équipe : facultative par défaut sur le staging, obligatoire avec 0, autre valeur refusée, jamais en production", () => {
  // Par défaut : facultative, envoyée au site et acceptée par ses règles de démarrage sur un déploiement de test.
  const app = appEnvFor(FULL);
  assert.equal(app.ADMIN_2FA_OPTIONAL, "1");
  assert.equal(stagingAdmin2faOptional(FULL), true);
  assert.deepEqual(stagingProblems(FULL, "deployer"), []);
  assert.equal(adminTwoFactorOptional({ ...app, VERCEL_ENV: "preview", NODE_ENV: "production" }), true);
  assert.match(stagingSummary(FULL).join("\n"), /Double authentification de l'équipe : facultative/);
  // Même envoyée à un déploiement de production : refusée au démarrage et ignorée par les connexions.
  assert.match(productionConfigErrors({ ...app, VERCEL_ENV: "production" }).join(), /ADMIN_2FA_OPTIONAL est réservée au staging/);
  assert.equal(adminTwoFactorOptional({ ...app, VERCEL_ENV: "production", NODE_ENV: "production" }), false);
  // ADMIN_2FA_OPTIONAL=0 dans STAGING_ENV : obligatoire, comme en production.
  const strict = { ...FULL, ADMIN_2FA_OPTIONAL: "0" };
  assert.equal(appEnvFor(strict).ADMIN_2FA_OPTIONAL, "0");
  assert.equal(stagingAdmin2faOptional(strict), false);
  assert.deepEqual(stagingProblems(strict, "deployer"), []);
  assert.equal(adminTwoFactorOptional({ ...appEnvFor(strict), VERCEL_ENV: "preview", NODE_ENV: "production" }), false);
  assert.match(stagingSummary(strict).join("\n"), /Double authentification de l'équipe : obligatoire, comme en production/);
  // Valeur mal écrite : le déploiement s'arrête avant de rien toucher.
  assert.ok(stagingProblems({ ...FULL, ADMIN_2FA_OPTIONAL: "oui" }, "deployer").some((p) => p.startsWith("Site : ADMIN_2FA_OPTIONAL invalide")));
  assert.deepEqual(parseStagingEnv("ADMIN_2FA_OPTIONAL=0").unknown, [], "clé connue du staging");
});

test("STAGING_ENV pour les tests automatiques : base et jeton (ou CRON_SECRET) seulement", () => {
  assert.deepEqual(stagingProblems({ DATABASE_URL: FULL.DATABASE_URL, VERCEL_TOKEN: FULL.VERCEL_TOKEN }, "tester"), []);
  assert.deepEqual(stagingProblems({ DATABASE_URL: FULL.DATABASE_URL, CRON_SECRET: "secret-donne-de-test-0123", STAGING_DOMAIN: "staging.example.test" }, "tester"), []);
  // Sans jeton, l'adresse ne peut pas être trouvée : STAGING_DOMAIN est alors demandée.
  assert.match(stagingProblems({ DATABASE_URL: FULL.DATABASE_URL, CRON_SECRET: "secret-donne-de-test-0123" }, "tester").join(), /STAGING_DOMAIN/);
  const missing = stagingProblems({}, "tester");
  assert.equal(missing.length, 2);
  assert.match(missing[0], /DATABASE_URL/);
  assert.match(missing[1], /VERCEL_TOKEN/);
  assert.ok(stagingProblems({ ...FULL, CHARGILY_SECRET_KEY: "live_sk_cle_reelle_de_test" }, "tester").some((p) => p.startsWith("CHARGILY_SECRET_KEY n'est pas une clé de test")));
});

test("relevé des vues du staging : bon secret à la bonne adresse, réponses lues sans rien citer de secret", async () => {
  const calls: { url: string; auth: string | null; redirect?: string }[] = [];
  const answer = (status: number, body: unknown) => async (url: string, init: RequestInit = {}) => {
    calls.push({ url, auth: new Headers(init.headers).get("authorization"), redirect: init.redirect });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
  const skipped = await runStagingViews(FULL, answer(200, { ok: true, by: "cron", skipped: "not_due", lastRunAt: "2026-12-14T12:00:00.000Z", dueAt: "2026-12-14T18:00:00.000Z" }));
  assert.deepEqual([skipped.ok, skipped.warning, skipped.status], [true, undefined, 200]);
  assert.match(skipped.label, /^Relevé des vues : 200 \(by cron, skipped not_due, lastRunAt 2026-12-14T12:00:00.000Z, dueAt 2026-12-14T18:00:00.000Z\)$/);
  assert.deepEqual(calls[0], { url: `https://${FULL.STAGING_DOMAIN}/api/cron/views`, auth: `Bearer ${stagingCronSecret(FULL)}`, redirect: "manual" });
  const done = await runStagingViews({ ...FULL, STAGING_DOMAIN: "staging.example.test" }, answer(200, { ok: true, by: "cron", checked: 12, paid: 3, closedWeeks: [] }));
  assert.equal(done.label, "Relevé des vues : 200 (by cron, checked 12, paid 3)");
  assert.equal(calls[1].url, "https://staging.example.test/api/cron/views");
  // Secret changé depuis le dernier déploiement, staging absent, panne, aucune réponse, aucun secret.
  const refused = await runStagingViews(FULL, answer(401, { error: "Accès refusé" }));
  assert.deepEqual([refused.ok, refused.status], [false, 401]);
  assert.match(refused.label, /redéployez le staging/);
  const absent = await runStagingViews(FULL, answer(404, {}));
  assert.deepEqual([absent.ok, absent.warning], [true, true]);
  assert.match(absent.label, /pas encore déployé/);
  assert.equal((await runStagingViews(FULL, answer(500, { error: "Erreur interne du serveur" }))).label, "Relevé des vues : réponse 500 : Erreur interne du serveur");
  const down = await runStagingViews(FULL, async () => {
    throw new TypeError("fetch failed");
  });
  assert.deepEqual([down.ok, down.status], [false, null]);
  assert.equal((await runStagingViews({ STAGING_DOMAIN: "staging.example.test" }, answer(200, {}))).ok, false);
  // Adresse inconnue : aucun appel, jamais vers une adresse supposée.
  const { STAGING_DOMAIN: _domain, ...noDomain } = FULL;
  const before = calls.length;
  assert.deepEqual([(await runStagingViews(noDomain, answer(200, {}))).ok, calls.length], [false, before]);
  for (const result of [skipped, done, refused, absent, down]) assert.ok(!result.label.includes(stagingCronSecret(FULL)), "secret jamais cité");
});

test("tests automatiques : code retrouvé avec la clé du staging, mots de passe stables et valables, jamais le même", () => {
  const key = codeKey({ CRON_SECRET: stagingCronSecret(FULL) });
  for (const code of ["000000", "042917", "999999"]) assert.equal(codeFromHash("a@example.com", "signup", hashCode("a@example.com", "signup", code, key), key), code);
  // Autre adresse ou autre but : l'empreinte ne correspond à aucun code.
  assert.equal(codeFromHash("b@example.com", "signup", hashCode("a@example.com", "signup", "123456", key), key), null);
  const team = testerPassword(FULL, "equipe");
  assert.equal(testerPassword({ ...FULL }, "equipe"), team, "le même à chaque exécution");
  assert.notEqual(testerPassword(FULL, "autre"), team);
  assert.notEqual(testerPassword({ ...FULL, VERCEL_TOKEN: "autre_jeton_de_test_012345" }, "equipe"), team);
  assert.ok(strongEnough(team));
  assert.ok(!team.includes(FULL.VERCEL_TOKEN));
});

test("tests automatiques : session de navigateur (cookies, origine du site) et résumé par section", async () => {
  const seen: { method: string; origin?: string; cookie?: string; site?: string }[] = [];
  const server = createServer((req, res) => {
    seen.push({ method: req.method ?? "", origin: req.headers.origin, cookie: req.headers.cookie, site: req.headers["sec-fetch-site"] as string | undefined });
    if (req.url === "/entree") res.writeHead(200, { "content-type": "application/json", "set-cookie": ["cb_session=abc; Path=/; HttpOnly; Secure; SameSite=lax", "cb_device=dev; Path=/api/auth"] }).end('{"ok":true}');
    else if (req.url === "/sortie") res.writeHead(200, { "set-cookie": "cb_session=; Path=/; Max-Age=0" }).end("pas du JSON");
    else if (req.url === "/depart") res.writeHead(302, { location: "https://fournisseur.example/autorisation?state=abc" }).end();
    else res.writeHead(404, { "content-type": "application/json" }).end('{"error":"Introuvable"}');
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const s = new ApiSession(base);
    const login = await s.call("POST", "/entree", { a: 1 });
    assert.deepEqual([login.status, login.data, login.cookies.length], [200, { ok: true }, 2]);
    assert.deepEqual([...s.cookies.keys()], ["cb_session", "cb_device"]);
    const other = await s.call("GET", "/autre");
    assert.deepEqual([other.status, other.data], [404, { error: "Introuvable" }]);
    await s.call("POST", "/sortie", undefined, { origin: "", "sec-fetch-site": "cross-site" });
    assert.deepEqual([...s.cookies.keys()], ["cb_device"], "cookie effacé par le serveur");
    assert.deepEqual(seen.map((r) => [r.method, r.origin ?? null]), [["POST", base], ["GET", null], ["POST", null]]);
    assert.equal(seen[1].cookie, "cb_session=abc; cb_device=dev");
    assert.equal(seen[2].site, "cross-site");
    // Redirection jamais suivie : son adresse est rendue (départ vers Google ou Discord).
    const moved = await s.call("GET", "/depart");
    assert.deepEqual([moved.status, moved.location, seen.length], [302, "https://fournisseur.example/autorisation?state=abc", 4]);
    assert.equal(other.location, "");
  } finally {
    server.close();
  }
  const summary = testsSummary([
    { section: "Campagnes", status: "ok", label: "Campagne créée" },
    { section: "Inscription et connexion", status: "echec", label: "Inscription : réponse 503" },
    { section: "Clips", status: "non-teste", label: "Vrai clip : non testé" },
  ]);
  assert.match(summary, /^### Tests du staging : 1 réussis, 1 en échec, 0 à regarder, 1 non testés\n/);
  assert.ok(summary.indexOf("**Inscription et connexion**") < summary.indexOf("**Campagnes**"), "sections dans l'ordre de la mission");
  assert.match(summary, /- ❌ Inscription : réponse 503/);
});
