// Langue de l'accueil transmise à l'application : un lien vers /espace (connexion, inscription) ou vers une autre langue
// de l'accueil (sélecteur, lien hreflang) enregistre la langue choisie sous la clé que lit web/src/i18n.js
// (clipboost-lang). Rien n'est enregistré à la simple visite : la langue déjà choisie dans l'application ne change
// que sur un clic du visiteur. La version autonome (web/offline) n'emporte pas ce script : l'accueil y partage la
// langue de l'application.
export const langMemoryScript = (lang: string) =>
  `document.addEventListener("click",function(e){var a=e.target&&e.target.closest?e.target.closest("a[href]"):null;if(!a)return;var h=a.getAttribute("hreflang"),v=h||(a.getAttribute("href").indexOf("/espace")===0?${JSON.stringify(lang)}:"");if(v)try{localStorage.setItem("clipboost-lang",v)}catch(x){}});`;
