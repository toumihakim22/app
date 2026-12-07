// Suivi des erreurs du serveur (lib/server/monitoring.ts), sans base : forme d'une sorte d'erreur (identifiants,
// références et nombres retirés), empreinte, valeurs des requêtes SQL jamais gardées, adresses des alertes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { alertRecipients, errorDetails, errorFingerprint, normalizeError } from "../lib/server/monitoring";

test("même sorte d'erreur malgré les identifiants, références et nombres qui changent", () => {
  assert.equal(normalizeError("Clip 4k2abcdefghij9xq introuvable"), "Clip :id introuvable");
  assert.equal(normalizeError("Clip abcdefghijklmnop introuvable"), "Clip :id introuvable");
  assert.equal(normalizeError("Montant inattendu (webhook) : 1500 DA payés pour une recharge de 2000 DA (réf. T-7K3F9Q, checkout 01hj8nqd5s4x6h3h0ckt5vvd3v)"),
    "Montant inattendu (webhook) : # DA payés pour une recharge de # DA (réf. T-…, checkout :id)");
  // Références de 8 caractères (depuis l'audit final, M3) comme les anciennes de 6 : une seule sorte d'erreur.
  assert.equal(normalizeError("Recharge T-7K3F9Q2M introuvable"), "Recharge T-… introuvable");
  assert.equal(normalizeError("Recharge T-0A1B2C3D introuvable"), normalizeError("Recharge T-7K3F9Q introuvable"));
  assert.equal(normalizeError("id 49a3999c-0ce1-4ea6-ab68-afcd6dc2e794 refusé"), "id :id refusé");
  assert.equal(normalizeError("api.tiktok.com : 429 Too Many Requests"), "api.tiktok.com : # Too Many Requests");
  // Les mots, même longs, et les sources restent tels quels.
  for (const s of ["POST /api/clips/[id]/review", "relevé des vues (TikTok)", "Vérification_instantanée_impossible", 'relation "campaigns" does not exist']) assert.equal(normalizeError(s), s);
  assert.equal(errorFingerprint("relevé des vues (YouTube)", "Clip 4k2abcdefghij9xq : quota"), errorFingerprint("relevé des vues (YouTube)", "Clip zzzzzzzzzzzzzzz1 : quota"));
  assert.notEqual(errorFingerprint("relevé des vues (YouTube)", "quota"), errorFingerprint("relevé des vues (TikTok)", "quota"));
  assert.match(errorFingerprint("a", "b"), /^[0-9a-f]{32}$/);
});

test("requête SQL en échec : cause PostgreSQL en tête, valeurs jamais gardées (message et pile)", () => {
  const err = new DrizzleQueryError('select "id" from "users" where "email" = $1', ["secret@exemple.dz", "ligne\nsuite"], new Error('relation "users" does not exist'));
  const { message, stack } = errorDetails(err);
  assert.equal(message, 'relation "users" does not exist · Failed query: select "id" from "users" where "email" = $1\nparams: …');
  assert.ok(stack && /\n {4}at /.test(stack));
  for (const secret of ["secret@exemple.dz", "suite"]) assert.ok(!`${message}${stack}`.includes(secret), secret);
  // Autres erreurs : message et pile tels quels, valeur non Error convertie.
  assert.equal(errorDetails(new Error("simple")).message, "simple");
  assert.equal(errorDetails("texte").message, "texte");
  assert.equal(errorDetails(new Error("x".repeat(5_000))).message.length, 1_000);
});

test("adresses des alertes : séparées par des virgules, espaces et vides ignorés", () => {
  assert.deepEqual(alertRecipients(" a@clipboost.dz, b@exemple.dz ,,"), ["a@clipboost.dz", "b@exemple.dz"]);
  assert.deepEqual(alertRecipients(""), []);
});
