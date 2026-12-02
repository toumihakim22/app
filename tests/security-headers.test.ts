// En-têtes de sécurité (lib/security-headers.ts, next.config.ts) et politique de contenu de /espace (balise <meta> écrite
// par web/build.mjs) : HSTS seulement hors développement, politique des pages sans eval ni requête vers un autre site en
// production, empreintes de la page /espace égales à celles de ses scripts en ligne (page construite pour le test), aucun
// attribut onclick ni lien javascript: dans l'application (ils seraient bloqués). En-têtes servis par un vrai serveur :
// scripts/check-production-start.mjs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { HSTS, PERMISSIONS_POLICY, pageContentSecurityPolicy, securityHeaders } from "../lib/security-headers";

const directives = (policy: string) => new Map(policy.split(";").map((d) => d.trim().split(/\s+/)).map(([name, ...sources]) => [name, sources]));
const headersOf = (dev: boolean, source: string) => new Map(securityHeaders(dev).find((h) => h.source === source)!.headers.map((h) => [h.key, h.value]));

test("en-têtes : HSTS hors développement, politique de contenu des pages stricte hors scripts de Next.js", () => {
  const prod = headersOf(false, "/:path*");
  assert.equal(prod.get("Strict-Transport-Security"), HSTS);
  assert.ok(Number(/max-age=(\d+)/.exec(HSTS)![1]) >= 31_536_000, "HSTS : un an au moins");
  assert.match(HSTS, /includeSubDomains/);
  for (const [key, value] of [["X-Content-Type-Options", "nosniff"], ["X-Frame-Options", "DENY"], ["Referrer-Policy", "strict-origin-when-cross-origin"],
    ["Cross-Origin-Opener-Policy", "same-origin"], ["Cross-Origin-Resource-Policy", "same-origin"], ["Permissions-Policy", PERMISSIONS_POLICY]]) {
    assert.equal(prod.get(key), value, key);
  }
  for (const feature of ["camera", "microphone", "geolocation", "payment"]) assert.ok(PERMISSIONS_POLICY.includes(`${feature}=()`), feature);
  assert.equal(headersOf(true, "/:path*").has("Strict-Transport-Security"), false, "pas de HSTS en développement (HTTP)");

  const page = directives(headersOf(false, "/:path((?!api/).*)").get("Content-Security-Policy")!);
  assert.equal(page.get("default-src")!.join(" "), "'self'");
  assert.deepEqual(page.get("script-src"), ["'self'", "'unsafe-inline'"]);
  assert.deepEqual(page.get("connect-src"), ["'self'"]);
  assert.deepEqual(page.get("img-src"), ["'self'", "data:", "blob:"]);
  assert.deepEqual(page.get("font-src"), ["'self'"], "polices servies par le site (/fonts), plus en data:");
  for (const name of ["object-src", "base-uri", "frame-ancestors"]) assert.deepEqual(page.get(name), ["'none'"], name);
  assert.deepEqual(page.get("form-action"), ["'self'"]);
  const dev = directives(pageContentSecurityPolicy(true));
  assert.ok(dev.get("script-src")!.includes("'unsafe-eval'") && dev.get("connect-src")!.includes("ws:"), "rechargement à chaud de next dev");
});

const dir = mkdtempSync(join(tmpdir(), "cb-csp-"));
after(() => rmSync(dir, { recursive: true, force: true }));

test("/espace : seuls ses scripts en ligne, reconnus à leur empreinte, s'exécutent", () => {
  const file = join(dir, "espace.html");
  execFileSync(process.execPath, ["web/build.mjs", file], { stdio: "pipe" });
  const html = readFileSync(file, "utf8");
  const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]+)" \/>/.exec(html);
  assert.ok(meta, "balise <meta> de la politique de contenu");
  assert.ok(meta.index < html.indexOf("<script"), "politique posée avant le premier script");
  const policy = directives(meta[1]);
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 3, "thème, « Chargement… » et application");
  assert.ok(scripts.every(([, attrs]) => !attrs.includes("src")), "aucun script externe");
  // Empreinte calculée comme le navigateur : sha256 du texte du script, en base64.
  const hashes = scripts.map(([, , body]) => `'sha256-${createHash("sha256").update(body).digest("base64")}'`);
  assert.deepEqual(policy.get("script-src"), hashes);
  assert.deepEqual(policy.get("object-src"), ["'none'"]);
  assert.deepEqual(policy.get("base-uri"), ["'none'"]);
});

test("application : aucun attribut on…= ni lien javascript: (bloqués par la politique de contenu de /espace)", () => {
  const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : f.endsWith(".js") ? [join(d, f)] : []));
  const found = files("web/src").flatMap((f) => readFileSync(f, "utf8").split("\n").flatMap((line, i) =>
    /\son[a-z]+\s*=\s*["'$]|javascript:/i.test(line) ? [`${f}:${i + 1}`] : []));
  assert.deepEqual(found, []);
});
