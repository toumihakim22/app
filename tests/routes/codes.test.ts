// Codes envoyés par email (audit du 14 décembre, points 1 et 2) : un essai est compté avant d'être jugé, si bien que des
// essais simultanés ne dépassent jamais la limite de 5 ; un bon code envoyé plusieurs fois en même temps n'ouvre qu'un
// compte ; l'empreinte enregistrée est un HMAC avec une clé hors de la base, jamais le SHA-256 de « email:code ».
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "../../lib/server/db";
import { codeKey, hashCode } from "../../lib/server/codes";
import { PASSWORD, ok } from "./actors";
import { client, warmPool, withTestDb } from "./harness";

withTestDb("cb-routes-codes-");

let n = 0;
const ip = () => `198.19.0.${++n}`;
const newEmail = () => `code-${++n}-${Date.now()}@test.dz`;
const signupBody = (email: string) => ({ role: "clipper", name: "Code", email, country: "Algérie", password: PASSWORD, terms: true, adult: true });
const row = async (email: string) =>
  (await (await getDb()).select().from(schema.emailCodes).where(and(eq(schema.emailCodes.email, email), eq(schema.emailCodes.purpose, "signup"))))[0];
const users = async (email: string) => (await (await getDb()).select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email))).length;
const wrong = (code: string) => (code === "000000" ? "111111" : "000000");

test("empreinte du code : HMAC avec une clé hors de la base, pas le SHA-256 de « email:code »", async () => {
  const email = newEmail();
  const { data } = ok(await client({ ip: ip() })("POST", "/api/auth/signup", signupBody(email)), "inscription");
  const saved = (await row(email))!.codeHash;
  assert.notEqual(saved, createHash("sha256").update(`${email}:${data.devCode}`).digest("hex"));
  assert.equal(saved, hashCode(email, "signup", data.devCode, codeKey()));
});

test("10 mauvais codes envoyés en même temps : 5 essais comptés au plus, puis le bon code est refusé", async () => {
  await warmPool(10);
  const email = newEmail();
  const { data } = ok(await client({ ip: ip() })("POST", "/api/auth/signup", signupBody(email)), "inscription");
  const results = await Promise.all(Array.from({ length: 10 }, () => client({ ip: ip() })("POST", "/api/auth/verify", { email, code: wrong(data.devCode) })));
  const errors = results.map((r) => [r.status, r.data.error]);
  assert.equal(errors.filter(([s, e]) => s === 400 && e === "Code incorrect").length, 5, JSON.stringify(errors));
  assert.equal(errors.filter(([s, e]) => s === 400 && e === "Trop d'essais, demandez un nouveau code").length, 5, JSON.stringify(errors));
  assert.equal((await row(email))!.attempts, 5);
  const late = await client({ ip: ip() })("POST", "/api/auth/verify", { email, code: data.devCode });
  assert.deepEqual([late.status, late.data.error], [400, "Trop d'essais, demandez un nouveau code"]);
  assert.equal(await users(email), 0);
});

test("le bon code envoyé 5 fois en même temps : un seul compte créé, les autres reçoivent « Code expiré »", async () => {
  await warmPool(5);
  const email = newEmail();
  const { data } = ok(await client({ ip: ip() })("POST", "/api/auth/signup", signupBody(email)), "inscription");
  const results = await Promise.all(Array.from({ length: 5 }, () => client({ ip: ip() })("POST", "/api/auth/verify", { email, code: data.devCode })));
  assert.equal(results.filter((r) => r.status === 200).length, 1, JSON.stringify(results.map((r) => [r.status, r.data])));
  for (const r of results.filter((x) => x.status !== 200)) assert.deepEqual([r.status, r.data.error], [400, "Code expiré, demandez-en un nouveau"]);
  assert.equal(await users(email), 1);
  assert.equal(await row(email), undefined);
});

test("code expiré : refusé même juste, et son essai n'est pas compté", async () => {
  const email = newEmail();
  const { data } = ok(await client({ ip: ip() })("POST", "/api/auth/signup", signupBody(email)), "inscription");
  const db = await getDb();
  await db.update(schema.emailCodes).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.emailCodes.email, email));
  const r = await client({ ip: ip() })("POST", "/api/auth/verify", { email, code: data.devCode });
  assert.deepEqual([r.status, r.data.error], [400, "Code expiré, demandez-en un nouveau"]);
  assert.equal((await row(email))!.attempts, 0);
});
