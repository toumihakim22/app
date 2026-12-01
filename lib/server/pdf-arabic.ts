// Texte arabe dans les PDF (lib/server/pdf.ts), sans dépendance : formes des lettres et ordre d'affichage d'une ligne.
// Les lettres arabes changent de forme selon leurs voisines (isolée, finale, initiale, médiane), et un lam suivi d'un
// alif devient une ligature : les formes de présentation Unicode de la police embarquée (pdf-arabic-font.ts) en tiennent
// lieu. Le PDF dessine de gauche à droite : l'algorithme bidirectionnel d'Unicode (UAX 9) donne l'ordre d'affichage,
// ici en version courte pour une ligne sans plongement explicite (les caractères de contrôle de sens sont ignorés).
// Comme `unicode-bidi: plaintext` dans l'application, le sens d'une ligne vient de sa première lettre : un nom en arabe
// se lit de droite à gauche, « Contact : يوسف » reste une ligne française.
import { ARABIC_FORMS, LAM_ALEF } from "./pdf-arabic-font";

/** Un texte qui contient de l'arabe, de l'hébreu ou un caractère invisible de mise en forme passe par visualLine. */
const COMPLEX = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff\u200b-\u200f\u202a-\u202e\u2066-\u2069]/;
export const needsLayout = (text: string) => COMPLEX.test(text);

type Joining = "D" | "R" | "U" | "C" | "T";
// Signes (voyelles brèves, chadda) et caractères de mise en forme : transparents, ils ne coupent pas la liaison.
const TRANSPARENT = /[\p{Mn}\p{Me}\p{Cf}]/u;

/** Liaison d'un caractère : D des deux côtés, R avec le précédent, C (tatwil, ZWJ) prolonge, T transparent, U aucune. */
function joining(cp: number): Joining {
  if (cp === 0x0640 || cp === 0x200d) return "C";
  const forms = ARABIC_FORMS[cp];
  if (forms) return forms[0];
  return cp !== 0x200c && TRANSPARENT.test(String.fromCodePoint(cp)) ? "T" : "U";
}

/** Lettres arabes remplacées par leur forme de présentation (isolée, finale, initiale, médiane, lam-alif), ordre logique. */
export function shapeArabic(text: string): string {
  const cps = Array.from(text, (c) => c.codePointAt(0)!);
  const types = cps.map(joining);
  // Voisin le plus proche qui n'est pas transparent (-1 : aucun).
  const near = (i: number, step: 1 | -1) => {
    for (let k = i + step; k >= 0 && k < cps.length; k += step) if (types[k] !== "T") return k;
    return -1;
  };
  let out = "";
  for (let i = 0; i < cps.length; i++) {
    const forms = ARABIC_FORMS[cps[i]];
    if (!forms) {
      out += String.fromCodePoint(cps[i]);
      continue;
    }
    const prev = near(i, -1), next = near(i, 1);
    const back = forms[0] !== "U" && prev >= 0 && (types[prev] === "D" || types[prev] === "C");
    // Lam suivi d'un alif : une ligature, isolée ou finale selon la lettre d'avant ; les signes entre eux la suivent.
    const ligature = cps[i] === 0x0644 && next >= 0 ? LAM_ALEF[cps[next]]?.[back ? 1 : 0] : 0;
    if (ligature) {
      out += String.fromCodePoint(ligature, ...cps.slice(i + 1, next));
      i = next;
      continue;
    }
    const forward = forms[0] === "D" && next >= 0 && ["D", "R", "C"].includes(types[next]);
    const form = back && forward ? forms[4] : back ? forms[2] : forward ? forms[3] : forms[1];
    out += String.fromCodePoint(form || forms[1] || cps[i]);
  }
  return out;
}

type Bidi = "L" | "R" | "AL" | "EN" | "ES" | "ET" | "AN" | "CS" | "NSM" | "BN" | "B" | "S" | "WS" | "ON";

