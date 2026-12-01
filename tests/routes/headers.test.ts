// En-têtes de cache des réponses de l'API : une réponse JSON (données du compte connecté, erreur comprise) n'est jamais
// gardée en cache ; une image envoyée (/api/media/<id>, adresse nouvelle à chaque image) garde son cache d'un an. Les
// en-têtes de sécurité de next.config.ts sont vérifiés sur un vrai serveur (scripts/check-production-start.mjs).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fails, ok, signup } from "./actors";
import { client, withTestDb } from "./harness";

withTestDb("cb-routes-headers-");

// PNG 4×4 rouge.
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAEAQMAAACTPww9AAAAA1BMVEX/AAAZ4gk3AAAAC0lEQVQI12NgQAcAABQAAWo9jqcAAAAASUVORK5CYII=";

test("réponses JSON jamais gardées en cache, images envoyées gardées un an", async () => {
  const visitor = client({ ip: "203.0.113.77" });
  const anonymous = ok(await visitor("GET", "/api/state"), "état public");
  assert.equal(anonymous.headers.get("cache-control"), "no-store");
  const refused = await visitor("PATCH", "/api/me", { name: "Personne" });
  fails(refused, 401);
  assert.equal(refused.headers.get("cache-control"), "no-store", "erreur");

  const clipper = await signup("clipper");
  ok(await clipper("PATCH", "/api/me", { avatar: PNG }), "photo de profil");
  const me = ok(await clipper("GET", "/api/state"), "état du clipper");
  assert.equal(me.headers.get("cache-control"), "no-store");
  const avatar = me.data.users.find((u: { id: string }) => u.id === clipper.id).avatar as string;
  assert.match(avatar, /^\/api\/media\//);
  const image = await clipper("GET", avatar);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "image/png");
  assert.equal(image.headers.get("cache-control"), "public, max-age=31536000, immutable");
});
