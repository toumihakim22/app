// Langue de l'interface : français (langue source), anglais ou arabe (lecture de droite à gauche).
// t("Texte français") renvoie sa traduction dans la langue choisie (I18N.en, I18N.ar), sinon le texte tel quel.
// Paramètres : t("Bonjour {name}", { name: esc(u.name) }) ; les valeurs sont insérées telles quelles (HTML déjà échappé).
// Dictionnaires : web/src/i18n/<langue>/<zone>.js, chacun ajoute ses entrées avec Object.assign(I18N.en, { … }). Dans
// /espace, ils sont chargés à la demande (ensureLang) ; la version autonome les contient (I18N_FILES = null).
// Une entrée peut aussi être un pluriel { one, two, few, many, other } (règles CLDR, voir tPlural).
// Les valeurs envoyées au serveur (statuts, catégories, moyens de paiement…) restent en français : on ne traduit que l'affichage.

const LOCALES = {
  fr: { label: "Français", short: "FR", dir: "ltr", intl: "fr-FR" },
  en: { label: "English", short: "EN", dir: "ltr", intl: "en-GB" },
  ar: { label: "العربية", short: "ع", dir: "rtl", intl: "ar-DZ" },
};
const I18N = { en: {}, ar: {} };
// Textes du serveur avec paramètres (erreurs, notifications, journal d'activité) : [motif, traduction avec $1, $2…].
const I18N_RX = { en: [], ar: [] };
const LANG_KEY = "clipboost-lang";
let LANG = (() => { try { const l = localStorage.getItem(LANG_KEY); return LOCALES[l] ? l : "fr"; } catch (e) { return "fr"; } })();

function t(s, params) {
  let out = s;
  if (LANG !== "fr") {
    const entry = I18N[LANG][s];
    if (typeof entry === "string") out = entry;
    else if (entry && typeof entry === "object") out = entry.other || s;
  }
  out = nbAmounts(out);
  if (params) out = String(out).replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
  return withBrand(out);
}

// Montants écrits avec des espaces ordinaires (« 2 000 DA » dans un texte du serveur ou une traduction) : espaces
// insécables entre les groupes de chiffres et avant la devise, pour qu'un montant ne soit jamais coupé sur deux lignes.
// Appliqué au texte traduit avant l'insertion des paramètres (déjà formatés par fmt/da, et parfois en HTML).
const nbAmounts = (s) => (typeof s === "string" ? s.replace(/(\d) (?=\d{3}(?!\d)|DA\b|دج)/g, "$1\u00a0") : s);

// Nom de la plateforme : les textes l'écrivent « {brand} », remplacé ici par BRAND (brand.json, injecté par web/build.mjs).
const withBrand = (s) => (typeof s === "string" ? s.replaceAll("{brand}", BRAND) : s);

// Forme plurielle d'un mot selon n : en français « 0 ou 1 → singulier » ; en anglais et en arabe, Intl.PluralRules.
// L'entrée de traduction est cherchée sous la forme plurielle française (many), puis singulière (one).
function tPlural(n, one, many) {
  const a = Math.abs(n);
  if (LANG === "fr") return withBrand(a <= 1 ? one : many);
  const dict = I18N[LANG], entry = dict[many] !== undefined ? dict[many] : dict[one];
  let cat = "other";
  try { cat = new Intl.PluralRules(LOCALES[LANG].intl).select(a); } catch (e) { cat = a === 1 ? "one" : "other"; }
  if (entry && typeof entry === "object") return withBrand(entry[cat] || entry.other || many);
  return t(cat === "one" ? one : many);
}

