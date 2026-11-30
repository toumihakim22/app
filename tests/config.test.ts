// Configuration de production (lib/server/config.ts) : variables obligatoires (base, Resend, expéditeur, secret de la
// tâche planifiée), valeurs mal écrites, clé de test de Chargily refusée pour un déploiement de production sur Vercel,
// adresses des alertes (ALERT_EMAIL : facultative, avertissement si absente, refusée si mal écrite).
import assert from "node:assert/strict";
import { test } from "node:test";
import { assertProductionConfig, productionConfigErrors, productionConfigWarnings } from "../lib/server/config";

const VALID = {
  DATABASE_URL: "postgres://clipboost:secret@db.example.dz:5432/clipboost",
  RESEND_API_KEY: "re_123456789_abcdefghijkl",
  EMAIL_FROM: "ClipBoost <no-reply@clipboost.dz>",
  CRON_SECRET: "0123456789abcdef0123456789abcdef",
  ALERT_EMAIL: "equipe@clipboost.dz",
};
const errorsWith = (change: Record<string, string | undefined>) => productionConfigErrors({ ...VALID, ...change });

test("configuration complète : aucune erreur", () => {
  assert.deepEqual(productionConfigErrors(VALID), []);
  assert.doesNotThrow(() => assertProductionConfig(VALID));
  // Expéditeur sans nom, nom collé à l'adresse, adresse publique correcte, clé Chargily réelle : acceptés.
  assert.deepEqual(errorsWith({ EMAIL_FROM: "no-reply@clipboost.dz" }), []);
  assert.deepEqual(errorsWith({ EMAIL_FROM: "ClipBoost<no-reply@clipboost.dz>" }), []);
  assert.deepEqual(errorsWith({ APP_URL: "https://clipboost.dz", VERCEL_ENV: "production", CHARGILY_SECRET_KEY: "live_sk_abc" }), []);
});

test("variables obligatoires absentes : une erreur chacune, toutes listées", () => {
  const errors = productionConfigErrors({});
  assert.equal(errors.length, 4);
  for (const name of ["DATABASE_URL", "RESEND_API_KEY", "EMAIL_FROM", "CRON_SECRET"]) assert.ok(errors.some((e) => e.startsWith(`${name} manquante`)), name);
  assert.throws(() => assertProductionConfig({}), (err: Error) => err.message.startsWith("Configuration de production invalide :\n- DATABASE_URL manquante") && err.message.split("\n- ").length === 5);
  assert.match(errorsWith({ RESEND_API_KEY: "" })[0], /^RESEND_API_KEY manquante/);
});

test("valeurs mal écrites refusées", () => {
  for (const key of ["abc123", " re_abc", "re_abc ", '"re_abc"', "re_"]) assert.match(errorsWith({ RESEND_API_KEY: key }).join(), /^RESEND_API_KEY invalide/, key);
  for (const from of ["ClipBoost", "no-reply@clipboost", "ClipBoost <no-reply@clipboost.dz", "<no-reply@clipboost.dz>", "a@b.dz, c@d.dz"]) assert.match(errorsWith({ EMAIL_FROM: from }).join(), /^EMAIL_FROM invalide/, from);
  assert.match(errorsWith({ CRON_SECRET: "court" }).join(), /^CRON_SECRET manquante ou trop courte/);
  assert.deepEqual(errorsWith({ CRON_SECRET: "x".repeat(16) }), []);
  for (const url of ["http://clipboost.dz", "https://clipboost.dz/", "https://clipboost.dz/espace", "clipboost.dz"]) assert.match(errorsWith({ APP_URL: url }).join(), /^APP_URL invalide/, url);
});

test("clé de test de Chargily : refusée pour la production sur Vercel, avertissement ailleurs", () => {
  assert.match(errorsWith({ VERCEL_ENV: "production", CHARGILY_SECRET_KEY: "test_sk_abc" }).join(), /^CHARGILY_SECRET_KEY est une clé de test/);
  assert.deepEqual(errorsWith({ VERCEL_ENV: "preview", CHARGILY_SECRET_KEY: "test_sk_abc" }), []);
  assert.equal(productionConfigWarnings({ ...VALID, CHARGILY_SECRET_KEY: "test_sk_abc" }).length, 1);
  assert.deepEqual(productionConfigWarnings({ ...VALID, VERCEL_ENV: "production", CHARGILY_SECRET_KEY: "test_sk_abc" }), []);
  assert.deepEqual(productionConfigWarnings({ ...VALID, CHARGILY_SECRET_KEY: "live_sk_abc" }), []);
});

test("adresses des alertes : facultatives (avertissement), une ou plusieurs, refusées si mal écrites", () => {
  assert.deepEqual(errorsWith({ ALERT_EMAIL: undefined }), []);
  assert.deepEqual(errorsWith({ ALERT_EMAIL: "  " }), []);
  for (const value of [undefined, "", " "]) assert.match(productionConfigWarnings({ ...VALID, ALERT_EMAIL: value }).join(), /^ALERT_EMAIL absente/);
  assert.deepEqual(errorsWith({ ALERT_EMAIL: "a@clipboost.dz, b@exemple.dz" }), []);
  for (const value of ["equipe", "equipe@clipboost", "a@clipboost.dz,,b@clipboost.dz", "a@clipboost.dz; b@clipboost.dz", "Équipe <a@clipboost.dz>"]) {
    assert.match(errorsWith({ ALERT_EMAIL: value }).join(), /^ALERT_EMAIL invalide/, value);
  }
});
