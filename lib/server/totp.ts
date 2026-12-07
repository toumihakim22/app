// Codes de la double authentification de l'équipe (TOTP, RFC 6238) : 6 chiffres renouvelés toutes les 30 secondes,
// calculés par HMAC-SHA1 à partir d'une clé secrète partagée avec l'application d'authentification de l'administrateur
// (Google Authenticator, Microsoft Authenticator, 2FAS, Aegis…), les réglages que toutes ces applications comprennent.
// La clé est créée par le serveur et montrée une seule fois, à l'activation (services/two-factor.ts).
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** Durée de validité d'un code, en secondes. */
export const TOTP_PERIOD = 30;
const DIGITS = 6;

/** Base32 (RFC 4648) sans « = » final : la forme de la clé saisie dans l'application ou lue dans le lien otpauth://. */
export function base32(bytes: Uint8Array): string {
  let out = "", bits = 0, value = 0;
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(value >>> bits) & 31];
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** Octets d'une clé base32 (majuscules ou minuscules, espaces, tirets et « = » ignorés). */
export function fromBase32(text: string): Buffer {
  const out: number[] = [];
  let bits = 0, value = 0;
  for (const ch of text.toUpperCase().replace(/[\s=-]/g, "")) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error("Clé base32 invalide");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 255);
    }
    value &= (1 << bits) - 1;
  }
  return Buffer.from(out);
}

/** Nouvelle clé : 20 octets aléatoires (160 bits, la taille conseillée pour HMAC-SHA1), en base32. */
export const newTotpSecret = () => base32(randomBytes(20));

/** Pas de temps d'un instant : nombre de périodes de 30 secondes écoulées depuis le 1er janvier 1970. */
export const totpStep = (ms: number) => Math.floor(ms / 1000 / TOTP_PERIOD);

/** Code à 6 chiffres du pas `step` pour la clé `secret` (base32). */
export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", fromBase32(secret)).update(counter).digest();
  const offset = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** DIGITS).padStart(DIGITS, "0");
}

/**
 * Pas du code saisi s'il est juste : celui de l'instant, ou celui d'avant ou d'après (horloge du téléphone décalée de
 * 30 secondes au plus). Un pas déjà accepté (inférieur ou égal à `lastStep`) est refusé : un code ne sert qu'une fois.
 * null si le code est faux, déjà utilisé ou mal formé.
 */
export function matchTotp(secret: string, code: string, lastStep: number, ms = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const now = totpStep(ms), given = Buffer.from(code);
  for (const step of [now, now - 1, now + 1]) {
    if (step > lastStep && timingSafeEqual(Buffer.from(totpCode(secret, step)), given)) return step;
  }
  return null;
}

/** Lien otpauth:// d'activation (ouvre l'application d'authentification sur un téléphone, ou se lit en QR code). */
export function otpauthUri(secret: string, account: string, issuer: string) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${TOTP_PERIOD}`;
}