// Texte venu du serveur : traduction exacte, sinon premier motif qui correspond, sinon le texte d'origine.
// Le serveur écrit le nom de la plateforme en toutes lettres : il est remis en « {brand} » pour chercher la traduction.
// Les montants du texte obtenu passent en espaces insécables (nbAmounts), en français comme dans les autres langues.
// Une partie reprise du texte d'origine (titre, nom, motif) est isolée (U+2068…U+2069) dès qu'elle contient une lettre :
// sa ponctuation reste à sa place dans une phrase de l'autre sens d'écriture (« Promo Ramadan ! » dans une phrase arabe).
const tServerPart = (s) => (/\p{L}/u.test(s) ? `\u2068${s}\u2069` : s);
// Montant signé (« +7 230 دج ») dans une phrase de droite à gauche : signe et chiffres isolés de gauche à droite, comme
// uiSigned (ui.js) ; sinon le « + » passe à droite du nombre. Signe en début de texte ou après une espace, « ( », « : »,
// « « » ou un isolat : un tiret entre deux nombres (date) n'est pas touché.
const rtlSigned = (s) => (isRtl() ? s.replace(/(^|[\s(:«\u2068])([+\u2212-])(\u2068?)(\d{1,3}(?:\u00a0\d{3})*)/g, "$1$3\u2066$2$4\u2069") : s);
function tServer(s) {
  if (!s) return s;
  if (LANG === "fr") return nbAmounts(s);
  const key = String(s).replaceAll(BRAND, "{brand}");
  const exact = I18N[LANG][key];
  if (typeof exact === "string") return nbAmounts(withBrand(exact));
  for (const [rx, out] of I18N_RX[LANG]) {
    const m = key.match(rx);
    if (m) return rtlSigned(nbAmounts(withBrand(out.replace(/\$(\d)/g, (_, i) => (m[+i] !== undefined ? tServerPart(tServer(withBrand(m[+i]))) : "")))));
  }
  return nbAmounts(s);
}

const isRtl = () => LOCALES[LANG].dir === "rtl";
// Accueil public dans la langue choisie : / (français), /en, /ar (app/[lang] de Next.js), suivi d'une ancre éventuelle
// (« #conditions »). Les liens « Retour au site », « Voir le site public » et ceux des conditions d'utilisation y mènent.
const siteHref = (hash = "") => `${LANG === "fr" ? "/" : `/${LANG}`}${hash}`;

// Langue et sens d'écriture du document, réappliqués par render() (main.js) à chaque écran. Dans la version autonome,
// l'accueil public suit la même langue (web/offline/landing.js, show).
function applyLangAttrs() {
  const d = document.documentElement;
  d.lang = LANG;
  d.dir = LOCALES[LANG].dir;
}

// Dictionnaire anglais ou arabe de /espace : fichier JSON écrit par web/build.mjs (I18N_FILES[langue]), téléchargé la
// première fois que la langue s'affiche. ensureLang(l) se résout à true quand il est prêt (français, version autonome :
// tout de suite), à false s'il n'a pas pu être chargé (réseau) ; la demande suivante réessaie.
const i18nLoads = {}, i18nLoaded = {};
const langLoaded = (l) => l === "fr" || !I18N_FILES || !I18N_FILES[l] || !!i18nLoaded[l];
function ensureLang(l) {
  if (langLoaded(l)) return Promise.resolve(true);
  if (!i18nLoads[l]) {
    i18nLoads[l] = fetch(I18N_FILES[l])
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((d) => {
        Object.assign(I18N[l], d.dict);
        for (const [source, flags, text] of d.rx) I18N_RX[l].push([new RegExp(source, flags), text]);
        i18nLoaded[l] = true;
        return true;
      })
      .catch(() => { delete i18nLoads[l]; return false; });
  }
  return i18nLoads[l];
}
// Avant d'afficher (démarrage, données rechargées) : la langue choisie est prête ; son dictionnaire introuvable, la
// visite continue en français (le choix gardé dans le navigateur est réessayé à la visite suivante).
async function langReady() {
  if (await ensureLang(LANG)) return;
  LANG = "fr";
  applyLangAttrs();
}

// Changement de langue : mémorisé dans le navigateur et sur le compte (si connecté), puis la page est réaffichée. Langue
// pas encore chargée : elle s'applique dès que son dictionnaire est arrivé, ou un message d'erreur s'affiche.
function setLang(l, opts) {
  if (!LOCALES[l]) return;
  if (langLoaded(l)) return applyLang(l, opts);
  ensureLang(l).then((ready) => (ready ? applyLang(l, opts) : toast(t("Langue indisponible pour le moment. Vérifiez votre connexion puis réessayez."), "danger")));
}
function applyLang(l, { remember = true } = {}) {
  const changed = l !== LANG;
  LANG = l;
  if (remember) { try { localStorage.setItem(LANG_KEY, l); } catch (e) {} }
  applyLangAttrs();
  if (!changed) return;
  if (remember && state.session) api("PATCH", "/api/me", { locale: l }).catch(() => {});
  render();
}

// Après la connexion : la langue enregistrée sur le compte s'applique si ce navigateur n'a pas fait de choix.
function adoptAccountLang(locale) {
  let local = null;
  try { local = localStorage.getItem(LANG_KEY); } catch (e) {}
  if (!local && LOCALES[locale] && locale !== LANG) { LANG = locale; applyLangAttrs(); }
}

// Boutons de langue [data-lang-set="fr|en|ar"] (menu du compte, Paramètres, écrans de connexion).
document.addEventListener("click", (e) => {
  const b = e.target && e.target.closest ? e.target.closest("[data-lang-set]") : null;
  if (!b) return;
  e.preventDefault();
  setLang(b.dataset.langSet);
});

applyLangAttrs();
// Dictionnaire de la langue gardée dans le navigateur : demandé dès le chargement de la page, en même temps que les
// données de la session (/api/state, préchargées).
if (LANG !== "fr") ensureLang(LANG);
