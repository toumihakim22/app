// Préférences gardées sous l'ancien nom de la plateforme (clés clipboost-…) : recopiées d'abord sous les clés loop-…,
// pour que personne ne perde son thème, sa langue ou son lien de parrainage.
// Script exécuté avant l'affichage pour appliquer le thème sans flash : choix mémorisé (clair ou sombre),
// sinon préférence du système. La couleur de la barre du navigateur mobile (meta theme-color) suit le thème.
export const themeInitScript = `(function(){try{["theme","lang","ref"].forEach(function(k){var o="clipboost-"+k,v=localStorage.getItem(o);if(v!==null){if(localStorage.getItem("loop-"+k)===null)localStorage.setItem("loop-"+k,v);localStorage.removeItem(o)}});var t=localStorage.getItem("loop-theme");var dark=t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);if(dark)document.documentElement.classList.add("dark");var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",dark?"#0b0b0b":"#f5f0eb")}catch(e){}})();`;
