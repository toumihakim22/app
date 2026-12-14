// Signature des id_token de Google et d'Apple (lib/server/jwt.ts, audit du 14 décembre, point 4) : vraie paire de clés
// RSA générée par le test, liste de clés publiques (JWKS) servie par un faux fetch. Jeton valable accepté ; jeton
// modifié, signé par une autre clé, sans signature, en « none » ou HS256, ou d'une clé inconnue : refusé.
import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, sign } from "node:crypto";
import { beforeEach, test } from "node:test";
import { clearJwksCache, jwtSignatureError } from "../lib/server/jwt";

const URL = "https://fournisseur.test/keys";
const pair = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
const good = pair(), other = pair();
const jwk = (k: typeof good, kid: string) => ({ ...k.publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" });
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const claims = { iss: "https://accounts.google.com", aud: "client", sub: "123", nonce: "n", exp: Math.floor(Date.now() / 1000) + 600 };
function token(k: typeof good, kid = "k1", body: object = claims, alg = "RS256") {
  const data = `${b64({ alg, kid, typ: "JWT" })}.${b64(body)}`;
  return `${data}.${sign("sha256", Buffer.from(data), k.privateKey).toString("base64url")}`;
}
let served: object[] = [], calls = 0;
const fakeFetch = async () => {
  calls++;
  return new Response(JSON.stringify({ keys: served }), { status: 200, headers: { "content-type": "application/json" } });
};
beforeEach(() => {
  clearJwksCache();
  served = [jwk(good, "k1")];
  calls = 0;
});

test("jeton signé par la clé publiée : accepté, clés gardées en cache", async () => {
  assert.equal(await jwtSignatureError(token(good), URL, fakeFetch), null);
  assert.equal(await jwtSignatureError(token(good), URL, fakeFetch), null);
  assert.equal(calls, 1);
});

test("jeton modifié, signé par une autre clé ou sans signature : refusé", async () => {
  const t = token(good);
  const [h, , s] = t.split(".");
  assert.equal(await jwtSignatureError(`${h}.${b64({ ...claims, sub: "autre" })}.${s}`, URL, fakeFetch), "signature invalide");
  assert.equal(await jwtSignatureError(token(other), URL, fakeFetch), "signature invalide");
  assert.equal(await jwtSignatureError(`${h}.${t.split(".")[1]}.`, URL, fakeFetch), "jeton mal formé");
  assert.equal(await jwtSignatureError("abc", URL, fakeFetch), "jeton mal formé");
});

test("algorithmes « none » et HS256 refusés, même avec une « signature » calculée avec la clé publique", async () => {
  const body = b64(claims);
  const none = `${b64({ alg: "none", kid: "k1" })}.${body}.x`;
  assert.match((await jwtSignatureError(none, URL, fakeFetch))!, /^algorithme refusé/);
  const hsData = `${b64({ alg: "HS256", kid: "k1" })}.${body}`;
  const hs = `${hsData}.${createHmac("sha256", JSON.stringify(served[0])).update(hsData).digest("base64url")}`;
  assert.match((await jwtSignatureError(hs, URL, fakeFetch))!, /^algorithme refusé/);
  assert.equal(calls, 0);
});

test("clé inconnue : la liste est relue une fois (changement de clé du fournisseur), puis refus", async () => {
  assert.equal(await jwtSignatureError(token(good), URL, fakeFetch), null);
  served = [jwk(good, "k1"), jwk(other, "k2")];
  assert.equal(await jwtSignatureError(token(other, "k2"), URL, fakeFetch), null);
  assert.equal(calls, 2);
  assert.equal(await jwtSignatureError(token(other, "k3"), URL, fakeFetch), "clé publique inconnue");
  assert.equal(calls, 3);
});

test("liste des clés injoignable ou illisible : refus, sans exception", async () => {
  const down = async () => new Response("erreur", { status: 503 });
  assert.match((await jwtSignatureError(token(good), URL, down))!, /clés publiques illisibles.*503/);
  const broken = async () => new Response(JSON.stringify({ pas: "de clés" }), { status: 200 });
  assert.match((await jwtSignatureError(token(good), URL, broken))!, /clés publiques illisibles/);
  const offline = async () => {
    throw new TypeError("fetch failed");
  };
  assert.equal(await jwtSignatureError(token(good), URL, offline), "fetch failed");
});
