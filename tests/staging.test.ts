// Outils du staging (scripts/staging.ts, workflow .github/workflows/staging.yml) : lecture du secret STAGING_ENV sans
// jamais citer une valeur, refus d'une clé Chargily réelle et des clés qui empêcheraient le site de démarrer, variables
// envoyées au site (et celles qui restent dans GitHub), masquage dans les journaux, recherche des secrets dans les
// fichiers construits et dans ce que sert le site, préparation du projet Vercel (API simulée) et contrôle d'une adresse
// (vrai serveur HTTP local). Les valeurs ci-dessous sont des valeurs de test, pas des clés.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import {
  DEFAULT_STAGING_DOMAIN, VercelApiError, appEnvFor, assetPaths, deploymentUrlFrom, githubEnvLines, maskCommands,
  parseStagingEnv, prepareVercelProject, secretNeedles, secretsIn, secretsInDirectory, stagingCronSecret,
  stagingProblems, verifyStaging, type StagingEnv,
} from "../scripts/staging";

/** Clés complètes de test (aucune n'est une vraie clé). */
const FULL: StagingEnv = {
  VERCEL_TOKEN: "jeton_vercel_de_test_0123456789",
  DATABASE_URL: "postgresql://staging:mot-de-passe-base-test@base.example.test/clipboost?sslmode=require",
  RESEND_API_KEY: "re_cle_resend_de_test_0123",
  EMAIL_FROM: "ClipBoost Test <test@example.test>",
  ADMIN_EMAIL: "equipe@example.test",
  ADMIN_PASSWORD: "mot-de-passe-equipe-test",
  YOUTUBE_API_KEY: "cle-youtube-de-test-0123456789",
  CHARGILY_SECRET_KEY: "test_sk_cle_chargily_de_test",
  R2_SECRET_ACCESS_KEY: "secret-r2-de-test-0123456789",
};

test("STAGING_ENV : lignes, commentaires, guillemets, valeurs vides, sans jamais citer une ligne fautive", () => {
  const text = "﻿# Clés du staging\r\nVERCEL_TOKEN=abc=def==\r\n\r\nexport EMAIL_FROM=\"ClipBoost Test <t@example.test>\"\nADMIN_EMAIL='a@example.test'\nRESEND_API_KEY=\nre_valeur_collee_sans_nom\nmauvais-nom=valeur-secrete-1\nAUTRE_CLE=x\nVERCEL_TOKEN=deux\n";
  const { env, problems, unknown } = parseStagingEnv(text);
  assert.deepEqual(env, { VERCEL_TOKEN: "abc=def==", EMAIL_FROM: "ClipBoost Test <t@example.test>", ADMIN_EMAIL: "a@example.test", AUTRE_CLE: "x" });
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
  assert.deepEqual(stagingProblems({ CHARGILY_SECRET_KEY: FULL.CHARGILY_SECRET_KEY }, "verifier"), []);
  assert.deepEqual(stagingProblems({}, "verifier"), [], "le contrôle seul n'exige aucune clé");
  assert.ok(stagingProblems({ STAGING_DOMAIN: "https://staging.example.test/" }, "verifier")[0].startsWith("STAGING_DOMAIN invalide"));
});

