import assert from "node:assert/strict";
import { test } from "node:test";
import { inflateSync } from "node:zlib";
import { PdfPage, pdfDocument, textWidth, winAnsi } from "../lib/server/pdf";
import { visualLine } from "../lib/server/pdf-arabic";
import { ARABIC_FONT, ARABIC_GLYPHS, ARABIC_WIDTHS } from "../lib/server/pdf-arabic-font";
import { companyFrom, csvCategory, csvFilename, documentLocale, documentNumber, documentSeq, gainSource, invoicePdf, numberDocuments, receiptPdf, transactionsCsv } from "../lib/server/documents";
import { BRAND_NAME, BRAND_SLUG } from "../lib/brand";

const latin1 = (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join("");

/** Structure d'un PDF : en-tête, fin, table des renvois dont chaque position désigne bien le début de son objet. */
function assertValidPdf(bytes: Uint8Array) {
  const s = latin1(bytes);
  assert.ok(s.startsWith("%PDF-1.4\n"), "en-tête %PDF-");
  assert.ok(s.endsWith("%%EOF\n"), "fin %%EOF");
  const startxref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(s)?.[1]);
  assert.ok(s.startsWith("xref\n", startxref), "startxref désigne la table des renvois");
  const [, first, count] = /^xref\n(\d+) (\d+)\n/.exec(s.slice(startxref))!;
  assert.equal(first, "0");
  const table = s.slice(startxref).split("\n").slice(2, 2 + Number(count));
  assert.equal(table[0], "0000000000 65535 f ");
  for (const [i, entry] of table.entries()) {
    assert.equal(entry.length + 1, 20, "entrée de 20 octets");
    if (i === 0) continue;
    assert.ok(s.startsWith(`${i} 0 obj\n`, Number(entry.slice(0, 10))), `position de l'objet ${i}`);
  }
  assert.match(s, new RegExp(`trailer\\n<< /Size ${count} /Root 1 0 R`));
  // Longueur déclarée de chaque flux (contenu des pages, police arabe et sa table ToUnicode).
  for (const m of s.matchAll(/<< \/Length (\d+)(?: \/[^\n]*)? >>\nstream\n/g)) {
    const start = m.index! + m[0].length;
    assert.ok(s.startsWith("\nendstream", start + Number(m[1])), "longueur du flux");
  }
}

const company = companyFrom({ COMPANY_NAME: "LOOP SARL", COMPANY_ADDRESS: "12 rue des Oliviers\\n16000 Alger", COMPANY_TAX_ID: "000216001234567" });
const data = {
  number: "FAC-2026-00001", locale: "fr", issuedAt: new Date("2026-10-08T10:12:00Z"), company,
  customer: { name: "Tassili Sport", email: "agence@loop.demo", contact: "Nassim Ait Ali" },
  transaction: { ref: "T-7K3F9Q", label: "Recharge par carte Visa / Mastercard · Visa •••• 4242", amount: 300000, fee: 0, method: "carte Visa / Mastercard", provider: null, createdAt: new Date("2026-10-08T09:40:00Z") },
};

test("PDF : structure valide (en-tête, %%EOF, positions de la table des renvois)", () => {
  const page = new PdfPage().text(40, 800, "Reçu n° 1 — 2 000 DA", { size: 12, font: "bold" }).line(40, 790, 300, 790).rect(40, 700, 100, 50, { fill: [0.5, 0.2, 0.9] });
  assertValidPdf(pdfDocument([page, new PdfPage().text(40, 800, "Page 2")], { title: "Essai « é »" }));
  assertValidPdf(invoicePdf(data));
  assertValidPdf(receiptPdf({ ...data, number: "REC-2026-00001", locale: "en", customer: { name: "Yacine Benali", email: "yacine@loop.demo" },
    transaction: { ...data.transaction, label: "Retrait instantané vers CCP", amount: -4000, fee: 100, method: "CCP" } }));
});

test("PDF : texte en WinAnsi (accents, euro, espaces fines), largeurs Helvetica", () => {
  assert.deepEqual(winAnsi("Été"), [0xc9, 0x74, 0xe9]);
  assert.deepEqual(winAnsi("2 000 € — ok"), [0x32, 0x20, 0x30, 0x30, 0x30, 0x20, 0x80, 0x20, 0x97, 0x20, 0x6f, 0x6b]);
  // Sans équivalent : l'accent disparaît (ő → o), sinon « ? » (l'arabe est dessiné par la police embarquée, plus bas).
  assert.deepEqual(winAnsi("ő"), [0x6f]);
  assert.deepEqual(winAnsi("سلام"), [0x3f, 0x3f, 0x3f, 0x3f]);
  assert.equal(textWidth("LOOP", 10), 27.79);
  assert.ok(textWidth("LOOP", 10, "bold") > textWidth("LOOP", 10));
});

