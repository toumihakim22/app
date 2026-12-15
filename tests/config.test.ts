// Configuration de production (lib/server/config.ts) : variables obligatoires (base, Resend, expéditeur, secret de la
// tâche planifiée), valeurs mal écrites, clé de test de Chargily refusée en production (sur Vercel comme ailleurs), clé des codes email,
// adresses des alertes (ALERT_EMAIL : facultative, avertissement si absente, refusée si mal écrite), boîte unique du
// staging (EMAIL_REDIRECT_TO : déploiement de test seulement, refusée en production), double authentification de
// l'équipe facultative (ADMIN_2FA_OPTIONAL : déploiement de test seulement, refusée et ignorée en production).
import assert from "node:assert/strict";
import { test } from "node:test";
import { adminTwoFactorOptional, assertProductionConfig, emailRedirect, productionConfigErrors, productionConfigWarnings } from "../lib/server/config";

const VALID = {
  DATABASE_URL: "postgres://clipboost:secret@db.example.dz:5432/clipboost",
  RESEND_API_KEY: "re_123456789_abcdefghijkl",
  EMAIL_FROM: "LOOP <no-reply@loop.demo>",
  CRON_SECRET: "0123456789abcdef0123456789abcdef",
  ALERT_EMAIL: "equipe@loop.demo",
};
const errorsWith = (change: Record<string, string | undefined>) => productionConfigErrors({ ...VALID, ...change });

test("configuration complète : aucune erreur", () => {
  assert.deepEqual(productionConfigErrors(VALID), []);
  assert.doesNotThrow(() => assertProductionConfig(VALID));
  // Expéditeur sans nom, nom collé à l'adresse, adresse publique correcte, clé Chargily réelle : acceptés.
  assert.deepEqual(errorsWith({ EMAIL_FROM: "no-reply@loop.demo" }), []);
  assert.deepEqual(errorsWith({ EMAIL_FROM: "LOOP<no-reply@loop.demo>" }), []);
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
  for (const from of ["LOOP", "no-reply@clipboost", "LOOP <no-reply@loop.demo", "<no-reply@loop.demo>", "a@b.dz, c@d.dz"]) assert.match(errorsWith({ EMAIL_FROM: from }).join(), /^EMAIL_FROM invalide/, from);
  assert.match(errorsWith({ CRON_SECRET: "court" }).join(), /^CRON_SECRET manquante ou trop courte/);
  assert.deepEqual(errorsWith({ CRON_SECRET: "x".repeat(16) }), []);
  for (const url of ["http://clipboost.dz", "https://clipboost.dz/", "https://clipboost.dz/espace", "clipboost.dz"]) assert.match(errorsWith({ APP_URL: url }).join(), /^APP_URL invalide/, url);
});

test("clé de test de Chargily : refusée en production, sur Vercel comme ailleurs ; avertissement sur un preview", () => {
  assert.match(errorsWith({ VERCEL_ENV: "production", CHARGILY_SECRET_KEY: "test_sk_abc" }).join(), /^CHARGILY_SECRET_KEY est une clé de test/);
  // Hors de Vercel (VERCEL_ENV absent) : un serveur de production est la production (audit du 14 décembre).
  assert.match(errorsWith({ CHARGILY_SECRET_KEY: "test_sk_abc" }).join(), /^CHARGILY_SECRET_KEY est une clé de test/);
  assert.match(errorsWith({ VERCEL_ENV: "", CHARGILY_SECRET_KEY: " test_sk_abc " }).join(), /^CHARGILY_SECRET_KEY est une clé de test/);
  assert.deepEqual(errorsWith({ VERCEL_ENV: "preview", CHARGILY_SECRET_KEY: "test_sk_abc" }), []);
  assert.deepEqual(errorsWith({ VERCEL_ENV: "development", CHARGILY_SECRET_KEY: "test_sk_abc" }), []);
  assert.deepEqual(errorsWith({ CHARGILY_SECRET_KEY: "live_sk_abc" }), []);
  assert.equal(productionConfigWarnings({ ...VALID, VERCEL_ENV: "preview", CHARGILY_SECRET_KEY: "test_sk_abc" }).length, 1);
  assert.deepEqual(productionConfigWarnings({ ...VALID, CHARGILY_SECRET_KEY: "test_sk_abc" }), []);
  assert.deepEqual(productionConfigWarnings({ ...VALID, VERCEL_ENV: "production", CHARGILY_SECRET_KEY: "test_sk_abc" }), []);
  assert.deepEqual(productionConfigWarnings({ ...VALID, CHARGILY_SECRET_KEY: "live_sk_abc" }), []);
});

