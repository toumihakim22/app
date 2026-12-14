// Clé du HMAC des codes envoyés par email (lib/server/codes.ts) : CODE_SECRET, sinon dérivée de CRON_SECRET, sinon clé
// de développement ; refusée en production sans l'une ni l'autre.
import assert from "node:assert/strict";
import { test } from "node:test";
import { codeKey, hashCode, sameHash } from "../lib/server/codes";

test("clé des codes : CODE_SECRET d'abord, sinon dérivée de CRON_SECRET, jamais CRON_SECRET elle-même", () => {
  const own = codeKey({ CODE_SECRET: "x".repeat(40), CRON_SECRET: "y".repeat(20) });
  assert.equal(own.toString(), "x".repeat(40));
  const derived = codeKey({ CRON_SECRET: "y".repeat(20) });
  assert.equal(derived.length, 32);
  assert.notEqual(derived.toString("utf8"), "y".repeat(20));
  assert.ok(!derived.equals(codeKey({ CRON_SECRET: "z".repeat(20) })));
  assert.ok(codeKey({ NODE_ENV: "test" }).length > 0);
  assert.throws(() => codeKey({ NODE_ENV: "production" }), /CODE_SECRET ou CRON_SECRET/);
});

test("empreinte d'un code : dépend de la clé, de l'adresse, du but et du code ; comparaison exacte", () => {
  const k1 = Buffer.from("a".repeat(32)), k2 = Buffer.from("b".repeat(32));
  const h = hashCode("a@b.dz", "signup", "123456", k1);
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.notEqual(h, hashCode("a@b.dz", "signup", "123456", k2));
  assert.notEqual(h, hashCode("a@b.dz", "reset", "123456", k1));
  assert.notEqual(h, hashCode("c@b.dz", "signup", "123456", k1));
  assert.notEqual(h, hashCode("a@b.dz", "signup", "123457", k1));
  assert.ok(sameHash(h, hashCode("a@b.dz", "signup", "123456", k1)));
  assert.ok(!sameHash(h, h.slice(0, 63)));
  assert.ok(!sameHash(h, `${h.slice(0, 63)}0` === h ? `${h.slice(0, 63)}1` : `${h.slice(0, 63)}0`));
});
