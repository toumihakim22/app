import { randomBytes } from "node:crypto";

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

/** Identifiant aléatoire court (16 caractères, ~82 bits). */
export function newId(size = 16) {
  const bytes = randomBytes(size);
  let out = "";
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out;
}

/**
 * Référence lisible d'une transaction, par exemple T-7K3F9Q2M : 8 caractères, environ 2 800 milliards de valeurs.
 * Deux transactions de même référence feraient échouer la seconde (index unique transactions_ref_idx) : avec 6
 * caractères, une telle collision était attendue vers 65 000 transactions, avec 8 vers 2,4 millions (audit final, M3).
 * Les références déjà attribuées (6 caractères, T-7K3F9Q) restent valables.
 */
export const newRef = () => `T-${newId(8).toUpperCase()}`;