test("clé des codes email : facultative (vide comme absente), 32 caractères au moins si elle est donnée", () => {
  assert.deepEqual(errorsWith({ CODE_SECRET: "k".repeat(32) }), []);
  assert.match(errorsWith({ CODE_SECRET: "k".repeat(31) }).join(), /^CODE_SECRET trop courte/);
  assert.deepEqual(errorsWith({ CODE_SECRET: "" }), []);
});

test("proxys de confiance : facultatifs, de 1 à 5", () => {
  for (const v of ["1", "3", "5", ""]) assert.deepEqual(errorsWith({ TRUSTED_PROXY_HOPS: v }), []);
  for (const v of ["0", "6", "deux"]) assert.match(errorsWith({ TRUSTED_PROXY_HOPS: v }).join(), /^TRUSTED_PROXY_HOPS invalide/);
});

test("adresses des alertes : facultatives (avertissement), une ou plusieurs, refusées si mal écrites", () => {
  assert.deepEqual(errorsWith({ ALERT_EMAIL: undefined }), []);
  assert.deepEqual(errorsWith({ ALERT_EMAIL: "  " }), []);
  for (const value of [undefined, "", " "]) assert.match(productionConfigWarnings({ ...VALID, ALERT_EMAIL: value }).join(), /^ALERT_EMAIL absente/);
  assert.deepEqual(errorsWith({ ALERT_EMAIL: "a@loop.demo, b@exemple.dz" }), []);
  for (const value of ["equipe", "equipe@clipboost", "a@loop.demo,,b@loop.demo", "a@loop.demo; b@loop.demo", "Équipe <a@loop.demo>"]) {
    assert.match(errorsWith({ ALERT_EMAIL: value }).join(), /^ALERT_EMAIL invalide/, value);
  }
});

test("boîte unique du staging : déploiement de test ou développement seulement, refusée en production", () => {
  const TO = "moi@exemple.dz";
  // Staging (déploiement de test de Vercel) : acceptée, avec un avertissement ; mal écrite : refusée.
  for (const VERCEL_ENV of ["preview", "development"]) {
    assert.deepEqual(errorsWith({ VERCEL_ENV, EMAIL_REDIRECT_TO: TO }), [], VERCEL_ENV);
    assert.match(productionConfigWarnings({ ...VALID, VERCEL_ENV, EMAIL_REDIRECT_TO: TO }).join(), /EMAIL_REDIRECT_TO : tous les emails partent vers une seule boîte/);
    for (const bad of ["moi", "a@exemple.dz, b@exemple.dz", "Moi <moi@exemple.dz>"]) {
      assert.match(errorsWith({ VERCEL_ENV, EMAIL_REDIRECT_TO: bad }).join(), /^EMAIL_REDIRECT_TO invalide/, bad);
    }
  }
  // Production, sur Vercel comme ailleurs : le serveur refuse de démarrer (et la construction de production échoue).
  for (const VERCEL_ENV of ["production", undefined, ""]) {
    assert.match(errorsWith({ VERCEL_ENV, EMAIL_REDIRECT_TO: TO }).join(), /^EMAIL_REDIRECT_TO est réservée au staging/, String(VERCEL_ENV));
    assert.throws(() => assertProductionConfig({ ...VALID, VERCEL_ENV, EMAIL_REDIRECT_TO: TO }), /EMAIL_REDIRECT_TO est réservée au staging/);
  }
  assert.deepEqual(errorsWith({ EMAIL_REDIRECT_TO: " " }), []);
  assert.deepEqual(productionConfigWarnings({ ...VALID, EMAIL_REDIRECT_TO: TO }), []);

  // Adresse utilisée par l'envoi : jamais en production, même si le serveur démarrait quand même.
  assert.equal(emailRedirect({ VERCEL_ENV: "preview", NODE_ENV: "production", EMAIL_REDIRECT_TO: ` ${TO} ` }), TO);
  assert.equal(emailRedirect({ VERCEL_ENV: "development", NODE_ENV: "production", EMAIL_REDIRECT_TO: TO }), TO);
  assert.equal(emailRedirect({ NODE_ENV: "development", EMAIL_REDIRECT_TO: TO }), TO);
  assert.equal(emailRedirect({ NODE_ENV: "test", EMAIL_REDIRECT_TO: TO }), TO);
  assert.equal(emailRedirect({ VERCEL_ENV: "production", NODE_ENV: "production", EMAIL_REDIRECT_TO: TO }), null);
  assert.equal(emailRedirect({ VERCEL_ENV: "production", NODE_ENV: "development", EMAIL_REDIRECT_TO: TO }), null);
  assert.equal(emailRedirect({ NODE_ENV: "production", EMAIL_REDIRECT_TO: TO }), null);
  assert.equal(emailRedirect({ VERCEL_ENV: "preview", NODE_ENV: "production", EMAIL_REDIRECT_TO: "a@exemple.dz, b@exemple.dz" }), null);
  assert.equal(emailRedirect({ VERCEL_ENV: "preview", NODE_ENV: "production" }), null);
});

