// Texte arabe des PDF (lib/server/pdf-arabic.ts) : formes des lettres, ligature lam-alif, ordre d'affichage d'une ligne.
import assert from "node:assert/strict";
import { test } from "node:test";
import { needsLayout, shapeArabic, visualLine } from "../lib/server/pdf-arabic";
import { ARABIC_FONT, ARABIC_FORMS, ARABIC_GLYPHS, ARABIC_WIDTHS, LAM_ALEF } from "../lib/server/pdf-arabic-font";

const codes = (s: string) => Array.from(s, (c) => c.codePointAt(0)!);
const chars = (...cps: number[]) => String.fromCodePoint(...cps);

test("police arabe générée : lettres, formes et ligatures présentes, avances en millièmes", () => {
  assert.equal(ARABIC_FONT.name, "DejaVuSans");
  // Toutes les lettres de l'alphabet arabe (hamza à ya) ont un glyphe et leurs formes de présentation.
  for (let cp = 0x0621; cp <= 0x064a; cp++) {
    if (cp >= 0x063b && cp <= 0x0640) continue; // lettres rares et tatwil, hors formes de présentation
    assert.ok(ARABIC_GLYPHS[cp] !== undefined, cp.toString(16));
    assert.ok(ARABIC_FORMS[cp], `formes de ${cp.toString(16)}`);
    for (const form of ARABIC_FORMS[cp].slice(1)) if (form) assert.ok(ARABIC_GLYPHS[form as number] !== undefined, (form as number).toString(16));
  }
  assert.deepEqual(ARABIC_FORMS[0x0628], ["D", 0xfe8f, 0xfe90, 0xfe91, 0xfe92]); // ba
  assert.deepEqual(ARABIC_FORMS[0x062f], ["R", 0xfea9, 0xfeaa, 0, 0]); // dal
  assert.deepEqual(ARABIC_FORMS[0x0621], ["U", 0xfe80, 0, 0, 0]); // hamza
  assert.deepEqual(LAM_ALEF[0x0627], [0xfefb, 0xfefc]);
  // Signes (fatha, chadda) : avance nulle ; lettres : avance positive.
  assert.equal(ARABIC_WIDTHS[ARABIC_GLYPHS[0x064e]], 0);
  assert.ok(ARABIC_WIDTHS[ARABIC_GLYPHS[0xfe8f]] > 0);
});

test("formes des lettres : isolée, initiale, médiane, finale, lettres qui ne se lient pas à la suivante", () => {
  // محمد : mim initial, ha médian, mim médian, dal final.
  assert.deepEqual(codes(shapeArabic("محمد")), [0xfee3, 0xfea4, 0xfee4, 0xfeaa]);
  // دار : dal isolé (ne se lie pas à la suivante), alif isolé, ra isolé.
  assert.deepEqual(codes(shapeArabic("دار")), [0xfea9, 0xfe8d, 0xfead]);
  // Deux mots : l'espace coupe la liaison ; une lettre seule est isolée.
  assert.deepEqual(codes(shapeArabic("بب ب")), [0xfe91, 0xfe90, 0x20, 0xfe8f]);
  // Voyelles brèves transparentes : بَيْت reste lié (ba initial, ya médian, ta final), les signes restent à leur place.
  assert.deepEqual(codes(shapeArabic("بَيْت")), [0xfe91, 0x064e, 0xfef4, 0x0652, 0xfe96]);
  // Tatwil : prolonge la liaison des deux côtés.
  assert.deepEqual(codes(shapeArabic("بـب")), [0xfe91, 0x0640, 0xfe90]);
  // ZWNJ : coupe la liaison, puis disparaît à l'affichage.
  assert.deepEqual(codes(shapeArabic("ب\u200cب")), [0xfe8f, 0x200c, 0xfe8f]);
  // Texte sans arabe : inchangé.
  assert.equal(shapeArabic("Facture n° 12"), "Facture n° 12");
});

test("ligature lam-alif : isolée après une lettre qui ne se lie pas, finale sinon ; alif avec hamza ou madda", () => {
  assert.deepEqual(codes(shapeArabic("لا")), [0xfefb]);
  // سلام : sin initial, lam-alif final, mim isolé (l'alif ne se lie pas à la suivante).
  assert.deepEqual(codes(shapeArabic("سلام")), [0xfeb3, 0xfefc, 0xfee1]);
  // للإنتاج : lam initial, lam-alif avec hamza en dessous (final), puis نتاج.
  assert.deepEqual(codes(shapeArabic("للإنتاج")), [0xfedf, 0xfefa, 0xfee7, 0xfe98, 0xfe8e, 0xfe9d]);
  assert.deepEqual(codes(shapeArabic("آلآ")), [0xfe81, 0xfef5]);
  // Signe entre le lam et l'alif : il suit la ligature.
  assert.deepEqual(codes(shapeArabic("لَا")), [0xfefb, 0x064e]);
});

test("ordre d'affichage : arabe de droite à gauche, nombres de gauche à droite, sens de la ligne pris de sa première lettre", () => {
  // Les lettres sont retournées : la première lue (à droite) est dessinée en dernier.
  assert.deepEqual(codes(visualLine("سلام")), [0xfee1, 0xfefc, 0xfeb3]);
  assert.equal(visualLine("سلام عليكم"), chars(0xfee2, 0xfedc, 0xfef4, 0xfee0, 0xfecb, 0x20, 0xfee1, 0xfefc, 0xfeb3));
  // Nombre dans une ligne arabe : ses chiffres gardent leur ordre, il se place à gauche du mot qui le précède.
  assert.equal(visualLine("رقم 2026"), `2026 ${chars(0xfee2, 0xfed7, 0xfead)}`);
  assert.equal(visualLine("الطابق 12، رقم 3")[0], "3");
  // Ligne française qui contient un nom arabe : le français reste en tête, à gauche.
  assert.equal(visualLine("Contact : يوسف"), `Contact : ${chars(0xfed2, 0xfeb3, 0xfeee, 0xfef3)}`);
  // Ligne arabe qui contient un mot latin : le mot garde son sens, au milieu, les mots arabes autour en ordre inverse.
  const mixed = visualLine("شركة Nova للإنتاج");
  assert.ok(mixed.includes(" Nova "));
  assert.equal(mixed.indexOf(chars(0xfe9d)), 0, "dernier mot arabe lu, dessiné à gauche");
  assert.ok(mixed.endsWith(chars(0xfeb7)), "premier mot arabe lu, dessiné à droite");
  // Parenthèses et guillemets dans un passage de droite à gauche : en miroir (la parenthèse ouvrante est à droite).
  assert.equal(visualLine("(محمد)"), `(${chars(0xfeaa, 0xfee4, 0xfea4, 0xfee3)})`);
  assert.match(visualLine("« محمد »"), /^« .+ »$/u);
  // Marques de sens et caractères invisibles : retirés, sans « ? ».
  assert.equal(visualLine("\u200fمحمد\u200e"), chars(0xfeaa, 0xfee4, 0xfea4, 0xfee3));
  // Texte latin : inchangé, et n'emprunte pas ce chemin.
  assert.ok(!needsLayout("Recharge de 2 000 DA (Visa •••• 4242)"));
  assert.equal(visualLine("Recharge de 2 000 DA (Visa)"), "Recharge de 2 000 DA (Visa)");
  assert.ok(needsLayout("Nassim محمد") && needsLayout("a\u200bb"));
});
