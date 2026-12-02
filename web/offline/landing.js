// Version autonome : la page d'accueil (HTML statique de Next.js, en trois langues) vit dans le même fichier que
// l'application. Ce script remplace les quelques interactions React de l'accueil et bascule entre l'accueil et
// l'application (voir onRoute() et render() dans web/src/main.js). L'accueil suit la langue de l'application : le
// français est affiché dans #landing, l'anglais et l'arabe attendent dans <template id="landing-en|ar"> et sont
// échangés au besoin. Le sélecteur de langue de l'accueil (data-lang-set) passe par setLang() de l'application.
(function () {
  var landing = document.getElementById("landing");
  if (!landing) return;
  var DIR = { fr: "ltr", en: "ltr", ar: "rtl" };
  var current = landing.getAttribute("data-lang") || "fr";

  function setView(view) {
    var html = document.documentElement;
    if (html.getAttribute("data-view") === view) return false;
    html.setAttribute("data-view", view);
    document.getElementById("css-landing").media = view === "landing" ? "all" : "not all";
    document.getElementById("css-app").media = view === "app" ? "all" : "not all";
    return true;
  }

  // Remplace l'accueil affiché par celui de `lang` ; l'accueil retiré repart dans un <template> pour un retour ultérieur.
  function swap(lang) {
    var next = document.getElementById("landing-" + lang);
    if (lang === current || !next) return;
    var keep = document.createElement("template");
    keep.id = "landing-" + current;
    keep.setAttribute("data-title", landing.getAttribute("data-title") || "");
    while (landing.firstChild) keep.content.appendChild(landing.firstChild);
    landing.parentNode.insertBefore(keep, landing.nextSibling);
    landing.appendChild(next.content);
    landing.setAttribute("data-title", next.getAttribute("data-title") || "");
    landing.setAttribute("data-lang", lang);
    next.parentNode.removeChild(next);
    current = lang;
  }

  window.__CLIPBOOST_LANDING__ = {
    // lang : langue de l'application (fr, en, ar) ; l'accueil, le titre de l'onglet et le sens d'écriture la suivent.
    show: function (lang) {
      if (DIR[lang]) swap(lang);
      document.title = landing.getAttribute("data-title") || document.title;
      document.documentElement.lang = current;
      document.documentElement.dir = DIR[current] || "ltr";
      if (!setView("landing")) return;
      var id = location.hash.slice(1), target = id && document.getElementById(id);
      if (target) target.scrollIntoView();
      else window.scrollTo(0, 0);
    },
    hide: function () { setView("app"); },
  };

  // Liens absolus restants (« / », « /en », « /espace#/… ») : ancres de ce fichier, jamais la racine du disque.
  // target=_blank (conditions d'utilisation depuis l'inscription) : ce même fichier, ouvert sur l'ancre dans un nouvel onglet.
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[href^='/']");
    if (!a || a.getAttribute("href").indexOf("//") === 0) return;
    var href = a.getAttribute("href"), hash = href.indexOf("#") >= 0 ? href.slice(href.indexOf("#")) : "";
    var target = href.indexOf("/espace") === 0 ? hash || "#/connexion" : hash;
    e.preventDefault();
    if (a.getAttribute("target") === "_blank") window.open(location.href.split("#")[0] + target, "_blank", "noopener");
    else location.hash = target;
  });

  // Menu mobile (Échap le referme et rend le focus au bouton). Éléments cherchés à chaque fois : l'accueil peut avoir
  // changé de langue. Libellés du bouton dans la langue de la page (data-label-open, data-label-close).
  function menuParts() {
    return { btn: landing.querySelector("button[aria-controls='menu-mobile']"), menu: document.getElementById("menu-mobile") };
  }
  function setMenu(open) {
    var m = menuParts();
    if (!m.btn || !m.menu) return;
    m.menu.classList.toggle("hidden", !open);
    m.btn.setAttribute("aria-expanded", String(open));
    var label = m.btn.getAttribute(open ? "data-label-close" : "data-label-open");
    if (label) m.btn.setAttribute("aria-label", label);
    var path = m.btn.querySelector("path");
    if (path) path.setAttribute("d", open ? "M6 6l12 12M18 6L6 18" : "M4 7h16M4 12h16M4 17h16");
  }
  landing.addEventListener("click", function (e) {
    if (!e.target.closest) return;
    var m = menuParts();
    if (m.btn && e.target.closest("button[aria-controls='menu-mobile']")) setMenu(m.menu.classList.contains("hidden"));
    else if (e.target.closest("#menu-mobile a")) setMenu(false);
  });
  document.addEventListener("keydown", function (e) {
    var m = menuParts();
    if (e.key !== "Escape" || !m.menu || m.menu.classList.contains("hidden")) return;
    setMenu(false);
    m.btn.focus();
  });
})();
