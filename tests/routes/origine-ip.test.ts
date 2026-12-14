// Audit du 14 décembre, points 5 et 6. CSRF : une requête qui modifie des données, avec les cookies d'un compte, est
// refusée si elle vient d'un autre site, d'après Origin ou, sans Origin, d'après Sec-Fetch-Site ; un client hors
// navigateur (ni l'un ni l'autre) passe. Adresse IP des limites de requêtes : seule celle écrite par le proxy de confiance
// compte, une adresse ajoutée par le client à X-Forwarded-For ne permet pas d'échapper à la limite.
import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { clientIp, trustedHops } from "../../lib/server/http";
import { fails, ok, signup } from "./actors";
import { client, withTestDb } from "./harness";

withTestDb("cb-routes-origine-ip-");

const withCookies = (from: { jar: Map<string, string> }, options: Parameters<typeof client>[0]) => {
  const c = client(options);
  for (const [k, v] of from.jar) c.jar.set(k, v);
  return c;
};

test("CSRF : Origin d'un autre site, Origin « null », ou Sec-Fetch-Site cross-site / same-site sans Origin : refusés", async () => {
  const clipper = await signup("clipper");
  const body = { bio: "Bio modifiée" };
  const noOrigin = withCookies(clipper, { origin: null });
  for (const site of ["cross-site", "same-site"]) {
    fails(await noOrigin("PATCH", "/api/me", body, { headers: { "sec-fetch-site": site } }), 403, "Origine non autorisée");
  }
  fails(await withCookies(clipper, { origin: "null" })("PATCH", "/api/me", body), 403, "Origine non autorisée");
  fails(await withCookies(clipper, { origin: "https://site.example" })("PATCH", "/api/me", body, { headers: { "sec-fetch-site": "same-origin" } }), 403, "Origine non autorisée");
  // Le site lui-même, avec ou sans Origin, et un client hors navigateur : acceptés.
  ok(await clipper("PATCH", "/api/me", body, { headers: { "sec-fetch-site": "same-origin" } }), "même origine");
  ok(await noOrigin("PATCH", "/api/me", body, { headers: { "sec-fetch-site": "same-origin" } }), "même origine sans Origin");
  ok(await noOrigin("PATCH", "/api/me", body), "client hors navigateur");
  // Lecture (GET) : jamais bloquée par ce contrôle.
  ok(await withCookies(clipper, { origin: "https://site.example" })("GET", "/api/state", undefined, { headers: { "sec-fetch-site": "cross-site" } }), "lecture");
});

const req = (headers: Record<string, string>) => new NextRequest("http://localhost/api/x", { headers });

test("adresse IP : sur Vercel, l'en-tête de Vercel ; ailleurs, l'entrée du proxy de confiance, jamais celle inventée par le client", () => {
  const vercel = { VERCEL: "1" };
  assert.equal(clientIp(req({ "x-vercel-forwarded-for": "203.0.113.7", "x-forwarded-for": "198.51.100.1" }), vercel), "203.0.113.7");
  assert.equal(clientIp(req({ "x-forwarded-for": "203.0.113.8" }), vercel), "203.0.113.8");
  // Un proxy (nginx ajoute l'adresse qu'il voit à la fin) : l'entrée inventée par le client, à gauche, est ignorée.
  assert.equal(clientIp(req({ "x-forwarded-for": "1.2.3.4, 203.0.113.9" }), {}), "203.0.113.9");
  assert.equal(clientIp(req({ "x-forwarded-for": "1.2.3.4, 5.6.7.8, 203.0.113.10, 10.0.0.2" }), { TRUSTED_PROXY_HOPS: "2" }), "203.0.113.10");
  assert.equal(clientIp(req({ "x-forwarded-for": "2001:db8::1" }), {}), "2001:db8::1");
  assert.equal(clientIp(req({ "x-forwarded-for": "pas-une-adresse" }), {}), "inconnue");
  assert.equal(clientIp(req({}), {}), "local");
  assert.deepEqual(["0", "6", "deux", undefined, "3"].map((v) => trustedHops({ TRUSTED_PROXY_HOPS: v })), [1, 1, 1, 1, 3]);
});

test("limite de connexion : changer l'adresse inventée à gauche de X-Forwarded-For ne remet pas le compteur à zéro", async () => {
  const forged = (fake: string) => client({ ip: `${fake}, 203.0.113.77` });
  const results = [];
  for (let i = 0; i < 25; i++) results.push((await forged(`10.9.8.${i}`)("POST", "/api/auth/login", { email: "personne@test.dz", password: "Mauvais2026" })).status);
  assert.ok(results.includes(429), `aucun 429 sur 25 essais : ${results.join(",")}`);
});
