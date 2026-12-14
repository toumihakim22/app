// Accueil public en trois langues (data/landing.ts, app/[lang]) : mêmes contenus partout, aucune mention de pays,
// montants en « DA » dans chaque langue, adresses de chaque langue.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { LANDING, LANG_META, LANGS, PRICING, formatDA, isLang, type LandingText } from "../data/landing";
import { DEFAULT_SETTINGS } from "../lib/server/settings";

const ROOT = join(import.meta.dirname, "..");

// Forme d'un objet de textes : chemins de ses chaînes et longueurs de ses listes, sans les textes eux-mêmes.
function shape(value: unknown, path = ""): string[] {
  if (typeof value === "string") return [path];
  if (Array.isArray(value)) return [`${path}[${value.length}]`, ...value.flatMap((v, i) => shape(v, `${path}[${i}]`))];
  if (value && typeof value === "object") return Object.entries(value).flatMap(([k, v]) => shape(v, `${path}.${k}`));
  return [`${path}:${typeof value}`];
}
// Toutes les chaînes d'un objet de textes, dans l'ordre (même ordre d'une langue à l'autre, voir shape).
const leaves = (v: unknown): string[] =>
  typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(leaves) : v && typeof v === "object" ? Object.values(v).flatMap(leaves) : [];

test("trois langues, mêmes rubriques, mêmes listes et mêmes liens", () => {
  assert.deepEqual([...LANGS], ["fr", "en", "ar"]);
  const ref = shape(LANDING.fr);
  for (const lang of LANGS) assert.deepEqual(shape(LANDING[lang]), ref, lang);
  // Liens du pied de page et ancres des textes légaux : identiques dans les trois langues (/en#conditions…).
  const links = (t: LandingText) => [t.footer.cols.flatMap((c) => c.links.map((l) => l.href)), t.footer.legal.map((l) => l.id)];
  for (const lang of LANGS) assert.deepEqual(links(LANDING[lang]), links(LANDING.fr), lang);
  assert.deepEqual(LANDING.fr.footer.legal.map((l) => l.id), ["conditions", "confidentialite", "mentions-legales"]);
});

test("chaque langue a son adresse, son sens d'écriture et des textes traduits", () => {
  assert.deepEqual(LANGS.map((l) => LANG_META[l].home), ["/", "/en", "/ar"]);
  assert.deepEqual(LANGS.map((l) => LANG_META[l].dir), ["ltr", "ltr", "rtl"]);
  assert.ok(isLang("ar") && !isLang("espace") && !isLang(undefined));
  // Aucun texte vide, ni texte français resté tel quel dans une autre langue (hors noms propres, sigles et nombres).
  const same = new Set([".", "FAQ", "Yacine B.", "Amira K.", "Studio Nova", "YB", "AK", "SN", "3", "4", "0 DA", "15 %", "+248 300", "+12,4 %", "TikTok", "Instagram", "YouTube Shorts", "Facebook"]);
  const fr = leaves(LANDING.fr);
  for (const lang of ["en", "ar"] as const) {
    leaves(LANDING[lang]).forEach((s, i) => {
      assert.ok(s.trim(), `${lang} : texte vide`);
      const technical = /^[/#©]/.test(s) || /^(conditions|confidentialite|mentions-legales)$/.test(s);
      if (!same.has(s) && !technical) assert.notEqual(s, fr[i], `${lang} : « ${s} » non traduit`);
    });
  }
});

test("accueil neutre : aucun pays, aucune ville, aucun moyen de paiement local, montants en DA", () => {
  const dir = join("components", "landing");
  const files = [...readdirSync(join(ROOT, dir)).map((f) => join(dir, f)), join("data", "landing.ts"), join("app", "[lang]", "layout.tsx"), join("app", "[lang]", "page.tsx")];
  const text = [...files.map((f) => readFileSync(join(ROOT, f), "utf8")), ...LANGS.flatMap((l) => leaves(LANDING[l]))].join("\n");
  const banned = [/alg[ée]ri/i, /\bdinars?\b/i, /دينار/, /دج/, /الجزائر/, /جزائر/, /wilaya/i, /ولاية/, /baridi ?mob/i, /\bCCP\b/, /\.dz\b/, /\u{1F1E9}\u{1F1FF}/u, /\boran\b/i, /constantine/i, /\balger\b/i];
  for (const rx of banned) assert.ok(!rx.test(text), `mention interdite sur l'accueil : ${rx}`);
  assert.equal(formatDA(2000), "2 000 DA");
  assert.equal(formatDA(2850, { signed: true }), "+2 850 DA");
  assert.equal(formatDA(-1500), "−1 500 DA");
  // Le montant minimum de retrait est inséré par la page dans chaque langue (« {amount} »).
  for (const lang of LANGS) assert.match(LANDING[lang].hero.withdraw, /\{amount\}/, lang);
});

test("tarifs de l'accueil : ceux de la plateforme (DEFAULT_SETTINGS), dans chaque langue", () => {
  for (const [key, value] of Object.entries(PRICING)) assert.equal(value, DEFAULT_SETTINGS[key as keyof typeof DEFAULT_SETTINGS], key);
  for (const lang of LANGS) {
    const text = leaves(LANDING[lang].pricing).join("\n");
    for (const amount of [PRICING.minWithdraw, PRICING.instantMinFee, PRICING.minBudget]) assert.ok(text.includes(formatDA(amount)), `${lang} : ${formatDA(amount)}`);
    assert.match(text, new RegExp(`${PRICING.commissionRate}\\s?%`), lang);
    assert.match(text, new RegExp(`${PRICING.instantFeePercent}\\s?%`), lang);
  }
});

test("accueil honnête : plateformes relevées à la main signalées, aucun chiffre d'audience inventé", () => {
  for (const lang of LANGS) {
    const t = LANDING[lang];
    assert.deepEqual(t.platforms.items.map((p) => [p.name, p.auto]), [["TikTok", false], ["Instagram", true], ["YouTube Shorts", true], ["Facebook", false]], lang);
    assert.ok(!t.stats.items.some((s) => /\+$|M$|مليون/.test(s.value.trim())), `${lang} : chiffre d'audience dans la bande`);
  }
  // Menu : Produit, Créateurs, Annonceurs, Tarifs, Ressources (et les sections portent ces ancres).
  const page = ["Header.tsx", "HowItWorks.tsx", "Audiences.tsx", "Platforms.tsx", "Pricing.tsx", "Faq.tsx"].map((f) => readFileSync(join(ROOT, "components", "landing", f), "utf8")).join("\n");
  for (const id of ["produit", "createurs", "annonceurs", "plateformes", "tarifs", "ressources"]) assert.match(page, new RegExp(`id="${id}"`), id);
});