test("variables du site : clés du site seulement, adresse publique et secret de la tâche planifiée stable", () => {
  const app = appEnvFor(FULL);
  assert.deepEqual(Object.keys(app).sort(), ["APP_URL", "CHARGILY_SECRET_KEY", "CRON_SECRET", "DATABASE_URL", "EMAIL_FROM", "RESEND_API_KEY", "YOUTUBE_API_KEY"]);
  assert.equal(app.APP_URL, `https://${DEFAULT_STAGING_DOMAIN}`);
  assert.equal(appEnvFor({ ...FULL, STAGING_DOMAIN: "Staging.Example.test" }).APP_URL, "https://staging.example.test");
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
  assert.equal(deploymentUrlFrom('{"url":"clipboost-staging-abc.vercel.app"}'), "https://clipboost-staging-abc.vercel.app");
  assert.equal(deploymentUrlFrom('{"deployment":{"url":"https://d-1.vercel.app"}}'), "https://d-1.vercel.app");
  assert.equal(deploymentUrlFrom("Vercel CLI\nhttps://clipboost-staging-xyz.vercel.app\n"), "https://clipboost-staging-xyz.vercel.app");
  assert.equal(deploymentUrlFrom("Erreur"), null);
  assert.deepEqual(assetPaths('<script src="/_next/static/a.js?v=1"></script><link href="/x.css" rel="stylesheet"><a href="/espace">e</a><script src="https://cdn.example.test/b.js"></script>'), ["/_next/static/a.js", "/x.css"]);
});

/** Serveur local qui imite le staging ; « leak » met une clé dans un script, « bare » retire les en-têtes, « open » ouvre l'API de l'équipe. */
async function fakeStaging(variant: "good" | "leak" | "bare" | "open"): Promise<{ server: Server; base: string }> {
  const headers = variant === "bare" ? {} : {
    "content-security-policy": "default-src 'self'", "strict-transport-security": "max-age=63072000",
    "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "strict-origin-when-cross-origin",
  };
  const page = '<html><head><script src="/_next/static/app.js"></script><link rel="stylesheet" href="/theme.css"></head><body>ClipBoost</body></html>';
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

/** API de Vercel simulée : projet absent puis créé, variables existantes, aucun déploiement. */
function fakeVercel(options: { teams?: { id: string; slug: string }[]; projectExists?: boolean; failOn?: string } = {}) {
  const calls: Call[] = [];
  const fetchImpl = async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: url.pathname, query: Object.fromEntries(url.searchParams), auth: new Headers(init.headers).get("authorization"), body });
    const reply = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    if (options.failOn && `${method} ${url.pathname}` === options.failOn) return reply(403, { error: { code: "forbidden", message: "Not authorized" } });
    if (url.pathname === "/v2/teams") return reply(200, { teams: options.teams ?? [{ id: "team_test", slug: "equipe-test" }], pagination: {} });
    if (url.pathname === "/v9/projects/clipboost-staging" && method === "GET") return options.projectExists ? reply(200, { id: "prj_test", accountId: "team_test" }) : reply(404, { error: { code: "not_found" } });
    if (url.pathname === "/v11/projects") return reply(200, { id: "prj_test", accountId: "team_test" });
    if (url.pathname === "/v9/projects/prj_test" && method === "PATCH") return reply(200, { id: "prj_test" });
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
    if (url.pathname === "/v7/deployments") return reply(200, { deployments: [], pagination: {} });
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
    orgId: "team_test", projectId: "prj_test", created: true, firstDeployment: true,
    envSet: ["DATABASE_URL", "RESEND_API_KEY", "EMAIL_FROM", "CHARGILY_SECRET_KEY", "APP_URL", "CRON_SECRET"],
    envRemoved: ["YOUTUBE_API_KEY", "INSTAGRAM_ACCESS_TOKEN"],
  });
  assert.ok(calls.every((c) => c.auth === `Bearer ${FULL.VERCEL_TOKEN}`));
  assert.ok(calls.filter((c) => c.path !== "/v2/teams").every((c) => c.query.teamId === "team_test"), "chaque appel vise l'équipe");
  assert.deepEqual(calls.find((c) => c.path === "/v11/projects")!.body, { name: "clipboost-staging", framework: "nextjs" });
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
  assert.equal(sent.find((v) => v.key === "APP_URL")!.value, `https://${DEFAULT_STAGING_DOMAIN}`);
  assert.deepEqual(calls.find((c) => c.path === "/v7/deployments")!.query, { teamId: "team_test", projectId: "prj_test", limit: "1" });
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