test("double authentification de l'équipe facultative : déploiement de test seulement, refusée et ignorée en production", () => {
  // Staging (déploiement de test de Vercel) : 1 (facultative, avec un avertissement) ou 0 (obligatoire) ; autre valeur refusée.
  for (const VERCEL_ENV of ["preview", "development"]) {
    assert.deepEqual(errorsWith({ VERCEL_ENV, ADMIN_2FA_OPTIONAL: "1" }), [], VERCEL_ENV);
    assert.deepEqual(errorsWith({ VERCEL_ENV, ADMIN_2FA_OPTIONAL: "0" }), [], VERCEL_ENV);
    assert.match(productionConfigWarnings({ ...VALID, VERCEL_ENV, ADMIN_2FA_OPTIONAL: "1" }).join(), /ADMIN_2FA_OPTIONAL : double authentification de l'équipe facultative/);
    assert.deepEqual(productionConfigWarnings({ ...VALID, VERCEL_ENV, ADMIN_2FA_OPTIONAL: "0" }), []);
    for (const bad of ["true", "oui", "2", "yes"]) {
      assert.match(errorsWith({ VERCEL_ENV, ADMIN_2FA_OPTIONAL: bad }).join(), /^ADMIN_2FA_OPTIONAL invalide/, bad);
    }
  }
  // Production, sur Vercel comme ailleurs : le serveur refuse de démarrer, quelle que soit la valeur.
  for (const VERCEL_ENV of ["production", undefined, ""]) {
    for (const value of ["1", "0", "true"]) {
      assert.match(errorsWith({ VERCEL_ENV, ADMIN_2FA_OPTIONAL: value }).join(), /^ADMIN_2FA_OPTIONAL est réservée au staging/, `${VERCEL_ENV} ${value}`);
    }
    assert.throws(() => assertProductionConfig({ ...VALID, VERCEL_ENV, ADMIN_2FA_OPTIONAL: "1" }), /ADMIN_2FA_OPTIONAL est réservée au staging/);
  }
  assert.deepEqual(errorsWith({ ADMIN_2FA_OPTIONAL: " " }), []);
  assert.deepEqual(productionConfigWarnings({ ...VALID, VERCEL_ENV: "production", ADMIN_2FA_OPTIONAL: "1" }), []);

  // Règle appliquée aux connexions : jamais en production, même si le serveur démarrait quand même.
  assert.equal(adminTwoFactorOptional({ VERCEL_ENV: "preview", NODE_ENV: "production", ADMIN_2FA_OPTIONAL: " 1 " }), true);
  assert.equal(adminTwoFactorOptional({ VERCEL_ENV: "development", NODE_ENV: "production", ADMIN_2FA_OPTIONAL: "1" }), true);
  assert.equal(adminTwoFactorOptional({ NODE_ENV: "development", ADMIN_2FA_OPTIONAL: "1" }), true);
  assert.equal(adminTwoFactorOptional({ NODE_ENV: "test", ADMIN_2FA_OPTIONAL: "1" }), true);
  assert.equal(adminTwoFactorOptional({ VERCEL_ENV: "production", NODE_ENV: "production", ADMIN_2FA_OPTIONAL: "1" }), false);
  assert.equal(adminTwoFactorOptional({ VERCEL_ENV: "production", NODE_ENV: "development", ADMIN_2FA_OPTIONAL: "1" }), false);
  assert.equal(adminTwoFactorOptional({ NODE_ENV: "production", ADMIN_2FA_OPTIONAL: "1" }), false);
  assert.equal(adminTwoFactorOptional({ ADMIN_2FA_OPTIONAL: "1" }), false, "serveur sans NODE_ENV : obligatoire");
  for (const value of ["0", "true", "", undefined]) {
    assert.equal(adminTwoFactorOptional({ VERCEL_ENV: "preview", NODE_ENV: "production", ADMIN_2FA_OPTIONAL: value }), false, String(value));
  }
});
