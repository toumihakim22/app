// Codes de la double authentification (lib/server/totp.ts) : base32 (RFC 4648), codes TOTP de référence (RFC 6238,
// annexe B, HMAC-SHA1, 6 derniers chiffres), fenêtre de 30 secondes de part et d'autre, code utilisable une seule fois.
import assert from "node:assert/strict";
import { test } from "node:test";
import { base32, fromBase32, matchTotp, newTotpSecret, otpauthUri, TOTP_PERIOD, totpCode, totpStep } from "../lib/server/totp";

test("base32 : vecteurs de la RFC 4648 (sans « = »), aller-retour, clé saisie avec espaces et minuscules", () => {
  const vectors: [string, string][] = [["", ""], ["f", "MY"], ["fo", "MZXQ"], ["foo", "MZXW6"], ["foob", "MZXW6YQ"], ["fooba", "MZXW6YTB"], ["foobar", "MZXW6YTBOI"]];
  for (const [plain, encoded] of vectors) {
    assert.equal(base32(Buffer.from(plain)), encoded, plain);
    assert.equal(fromBase32(encoded).toString(), plain, encoded);
  }
  const secret = newTotpSecret();
  assert.match(secret, /^[A-Z2-7]{32}$/);
  assert.equal(fromBase32(secret).length, 20);
  assert.equal(base32(fromBase32(secret.toLowerCase().replace(/(.{4})/g, "$1 "))), secret);
  assert.throws(() => fromBase32("ABC1"), /base32/);
});

test("codes TOTP de référence de la RFC 6238 (SHA-1) : 6 derniers chiffres", () => {
  const secret = base32(Buffer.from("12345678901234567890"));
  const vectors: [number, string][] = [[59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"], [1234567890, "89005924"], [2000000000, "69279037"], [20000000000, "65353130"]];
  for (const [seconds, code] of vectors) assert.equal(totpCode(secret, totpStep(seconds * 1000)), code.slice(-6), `T = ${seconds}`);
});

test("code saisi : pas de l'instant, d'avant ou d'après ; plus vieux, faux ou déjà utilisé : refusé", () => {
  const secret = newTotpSecret(), now = Date.UTC(2026, 11, 2, 10, 0, 15), step = totpStep(now);
  const at = (s: number) => totpCode(secret, s);
  assert.equal(matchTotp(secret, at(step), 0, now), step);
  assert.equal(matchTotp(secret, at(step - 1), 0, now), step - 1);
  assert.equal(matchTotp(secret, at(step + 1), 0, now), step + 1);
  // Deux périodes d'écart : refusé (sauf si, par hasard, le code est aussi celui d'un pas accepté).
  const old = at(step - 2);
  if (![at(step - 1), at(step), at(step + 1)].includes(old)) assert.equal(matchTotp(secret, old, 0, now), null);
  // Un code ne sert qu'une fois : le pas accepté est gardé (lastStep), ce pas et les précédents sont refusés.
  assert.equal(matchTotp(secret, at(step), step, now), null);
  assert.equal(matchTotp(secret, at(step - 1), step, now), null);
  assert.equal(matchTotp(secret, at(step + 1), step, now), step + 1);
  // Mal formé : refusé sans calcul.
  for (const bad of ["", "12345", "1234567", "12 345", "abcdef"]) assert.equal(matchTotp(secret, bad, 0, now), null, bad);
  assert.equal(TOTP_PERIOD, 30);
});

test("lien otpauth:// : émetteur, compte, clé, réglages standard", () => {
  const uri = otpauthUri("JBSWY3DPEHPK3PXP", "equipe@exemple.dz", "ClipBoost");
  assert.equal(uri, "otpauth://totp/ClipBoost%3Aequipe%40exemple.dz?secret=JBSWY3DPEHPK3PXP&issuer=ClipBoost&algorithm=SHA1&digits=6&period=30");
});