const MARK = /[\p{Mn}\p{Me}]/u;
const STRONG_L = /[\p{L}\p{Nd}\p{Nl}\p{Mc}\p{Co}]/u;
const EN = /[0-9\u00b2\u00b3\u00b9\u2070\u2074-\u2079\u2080-\u2089\u2488-\u249b\uff10-\uff19]/;
const ES = /[+\-\u207a\u207b\u208a\u208b\u2212\ufe62\ufe63\uff0b\uff0d]/;
const ET = /[#$%\u00a2-\u00a5\u00b0\u00b1\u2030-\u2034\u20a0-\u20cf\u212e\u2213\ufe5f\ufe69\ufe6a\uff03-\uff05\uffe0\uffe1\uffe5\uffe6]/;
const CS = /[,./:\u00a0\u202f\u2044\ufe50\ufe52\ufe55\uff0c\uff0e\uff0f\uff1a]/;
const WS = /[ \f\u1680\u2000-\u200a\u2028\u205f\u3000]/;
// Contrôles et caractères invisibles retirés avant le calcul (règle X9), dont les plongements et isolats de sens.
const BN = /[\u0000-\u0008\u000e-\u001b\u007f-\u0084\u0086-\u009f\u00ad\u180e\u200b-\u200d\u202a-\u202e\u2060-\u206f\ufeff]/;

/** Classe bidirectionnelle d'un caractère (UAX 9, table abrégée : les écritures courantes des documents). */
function bidiClass(ch: string): Bidi {
  const cp = ch.codePointAt(0)!;
  if (cp === 0x200e) return "L";
  if (cp === 0x200f) return "R";
  if (cp === 0x061c) return "AL";
  if (BN.test(ch)) return "BN";
  if ((cp >= 0x0590 && cp <= 0x08ff) || (cp >= 0xfb1d && cp <= 0xfdff) || (cp >= 0xfe70 && cp <= 0xfefe)) {
    if (MARK.test(ch)) return "NSM";
    if ((cp >= 0x0600 && cp <= 0x0605) || (cp >= 0x0660 && cp <= 0x0669) || cp === 0x066b || cp === 0x066c || cp === 0x06dd || cp === 0x08e2) return "AN";
    if (cp >= 0x06f0 && cp <= 0x06f9) return "EN";
    if (cp === 0x060c) return "CS";
    if (cp === 0x0609 || cp === 0x060a || cp === 0x066a) return "ET";
    if ([0x0606, 0x0607, 0x060e, 0x060f, 0x06de, 0x06e9, 0xfd3e, 0xfd3f].includes(cp)) return "ON";
    // Hébreu (et écritures voisines) : R ; arabe, syriaque, thaana : AL.
    return cp <= 0x05ff || (cp >= 0x07c0 && cp <= 0x085f) || (cp >= 0xfb1d && cp <= 0xfb4f) ? "R" : "AL";
  }
  if (EN.test(ch)) return "EN";
  if (ES.test(ch)) return "ES";
  if (ET.test(ch)) return "ET";
  if (CS.test(ch)) return "CS";
  if (WS.test(ch)) return "WS";
  if (ch === "\t" || ch === "\u000b" || ch === "\u001f") return "S";
  if (/[\n\r\u001c-\u001e\u0085\u2029]/.test(ch)) return "B";
  if (MARK.test(ch)) return "NSM";
  return STRONG_L.test(ch) ? "L" : "ON";
}

/** Niveaux d'une ligne de niveau de base `base` (0 : de gauche à droite, 1 : de droite à gauche), règles W1 à I2 et L1. */
function bidiLevels(types: Bidi[], base: 0 | 1): number[] {
  const n = types.length, e: Bidi = base ? "R" : "L", t = types.slice();
  // W1 : un signe prend le type du caractère qui le porte.
  for (let i = 0; i < n; i++) if (t[i] === "NSM") t[i] = i ? t[i - 1] : e;
  // W2 : chiffres européens après une lettre arabe → chiffres arabes ; W3 : lettre arabe → R.
  let strong: Bidi = e;
  for (let i = 0; i < n; i++) {
    if (t[i] === "L" || t[i] === "R" || t[i] === "AL") strong = t[i];
    else if (t[i] === "EN" && strong === "AL") t[i] = "AN";
  }
  for (let i = 0; i < n; i++) if (t[i] === "AL") t[i] = "R";
  // W4 : un séparateur seul entre deux nombres du même type en fait partie (« 1,5 », « 2/3 »).
  for (let i = 1; i < n - 1; i++) {
    if (t[i] === "ES" && t[i - 1] === "EN" && t[i + 1] === "EN") t[i] = "EN";
    else if (t[i] === "CS" && (t[i - 1] === "EN" || t[i - 1] === "AN") && t[i + 1] === t[i - 1]) t[i] = t[i - 1];
  }
  // W5 : symboles monétaires et « % » collés à un nombre européen ; W6 : les autres séparateurs sont neutres.
  for (let i = 0; i < n; i++) {
    if (t[i] !== "ET") continue;
    let j = i;
    while (j < n && t[j] === "ET") j++;
    if ((i > 0 && t[i - 1] === "EN") || (j < n && t[j] === "EN")) t.fill("EN", i, j);
    i = j - 1;
  }
  for (let i = 0; i < n; i++) if (t[i] === "ES" || t[i] === "ET" || t[i] === "CS") t[i] = "ON";
  // W7 : nombres européens dans un texte de gauche à droite → L.
  strong = e;
  for (let i = 0; i < n; i++) {
    if (t[i] === "L" || t[i] === "R") strong = t[i];
    else if (t[i] === "EN" && strong === "L") t[i] = "L";
  }
  // N1, N2 : une suite de neutres prend le sens de ses deux voisins s'ils l'ont en commun (les nombres comptent comme R),
  // sinon celui de la ligne.
  const dir = (x: Bidi) => (x === "L" ? "L" : x === "R" || x === "EN" || x === "AN" ? "R" : null);
  for (let i = 0; i < n; i++) {
    if (dir(t[i])) continue;
    let j = i;
    while (j < n && !dir(t[j])) j++;
    const before = i > 0 ? dir(t[i - 1])! : e, after = j < n ? dir(t[j])! : e;
    t.fill(before === after ? before : e, i, j);
    i = j - 1;
  }
  // I1, I2 : niveaux.
  const levels = t.map((x) => (base === 0 ? (x === "R" ? 1 : x === "AN" || x === "EN" ? 2 : 0) : x === "R" ? 1 : 2));
  // L1 : tabulations et espaces de fin de ligne au niveau de la ligne.
  for (let i = n - 1; i >= 0 && (types[i] === "WS" || types[i] === "S" || types[i] === "B"); i--) levels[i] = base;
  return levels;
}

// Caractères dessinés en miroir dans un passage de droite à gauche (règle L4).
const MIRROR: Record<string, string> = { "(": ")", ")": "(", "<": ">", ">": "<", "[": "]", "]": "[", "{": "}", "}": "{", "«": "»", "»": "«", "‹": "›", "›": "‹" };
// Marques de sens : elles comptent pour le calcul, mais ne se dessinent pas.
const INVISIBLE = new Set(["\u200e", "\u200f", "\u061c"]);

/**
 * Ligne prête à dessiner de gauche à droite : lettres arabes mises en forme, passages de droite à gauche retournés
 * (les nombres gardent leur ordre), parenthèses et guillemets en miroir dans ces passages, contrôles invisibles retirés.
 */
export function visualLine(text: string): string {
  const chars = Array.from(shapeArabic(text.normalize("NFC")))
    .map((ch) => ({ ch, type: bidiClass(ch) }))
    .filter((c) => c.type !== "BN");
  const types = chars.map((c) => c.type);
  const first = types.find((x) => x === "L" || x === "R" || x === "AL");
  const levels = bidiLevels(types, first === "R" || first === "AL" ? 1 : 0);
  // L2 : du niveau le plus haut au plus bas niveau impair, chaque suite de caractères de ce niveau ou plus est retournée.
  const items = chars.map((c, i) => ({ ch: c.ch, level: levels[i] }));
  const max = Math.max(0, ...levels), minOdd = Math.min(...levels.map((l) => (l % 2 ? l : Infinity)));
  for (let level = max; level >= minOdd; level--) {
    for (let i = 0; i < items.length; i++) {
      if (items[i].level < level) continue;
      let j = i;
      while (j < items.length && items[j].level >= level) j++;
      items.splice(i, j - i, ...items.slice(i, j).reverse());
      i = j;
    }
  }
  return items
    .filter((c) => !INVISIBLE.has(c.ch))
    .map((c) => (c.level % 2 && MIRROR[c.ch]) || c.ch)
    .join("");
}