test("factures et reçus : contenu, langue du compte (l'arabe en français), mentions facultatives", () => {
  const text = (bytes: Uint8Array) => {
    // Les textes sont écrits en hexadécimal (<…> Tj) : on les relit en cp1252 (Latin-1 suffit ici).
    let out = "";
    for (const m of latin1(bytes).matchAll(/<([0-9a-f]+)> Tj/g)) out += `${m[1].match(/../g)!.map((h) => String.fromCharCode(parseInt(h, 16))).join("")}\n`;
    return out;
  };
  const fr = text(invoicePdf(data));
  for (const s of [BRAND_NAME, "FACTURE", "N° FAC-2026-00001", "Tassili Sport", "Contact : Nassim Ait Ali", "agence@loop.demo", "T-7K3F9Q", "300 000 DA", "PAYÉE", "NIF : 000216001234567", "16000 Alger", "8 octobre 2026"]) {
    assert.ok(fr.includes(s), s);
  }
  assert.ok(text(invoicePdf({ ...data, locale: "ar" })).includes("FACTURE"));
  const en = text(receiptPdf({ ...data, number: "REC-2026-00007", locale: "en", company: companyFrom({}), transaction: { ...data.transaction, amount: -4000, fee: 100, method: "CCP", label: "Retrait instantané vers CCP" } }));
  for (const s of ["WITHDRAWAL RECEIPT", "No. REC-2026-00007", "4,000 DA", "-100 DA", "3,900 DA", "Instant withdrawal fee", "PAID OUT"]) assert.ok(en.includes(s), s);
  assert.ok(!en.includes("Tax ID"), "mentions vides omises");
  assert.equal(documentLocale("ar"), "fr");
});

test("PDF : texte arabe dessiné par la police embarquée, ajoutée seulement quand une page en contient", () => {
  // Sans arabe : les deux polices standard, rien d'autre (fichiers inchangés).
  const plain = latin1(pdfDocument([new PdfPage().text(40, 800, "Facture n° 12")]));
  assert.ok(!plain.includes("/F3") && !plain.includes("/Type0"));

  const page = new PdfPage().text(40, 800, "Client : سلام", { size: 12 }).text(40, 780, "محمد", { size: 12, font: "bold" });
  const bytes = pdfDocument([page, new PdfPage().text(40, 800, "Page 2")]);
  assertValidPdf(bytes);
  const s = latin1(bytes);
  // Police composite (codes de 2 octets = numéros de glyphes) sur la seule page qui s'en sert.
  assert.equal([...s.matchAll(/\/F3 \d+ 0 R/g)].length, 1);
  for (const part of ["/Subtype /Type0", "/Encoding /Identity-H", "/Subtype /CIDFontType2", "/CIDToGIDMap /Identity", `/FontName /ARABIC+${ARABIC_FONT.name}`, "/FontFile2", "/ToUnicode"]) {
    assert.ok(s.includes(part), part);
  }
  // Ligne mixte : Helvetica pour « Client : », puis les glyphes de سلام dans l'ordre d'affichage.
  const glyphs = (text: string) => Array.from(visualLine(text), (c) => ARABIC_GLYPHS[c.codePointAt(0)!].toString(16).padStart(4, "0")).join("");
  assert.ok(s.includes(`/F1 12 Tf <436c69656e74203a20> Tj /F3 12 Tf <${glyphs("سلام")}> Tj`));
  // Gras : la police arabe n'a qu'une graisse, ses glyphes sont aussi tracés en contour (mode 2), dans un état sauvegardé.
  assert.match(s, new RegExp(`q [\\d. ]+ RG [\\d.]+ w BT .*/F3 12 Tf 2 Tr <${glyphs("محمد")}> Tj 0 Tr ET Q`));
  // Fichier de la police : TrueType compressé (FlateDecode), de la longueur annoncée.
  const font = /<< \/Length (\d+) \/Length1 (\d+) \/Filter \/FlateDecode >>\nstream\n/.exec(s)!;
  const ttf = inflateSync(bytes.subarray(font.index + font[0].length, font.index + font[0].length + Number(font[1])));
  assert.equal(ttf.length, Number(font[2]));
  assert.equal(ttf.length, ARABIC_FONT.length);
  assert.equal(ttf.readUInt32BE(0), 0x00010000);
  // ToUnicode : forme de présentation → lettre ; ligature lam-alif écrite à l'envers (les lecteurs retournent l'arabe).
  const gid = (cp: number) => ARABIC_GLYPHS[cp].toString(16).padStart(4, "0");
  assert.ok(s.includes(`<${gid(0xfeb3)}> <0633>`), "sin initial → س");
  assert.ok(s.includes(`<${gid(0xfefc)}> <06270644>`), "lam-alif → ا ل");
  // Largeur : avances des glyphes de la police arabe.
  const units = Array.from(visualLine("سلام"), (c) => ARABIC_WIDTHS[ARABIC_GLYPHS[c.codePointAt(0)!]]).reduce((a, b) => a + b, 0);
  assert.equal(textWidth("سلام", 10), (units * 10) / 1000);
  assert.ok(textWidth("Client : سلام", 10) > textWidth("Client : ", 10));
});

test("factures et reçus : nom, contact et adresse en arabe dessinés (plus de « ???? »), document en français", () => {
  const arabic = { ...data, locale: "ar", company: companyFrom({ COMPANY_NAME: "شركة كليب", COMPANY_ADDRESS: "12 شارع الحرية\\nحي النصر" }), customer: { name: "وكالة النور (Nova)", email: "nour@example.com", contact: "يوسف بن علي" } };
  const shown = (text: string) => `<${winAnsi(text).map((b) => b.toString(16).padStart(2, "0")).join("")}> Tj`;
  const receipt = receiptPdf({ ...arabic, number: "REC-2026-00002", transaction: { ...data.transaction, amount: -4000, fee: 0, method: "CCP" } });
  for (const [bytes, title] of [[invoicePdf(arabic), "FACTURE"], [receipt, "REÇU DE RETRAIT"]] as const) {
    assertValidPdf(bytes);
    const s = latin1(bytes);
    assert.ok(s.includes("/F3"), "police arabe");
    assert.ok(!s.includes("3f3f3f"), "aucun « ??? »");
    assert.ok(s.includes(shown(title)), `titre en français : ${title}`);
  }
});

test("numéros des documents : une suite par type et par année", () => {
  assert.equal(documentNumber("facture", 2026, 1), "FAC-2026-00001");
  assert.equal(documentNumber("recu", 2027, 123), "REC-2027-00123");
  assert.equal(documentSeq("FAC-2026-00042"), 42);
  assert.equal(documentSeq("x"), 0);
  const at = (s: string) => Date.parse(s);
  assert.deepEqual(numberDocuments([
    { kind: "facture", at: at("2026-03-01") }, { kind: "recu", at: at("2026-02-01") }, { kind: "facture", at: at("2026-01-15") }, { kind: "facture", at: at("2027-01-02") },
  ]), ["FAC-2026-00002", "REC-2026-00001", "FAC-2026-00001", "FAC-2027-00001"]);
});

test("export CSV : BOM, « ; », guillemets, formules neutralisées", () => {
  const csv = transactionsCsv([
    { ref: "T-AAAAAA", createdAt: new Date("2026-10-19T08:05:00Z"), type: "retrait", userName: "Yacine; \"Y\"", email: "y@x.dz", role: "clipper", label: "=HYPERLINK(1)", amount: -2000, fee: 100, status: "Validé", method: "CCP", document: "REC-2026-00001", category: "Retrait" },
    { ref: "T-BBBBBB", createdAt: new Date("2026-10-19T23:59:00Z"), type: "gain", userName: "Lina", email: "l@x.dz", role: "clipper", label: "Derby", amount: 750, fee: 0, status: "Validé", method: null, document: null, category: "Gain de campagne d'agence" },
  ]);
  assert.ok(csv.startsWith("﻿Référence;Date;Heure;Type;Utilisateur;Email;Rôle;Libellé;Montant (DA);Frais (DA);Statut;Moyen;Document;Catégorie\r\n"));
  const lines = csv.slice(1).split("\r\n");
  assert.equal(lines[1], "T-AAAAAA;19/10/2026;08:05;Retrait;\"Yacine; \"\"Y\"\"\";y@x.dz;Clipper;'=HYPERLINK(1);-2000;100;Validé;CCP;REC-2026-00001;Retrait");
  assert.equal(lines[2], "T-BBBBBB;19/10/2026;23:59;Gain;Lina;l@x.dz;Clipper;Derby;750;0;Validé;;;Gain de campagne d'agence");
  assert.equal(lines[3], "");
  assert.equal(csvFilename(new Date("2026-10-19T12:00:00Z")), `${BRAND_SLUG}-transactions-2026-10-19.csv`);
});

test("export CSV : catégorie d'une transaction, et origine d'un gain (prime, parrainage, campagne d'agence ou de l'équipe)", () => {
  assert.equal(gainSource(true, false, false), "classement");
  assert.equal(gainSource(false, true, null), "parrainage");
  assert.equal(gainSource(false, false, false), "agence");
  assert.equal(gainSource(false, false, true), "equipe");
  assert.equal(gainSource(false, false, null), null);
  assert.deepEqual(
    [csvCategory("gain", "agence"), csvCategory("gain", "equipe"), csvCategory("gain", "classement"), csvCategory("gain", "parrainage"), csvCategory("gain", null), csvCategory("recharge", null), csvCategory("retrait", null)],
    ["Gain de campagne d'agence", `Gain de campagne ${BRAND_NAME}`, "Prime du classement", "Prime de parrainage", "Gain", "Recharge", "Retrait"],
  );
});

test("PDF : tracé du symbole du logo (M, L, C, Z), axe des y retourné, mis à l'échelle", () => {
  const ops = new PdfPage().path("M 0 8 L 10 8 C 10 13 5 18 0 18 Z", 100, 200, 2, { fill: [1, 0, 0], box: [0, 8] }).ops;
  assert.equal(ops[0], "1 0 0 rg 100 200 m 120 200 l 120 190 110 180 100 180 c h f");
  assert.throws(() => new PdfPage().path("M 0 0 Q 1 1 2 2", 0, 0, 1, { fill: [0, 0, 0] }), /non prise en charge/);
  assert.throws(() => new PdfPage().path("M 0 0 L 1 1 Z 4 4", 0, 0, 1, { fill: [0, 0, 0] }), /sans commande/);
});
