// Tableau de bord administrateur : pilotage des utilisateurs, campagnes, clips, paiements et réglages du site.
// Chaque action passe par l'API : les effets sont visibles immédiatement par les clippers et les agences.
// Rendu selon docs/design-system.md §6.4 (recettes et helpers de ui.js). Les helpers locaux sont préfixés « adm ».
// Pages hors navigation : fiche d'un utilisateur (#/admin/utilisateur/<id>, ITEM_PAGES dans main.js : « Utilisateurs »
// reste l'entrée courante) et « Mon compte » (#/admin/compte, ouverte par le menu du compte). L'examen du profil d'un
// clipper a l'adresse de sa page : #/admin/verification/<id> (17-verification.js).
// Fiches d'examen (modales) : campagne (adm-camp) et clip (adm-clip), ouvertes sur place depuis chaque liste, ou par les
// adresses #/admin/campagnes/<id> et #/admin/moderation/<id> (liens des notifications, applyRouteItem dans main.js).
// Tout nom d'agence ou de clipper affiché ici mène à sa fiche (admUserLink).
// Langues : chaque texte affiché passe par t() (dictionnaires web/src/i18n/<langue>/admin.js), au moment du rendu. Les
// valeurs envoyées au serveur ou comparées (statuts, rôles, moyens de paiement, catégories, motifs de refus d'un clip)
// restent en français et ne sont traduites qu'à l'affichage ; les textes venus du serveur (journal d'activité, libellés
// des opérations, motifs) passent par tServer(). Mise en page en propriétés logiques (ms/me, start/end) pour l'arabe.
// Découpé en un fichier par partie dans web/src/admin/ (ordre des numéros) ; ce fichier-ci : fichier d'entrée de l'espace, liste de navigation, helpers locaux et liens vers les fiches.

// Libellés en français : main.js les traduit à l'affichage (t(n.label), t(n.short)).
// area : domaine de l'équipe qui ouvre la page (lib/server/team.ts) ; « complet » : accès complet seulement ; sans area
// (Classement) : toute l'équipe.
const ADMIN_NAV = [
  { id: "apercu", label: "Vue d'ensemble", short: "Aperçu", icon: "home", area: "complet" },
  { id: "utilisateurs", label: "Utilisateurs", icon: "users", area: "comptes" },
  { id: "verification", label: "Vérification des clippers", short: "Vérification", icon: "checkCircle", area: "comptes" },
  { id: "campagnes", label: "Campagnes", icon: "target", area: "campagnes" },
  { id: "moderation", label: "Modération des clips", short: "Clips", icon: "shield", area: "clips" },
  { id: "retraits", label: "Paiements", icon: "wallet", area: "argent" },
  { id: "finances", label: "Finances", icon: "chart", area: "argent" },
  { id: "journal", label: "Journal d'audit", short: "Journal", icon: "fileText", area: "complet" },
  { id: "classement", label: "Classement", icon: "trophy" },
  { id: "messages", label: "Messages", icon: "message", area: "messages" },
  { id: "academie", label: "Académie", icon: "academy", area: "academie" },
  { id: "equipe", label: "Équipe", icon: "team", area: "complet" },
  { id: "parametres", label: "Réglages du site", short: "Réglages", icon: "gear", area: "complet" },
];

// ---------- Droits dans l'équipe (lib/server/team.ts) ----------
// me.teamRights : null, accès complet (tous les comptes de l'équipe créés avant l'écran Équipe) ; sinon les domaines du
// membre. Le serveur contrôle chaque page et chaque action (403 sinon, message traduit) et n'envoie que les données des
// domaines du membre : l'interface cache seulement ce qui ne lui servirait à rien (pages, boutons, liens vers les fiches).
// Les droits sont relus à chaque rechargement de l'état : un changement fait par l'accès complet s'applique aussitôt.
const admRights = () => (db.me && db.me.role === "admin" && Array.isArray(db.me.teamRights) ? db.me.teamRights : null);
// Au moins un de ces domaines (« complet » : l'accès complet seulement).
const admCan = (...areas) => { const r = admRights(); return !r || areas.some((a) => a !== "complet" && r.includes(a)); };
const admNav = () => ADMIN_NAV.filter((n) => !n.area || admCan(n.area));
// Domaine de chaque page, pages hors navigation comprises : la fiche d'un compte relève des comptes ; Mon compte et le
// Classement sont ouverts à toute l'équipe.
const ADM_VIEW_AREA = { ...Object.fromEntries(ADMIN_NAV.filter((n) => n.area).map((n) => [n.id, n.area])), utilisateur: "comptes" };
const admViewAllowed = (view) => !ADM_VIEW_AREA[view] || admCan(ADM_VIEW_AREA[view]);
// Accueil de l'espace (homeOf, ui.js) : la vue d'ensemble, sinon la première page des domaines du membre.
const admHome = () => `#/admin/${(ADMIN_NAV.find((n) => n.area && admCan(n.area)) || { id: "classement" }).id}`;
// Page hors des droits du membre (droits changés pendant qu'elle était affichée) : explication et retour à son accueil.
const admNoAccess = () => emptyState("lock", t("Page réservée"), t("Vos droits dans l'équipe ne donnent pas accès à cette page. La personne qui a l'accès complet peut les changer dans Équipe."),
  `<a href="${admHome()}" class="${btn("secondary")}">${t("Retour à mon espace")}</a>`);
// Domaines qui lisent les clips page par page (GET /api/admin/clips) : sans eux, une fiche de campagne montre ses compteurs seuls.
const admCanListClips = () => admCan("clips", "campagnes", "comptes", "argent");

// Nombre de comptes par rôle, de clippers suspendus et de suppressions demandées, envoyés avec l'état (l'équipe ne reçoit
// plus tous les comptes, voir « Pages de l'équipe » plus bas).
const admUserCounts = () => db.userCounts || { total: 0, clippers: 0, agencies: 0, admins: 0, suspendedClippers: 0, deletionRequests: 0 };
// Clippers par statut d'examen de leur profil (page « Vérification des clippers », 17-verification.js).
const admReviewCounts = () => admUserCounts().clipperReviews || { pending: 0, reviewing: 0, info: 0, verified: 0, rejected: 0 };
// Compteurs des clips, envoyés avec l'état (l'équipe ne reçoit plus tous les clips, voir « Clips de l'équipe, page par
// page » plus bas) : par statut, total, vues des clips validés, clips en attente sous le seuil de paiement (under).
const admClipCounts = () => db.clipCounts || { pending: 0, validated: 0, refused: 0, total: 0, views: 0, under: 0 };
// Clips d'une campagne (clipStats, envoyés avec l'état) : reçus, en attente, vues des clips validés.
const admClipStats = (c) => (c && c.clipStats) || { total: 0, pending: 0, views: 0 };
// Retraits et recharges en cours : l'état les envoie tous, quel que soit leur âge (la file à traiter) ; l'historique des
// opérations arrive page par page (voir « Pages de l'équipe » plus bas).
const pendingWithdrawals = () => db.transactions.filter((tx) => tx.type === "retrait" && tx.status === "En cours");
// Recharges à confirmer : celles annoncées (virement ; anciennes recharges par carte Visa / Mastercard, moyen retiré). Un
// paiement en ligne en cours (Chargily) se confirme seul.
const admOnlinePay = (tx) => tx.provider === "chargily";
const pendingRecharges = () => db.transactions.filter((tx) => tx.type === "recharge" && tx.status === "En cours" && !admOnlinePay(tx));
// Agences qui attendent une décision sur leur demande de badge de vérification.
const admPendingBadges = () => db.users.filter((u) => u.role === "agence" && u.verification === "pending");
// Comptes dont le titulaire a demandé la suppression, pas encore faite (l'état les envoie tous, avec ce qui l'empêche encore).
const admPendingDeletions = () => db.users.filter((u) => u.deletionRequestedAt && !u.anonymizedAt);
// Recours des clippers (contestation d'un refus), du plus récent au plus ancien ; en attente : à examiner.
const admAppeals = () => db.appeals || [];
const admPendingAppeals = () => admAppeals().filter((a) => a.status === "En attente");
const admAppealOf = (p) => admAppeals().find((a) => a.publicationId === p.id) || null;
const adminBadge = (id) => ({
  moderation: admClipCounts().pending + admPendingAppeals().length, retraits: pendingWithdrawals().length + pendingRecharges().length,
  campagnes: db.campaigns.filter((c) => c.status === "En attente").length, utilisateurs: admPendingBadges().length + admPendingDeletions().length,
  verification: admReviewCounts().pending,
}[id] || 0);

// ---------- Helpers locaux ----------
// Attention : t est la fonction de traduction ; une opération (transaction) s'appelle tx dans ce fichier.
const admSum = (list, f) => list.reduce((s, x) => s + (f(x) || 0), 0);
// Net à virer d'un retrait : montant demandé moins les frais (le serveur stocke le retrait en négatif).
const admNet = (tx) => -tx.amount - (tx.fee || 0);
// Montant prélevé sur le crédit de l'agence pour un budget : budget + commission (même règle que fundingCost du serveur).
const admFunding = (budget, rate) => budget + Math.round((budget * (rate || 0)) / 100);
// Remboursement à la fin d'une campagne financée (endRefund du serveur) : budget non consommé et commission prélevée
// au-delà de celle due sur le budget consommé, jamais plus que ce qui reste réservé.
const admEndRefund = (c) => {
  const unspent = Math.max(0, c.budget - c.spent), charged = Math.max(0, (c.reserved || 0) - c.budget);
  return Math.max(0, Math.min(unspent + Math.max(0, charged - (admFunding(c.spent, c.commissionRate) - c.spent)), (c.reserved || 0) - c.spent));
};
const admDash = `<span class="font-normal text-fg-subtle">—</span>`;
// Montant secondaire (frais) : même rendu que money(), en text-fg-muted.
const admMuted = (n) => money(n).replace("text-fg ", "text-fg-muted ");
// Gain de la plateforme en KPI : grand montant (comme bigMoney), signe « + » et vert, car l'argent entre chez LOOP.
// uiSigned garde le signe devant les chiffres en arabe (isolat LTR).
const admIncome = (n) => `<span class="whitespace-nowrap text-income ${BIG.kpi[0]}">${uiSigned(n > 0 ? "+" : "", fmt(n))}<span class="font-medium tracking-normal text-fg-subtle ${BIG.kpi[1]}">${NB}${t("DA")}</span></span>`;
// label (aria-label, title) et msg (toast) : textes déjà traduits, échappés ici.
const admCopyBtn = (value, label, msg) =>
  `<button type="button" data-action="adm-copy" data-value="${esc(value)}" data-msg="${esc(msg)}" class="${iconBtn("sm")}" aria-label="${esc(label)}" title="${esc(label)}">${icon("copy")}</button>`;
// Numéro de compte : groupé par 4 s'il n'a que des chiffres (RIB, BaridiMob), sinon tel quel (CCP « 0021234567 clé 89 »).
const admAccountValue = (raw) => { const a = String(raw || "").trim(); return /^[\d\s]+$/.test(a) ? a.replace(/\s+/g, "") : a.replace(/\s+/g, " "); };
const admAccount = (raw) => { const a = admAccountValue(raw); return /^\d+$/.test(a) ? groupAccount(a) : esc(a); };
// Majuscule initiale d'un texte (moyen de paiement traduit : « virement bancaire » → « Virement bancaire »), échappé.
const admCap = (s) => esc(String(s || "").charAt(0).toUpperCase() + String(s || "").slice(1));
// Moyen de paiement (valeur française du serveur) dans la langue choisie.
const admMethod = (m) => (m ? admCap(t(m)) : "");
const admUser = (id) => userById(id) || { id: String(id), name: t("Compte supprimé"), email: "", role: "clipper", status: "Suspendu" };
// Ligne de filtres : recherche, puis une seule rangée défilante sous lg (jamais plus de 2 rangées avant le contenu).
const admToolbar = (search, filters) => `<div class="mt-6 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">${search}${filters}</div>`;
// extra : ajouté au bout de la ligne (« Mise à jour… » d'une liste dont le serveur envoie les pages).
const admCountLine = (n, total, one, many, extra = "") =>
  `<p class="mt-4 flex flex-wrap items-center gap-x-2 text-small tabular-nums text-fg-subtle">${n === total ? plural(n, one, many) : t("{count} sur {total}", { count: plural(n, one, many), total: fmt(total) })}${extra}</p>`;
// Saisie numérique « 50 000 » ou « 2,5 » : espaces ignorés, virgule décimale ; vide = NaN.
const admParse = (v) => { const s = String(v ?? "").replace(/[\s  ]/g, "").replace(",", "."); return s === "" ? NaN : Number(s); };
// Champ refusé avant l'envoi : bordure d'erreur (aria-invalid), message sous le champ et focus (pas de toast éphémère).
// Sans message (relevé de vues), l'avertissement déjà affiché dans la modale suffit. msg : texte déjà traduit.
function admInvalid(form, name, msg = "") {
  markInvalid(root.querySelector(`form[data-form="${form}"]`), name, msg);
}
// Tableaux : chacun s'affiche à partir de la largeur où il tient en entier (colonne d'actions comprise), la liste en dessous.
// Le conteneur défile horizontalement en dernier recours au lieu de rogner ; « relative » garde l'en-tête sr-only dans le tableau.
const ADM_WRAP = TBL.wrap.replace("overflow-hidden", "overflow-x-auto");
const ADM_BP = {
  md: [TBL.table, TBL.list],
  xl: [TBL.table.replace("md:table", "xl:table"), TBL.list.replace("md:hidden", "xl:hidden")],
  wide: [TBL.table.replace("md:table", "min-[1400px]:table"), TBL.list.replace("md:hidden", "min-[1400px]:hidden")],
  pub: [TBL.table.replace("md:table", "min-[1440px]:table"), TBL.list.replace("md:hidden", "min-[1440px]:hidden")],
};
// En-tête de la colonne d'actions (fonction : le texte suit la langue choisie à chaque rendu).
const admThActions = () => `<th scope="col" class="${TBL.th} ${TBL.thNum} relative"><span class="sr-only">${t("Actions")}</span></th>`;
// Cellule principale : prend la place restante et tronque son contenu (au lieu d'élargir le tableau).
const ADM_TD_MAIN = `${TBL.td} w-full max-w-0`;
const admTable = (bp, head, trs, lis) => `<div class="${ADM_WRAP}">
    <table class="${ADM_BP[bp][0]}"><thead><tr class="${TBL.headRow}">${head}</tr></thead><tbody>${trs}</tbody></table>
    <ul class="${ADM_BP[bp][1]}">${lis}</ul></div>`;
// publicationsTable (clipper.js) dans l'administration. Avec la colonne Clippeur (6 colonnes, environ 1 130 px), le tableau
// s'affiche à partir de 1 440 px (bp « pub »), la liste (actions en boutons md) en dessous, pour ne jamais rogner ni faire
// défiler la colonne Décision ; sans elle (fiche d'un clipper), à partir de xl.
// Ses liens vers les fiches d'examen (#/admin/moderation/<id>, #/admin/campagnes/<id>) deviennent des boutons qui ouvrent
// la fiche sur place : la liste ne change pas de page et ne remonte pas en haut ; les liens vers les profils restent des liens.
// Les liens sont reconnus à leur adresse, jamais à leur texte (traduit) ni à l'ordre de leurs attributs : tous les
// attributs sont gardés sauf href ; le titre du clip se tronque dans un span intérieur.
const admDecode = (s) => { try { return decodeURIComponent(s); } catch (e) { return s; } };
// Longue liste de l'administration, par pages (paged, web/src/ui.js) : draw(éléments de la page) dessine la liste, suivie
// de sa barre de pages.
const admPaged = (list, key, draw) => { const pg = paged(list, key); return `${draw(pg.items)}${pg.pager}`; };
// Sans le domaine des comptes, les liens vers les profils deviennent du texte (mêmes attributs, sans href).
const admPubTable = (html, bp = "pub") => (admCan("comptes") ? html : html.replace(/<a\s([^>]*?)\bhref="#\/admin\/utilisateur\/[^"]*"([^>]*)>([\s\S]*?)<\/a>/g, "<span $1$2>$3</span>"))
  .replace(`class="${TBL.wrap}"`, `class="${ADM_WRAP}"`)
  .replace(`class="${TBL.table}"`, `class="${ADM_BP[bp][0]}"`)
  .replace(`class="${TBL.list}"`, `class="${ADM_BP[bp][1]}"`)
  .replace(/<a\s([^>]*?)\bhref="#\/admin\/(moderation|campagnes)\/([^"]+)"([^>]*)>([\s\S]*?)<\/a>/g, (_, pre, kind, id, post, inner) => {
    const attrs = `${pre} ${post}`, cls = (/\bclass="([^"]*)"/.exec(attrs) || ["", ""])[1];
    const rest = attrs.replace(/\bclass="[^"]*"/, "").replace(/\s+/g, " ").trim(), clip = kind === "moderation";
    return `<button type="button" data-action="${clip ? "adm-clip" : "adm-camp"}" data-id="${esc(admDecode(id))}" class="${clip ? `max-w-full text-start ${cls.replace(/(^|\s)truncate(?=\s|$)/, " ")}` : cls}"${rest ? ` ${rest}` : ""}>${clip ? `<span class="block truncate">${inner}</span>` : inner}</button>`;
  });
const admSectionTitle = (title, extra = "") => `<div class="flex items-center gap-2"><h2 class="text-heading text-fg">${title}</h2>${extra}</div>`;
// Titre d'une ligne qui ouvre une fiche : bouton au rendu de lien (tronqué dans un span intérieur).
const ADM_ROW_LINK = `block min-w-0 max-w-full rounded-sm text-start font-medium text-fg underline-offset-2 hover:underline ${FOCUS}`;

// ---------- Liens vers les fiches (noms, campagnes, clips) ----------
const admUserHref = (u) => `#/admin/utilisateur/${encodeURIComponent(u.id)}`;
// Nom d'une agence ou d'un clipper : lien vers sa fiche, badge bleu compris (nameWithBadge : nom échappé + badge si
// u.verified). Le nom se tronque dans un span intérieur et le badge reste entier ; zone tactile HIT sous md.
// Compte supprimé : texte simple. inModal : dans une fiche, le lien la referme avant d'ouvrir le profil.
// Membre de l'équipe sans le domaine des comptes : le nom seul (les fiches des comptes ne lui sont pas ouvertes).
function admUserLink(u, cls = "", { inModal = false } = {}) {
  if (u && u.id && userById(u.id) && !admCan("comptes")) return `<span class="inline-flex min-w-0 max-w-full items-center gap-1 ${cls}"><span class="min-w-0 truncate">${bidi(u.name)}</span>${u.verified ? verifiedBadge("size-3.5", verifiedLabel(u)) : ""}</span>`;
  if (!u || !u.id || !userById(u.id)) return `<span class="min-w-0 truncate ${cls}">${esc(u && u.name ? shownName(u.name) : t("Compte supprimé"))}</span>`;
  return `<a href="${admUserHref(u)}"${inModal ? ' data-action="close-modal"' : ""} title="${esc(t("Voir le profil de {name}", { name: shownName(u.name) }))}" class="${HIT} inline-flex min-w-0 max-w-full items-center gap-1 rounded-sm underline-offset-2 transition-colors duration-150 hover:underline ${FOCUS} ${cls}"><span class="min-w-0 truncate">${bidi(u.name)}</span>${u.verified ? verifiedBadge("size-3.5", verifiedLabel(u)) : ""}</a>`;
}
// Fiche ouverte depuis une liste : en remplacement de rien (page), ou par-dessus une autre fiche (openStacked, main.js) ;
// la fiche demandée qui est déjà celle d'en dessous revient simplement (campagne → clip → sa campagne).
// Même genre de fiche (autre plateforme du même lot) : elle prend la place de la fiche affichée.
function admOpenSheet(type, id) {
  const m = state.modal;
  if (!m) { state.modal = { type, id }; return render(); }
  if (m.type === type && m.id === id) return;
  if (m.type === type) { state.modal = { type, id, back: m.back || null }; return render(); }
  if (m.back && m.back.type === type && m.back.id === id) { dismissModal(); return render(); }
  return openStacked({ type, id });
}
// Modale de décision (motif, relevé, confirmation) : par-dessus la fiche ouverte, sinon seule.
function admOpen(modal) {
  if (state.modal) return openStacked(modal);
  state.modal = modal;
  return render();
}
// Après une action réussie : referme les modales du dessus qui concernent cet élément (types donnés, même id), la modale
// d'en dessous éventuelle (autre fiche) reprend sa place. Appelé dans le `after` d'act() (qui réaffiche ensuite).
function admPop(types, id) {
  let m = state.modal;
  while (m && types.includes(m.type) && m.id === id) m = m.back || null;
  state.modal = m;
}
// Fiche dont l'élément n'existe plus (campagne annulée par son agence pendant l'examen…). title, text : déjà traduits.
const admGone = (title, text) => modalShell({
  title, body: emptyState("info", title, text, "", { inCard: true }),
  footer: `<button type="button" data-action="close-modal" class="${btn("secondary")}">${t("Fermer")}</button>`,
});
// Carte Visa / Mastercard d'une ancienne recharge (moyen retiré) : marque et 4 derniers chiffres du libellé (« … · Visa •••• 4242 »).
const admCardOf = (tx) => { const m = /(Visa|Mastercard)\s*•+\s*(\d{4})\s*$/.exec(String(tx.label || "")); return m ? { brand: m[1], last4: m[2] } : null; };
const admCardNumber = (card) => `<span class="whitespace-nowrap font-mono text-xs text-fg-muted" dir="ltr">••••${NB}${card.last4}</span>`;
// « Titre » entre guillemets (description des modales) : guillemets de la langue choisie.
const admQuoted = (title) => t("« {title} »", { title: bidi(title) });

// ---------- Pages de l'équipe : clips, comptes et opérations (GET /api/admin/clips, /api/admin/users et
// /api/admin/transactions ; audit final, constat C3) ----------
// L'état (/api/state) n'envoie plus tous les clips, tous les comptes ni l'historique des opérations à l'équipe : leurs
// compteurs (admClipCounts, admClipStats, db.userCounts), les opérations en cours (sa file à traiter) et les seuls clips et
// comptes dont ses pages ont besoin d'emblée. Clips : recours, clips validés à risque élevé des retraits en cours, autres
// plateformes de leurs envois. Comptes : agences, équipe, comptes que nomment les opérations en cours, recours, clips,
// conversations et le classement, et leurs parrains. Chaque liste (modération, vue d'ensemble, utilisateurs, Paiements,
// fiche d'un compte, fiche d'une campagne) et chaque fiche d'un clip ou d'un compte absent de db demande sa page au
// serveur pendant le rendu : admPage(adresse) → entrée { url, data, error, loading } ; le rendu affiche le chargement,
// puis la page est réaffichée à son arrivée si le dernier rendu l'a utilisée (renderSeq, main.js).
// Les clips reçus (et les autres plateformes de leurs envois, related) rejoignent db.publications et leurs auteurs
// (users) db.users : fiches, modales de décision, plafond partagé d'un envoi (otherLinksPaid), « Aussi publié sur ». Les
// comptes reçus (et leurs parrains, related) rejoignent db.users ; les opérations reçues, db.transactions (document à
// télécharger, modale d'un paiement), et leurs titulaires (users) db.users.
// Après chaque action, refresh() (data.js) redemande les pages affichées avec l'état (admPagesToReload) et les adopte
// en même temps que lui (admPagesAdopt) : les autres pages gardées sont oubliées. Une erreur se réessaie au bout de
// 10 secondes au plus tôt, ou par « Réessayer ».
// L'espace Agence s'en sert aussi pour ses clips reçus (GET /api/agency/clips, web/src/agency/01-commun.js) : PAGED_AREAS.
const PAGED_AREAS = ["admin", "agence"]; // espaces (et rôles) dont des listes arrivent page par page
const admPageCache = new Map(); // adresse → entrée
const admPageShown = new Map(); // liste par pages → adresse de la dernière page affichée
let admPageGen = 0; // incrémenté à chaque adoption : une réponse d'avant est ignorée
const ADM_USERS_API = "/api/admin/users", ADM_TX_API = "/api/admin/transactions";
const admIsUserPage = (url) => url.startsWith(ADM_USERS_API);
const admIsTxPage = (url) => url.startsWith(ADM_TX_API);
// Comptes de l'équipe (page Équipe, 16-equipe.js) : une seule page, redemandée avec l'état comme les autres, mais rien
// n'est ajouté à db.
const ADM_TEAM_API = "/api/admin/team";
const admIsTeamPage = (url) => url === ADM_TEAM_API;
// Examen du profil d'un clipper (GET /api/admin/clippers/<id>/verification : statut et historique) : une page de plus,
// redemandée avec l'état ; son compte arrive par la liste des comptes (admUsers).
const admReviewApi = (id) => `/api/admin/clippers/${encodeURIComponent(id)}/verification`;
const admIsReviewPage = (url) => /^\/api\/admin\/clippers\/[^/]+\/verification$/.test(url);

// Adresse d'une page : filtres dans un ordre fixe (même page, même adresse) ; ids et pays triés.
const admPageUrl = (path, q) => { const query = q.toString(); return `${path}${query ? `?${query}` : ""}`; };
const admSorted = (list) => [...new Set(list)].sort().join(",");
function admClipUrl({ status, sort, user, campaign, ids, page } = {}) {
  const q = new URLSearchParams();
  if (status) q.set("status", status);
  if (sort && sort !== "recent") q.set("sort", sort);
  if (user) q.set("user", user);
  if (campaign) q.set("campaign", campaign);
  if (ids && ids.length) q.set("ids", admSorted(ids));
  if (page) q.set("page", String(page));
  return admPageUrl("/api/admin/clips", q);
}
function admUserUrl({ role, status, verification, q: text, countries, ids, page } = {}) {
  const q = new URLSearchParams();
  if (role) q.set("role", role);
  if (status) q.set("status", status);
  if (verification) q.set("verification", verification);
  if (text) q.set("q", text);
  if (countries && countries.length) q.set("countries", admSorted(countries));
  if (ids && ids.length) q.set("ids", admSorted(ids));
  if (page) q.set("page", String(page));
  return admPageUrl(ADM_USERS_API, q);
}
// at : la page qui contient cette opération (lien vers une ligne de Paiements), à la place de page.
function admTxUrl({ type, user, at, ids, page } = {}) {
  const q = new URLSearchParams();
  if (type) q.set("type", type);
  if (user) q.set("user", user);
  if (at) q.set("at", at);
  if (ids && ids.length) q.set("ids", admSorted(ids));
  if (page) q.set("page", String(page));
  return admPageUrl(ADM_TX_API, q);
}
// Comptes reçus ajoutés à db.users (une copie plus récente remplace l'ancienne), sauf le sien (db.me, posé par refresh()).
function admUsersAdd(list) {
  const me = db.me && db.me.id, fresh = new Map((list || []).filter((u) => u.id !== me).map((u) => [u.id, u]));
  if (fresh.size) db.users = db.users.filter((u) => !fresh.has(u.id)).concat([...fresh.values()]);
}
// Opérations reçues ajoutées à db.transactions : une copie plus récente prend la place de l'ancienne (même rang, les
// opérations en cours de l'état gardent leur ordre).
function admTxAdd(list) {
  const fresh = new Map((list || []).map((x) => [x.id, x]));
  if (!fresh.size) return;
  db.transactions = db.transactions.map((x) => { const y = fresh.get(x.id); if (y) fresh.delete(x.id); return y || x; }).concat([...fresh.values()]);
}
// Contenu d'une page ajouté à db : comptes et leurs parrains, opérations et leurs titulaires, ou clips (et autres
// plateformes de leurs envois) et leurs auteurs.
function admPageAdd(url, r) {
  if (admIsTeamPage(url) || admIsReviewPage(url)) return;
  if (admIsUserPage(url)) return admUsersAdd([...(r.items || []), ...(r.related || [])]);
  if (admIsTxPage(url)) { admTxAdd(r.items); return admUsersAdd(r.users); }
  const fresh = new Map([...(r.items || []), ...(r.related || [])].map((p) => [p.id, p]));
  if (fresh.size) db.publications = db.publications.filter((p) => !fresh.has(p.id)).concat([...fresh.values()]);
  admUsersAdd(r.users);
}
function admPageLoad(e) {
  const gen = admPageGen;
  e.loading = true;
  api("GET", e.url)
    .then((r) => { if (gen !== admPageGen) return; Object.assign(e, { data: r, error: "", failedAt: 0 }); admPageAdd(e.url, r); })
    .catch((err) => { if (gen !== admPageGen) return; Object.assign(e, { error: err.message || t("Une erreur est survenue, réessayez."), failedAt: Date.now() }); })
    .then(() => {
      if (gen !== admPageGen) return;
      e.loading = false;
      if (e.seq === renderSeq && PAGED_AREAS.includes(state.route.area)) admRerender();
    });
}
// Page de cette adresse (voir plus haut), demandée au serveur si elle n'est pas encore là.
function admPage(url) {
  let e = admPageCache.get(url);
  if (!e) admPageCache.set(url, (e = { url, data: null, error: "", loading: false, failedAt: 0, seq: 0 }));
  e.seq = renderSeq;
  if (!e.data && !e.loading && (!e.failedAt || Date.now() - e.failedAt > 10_000)) admPageLoad(e);
  return e;
}
const admClips = (params) => admPage(admClipUrl(params));
const admUsers = (params) => admPage(admUserUrl(params));
const admTxs = (params) => admPage(admTxUrl(params));
// Page reçue autrement que par son adresse (page d'une opération visée par un lien, aRetraits) : gardée sous cette adresse.
function admPageSeed(url, data) {
  admPageCache.set(url, { url, data, error: "", loading: false, failedAt: 0, seq: renderSeq });
}
// « Réessayer » d'une page en erreur.
function admPageRetry(url) {
  const e = admPageCache.get(url);
  if (e && !e.loading) { e.failedAt = 0; admPageLoad(e); }
  render();
}
// Clips des modales ouvertes (fiche, validation, refus, relevé, propriété), du dessus jusqu'à la première ; comptes des
// modales de suspension, de badge, de suppression et de décision sur un clipper ; opération de la modale d'un paiement.
const ADM_CLIP_MODALS = ["adm-clip", "adm-validate", "adm-ownership", "reject", "views"];
const ADM_USER_MODALS = ["suspend", "adm-verify", "adm-delete", "adm-cr-decide"];
const ADM_TX_MODALS = ["adm-tx"];
function admModalChain() {
  const list = [];
  for (let m = state.modal; m; m = m.back) list.push(m);
  return list;
}
// Pages à redemander avec l'état : celles du dernier rendu, les clips, les comptes et les opérations des modales ouvertes
// et les premiers clips des fiches de campagne ouvertes (même sous une autre fiche).
function admPagesToReload() {
  const urls = [...admPageCache.values()].filter((e) => e.seq === renderSeq).map((e) => e.url), chain = admModalChain();
  const idsOf = (types) => chain.filter((m) => types.includes(m.type) && m.id).map((m) => m.id);
  if (idsOf(ADM_CLIP_MODALS).length) urls.push(admClipUrl({ ids: idsOf(ADM_CLIP_MODALS) }));
  if (idsOf(ADM_USER_MODALS).length) urls.push(admUserUrl({ ids: idsOf(ADM_USER_MODALS) }));
  if (idsOf(ADM_TX_MODALS).length) urls.push(admTxUrl({ ids: idsOf(ADM_TX_MODALS) }));
  if (admCanListClips()) chain.filter((m) => m.type === "adm-camp" && m.id).forEach((m) => urls.push(admClipUrl({ campaign: m.id })));
  return [...new Set(urls)];
}
// Pages reçues avec l'état (refresh) : elles remplacent toutes les pages gardées ; null : échec, redemandée à l'affichage.
function admPagesAdopt(urls, results) {
  admPageGen++;
  admPageCache.clear();
  urls.forEach((url, i) => {
    const r = results[i];
    if (!r) return;
    admPageCache.set(url, { url, data: r, error: "", loading: false, failedAt: 0, seq: renderSeq });
    admPageAdd(url, r);
  });
}
// Déconnexion, autre rôle : plus aucune page gardée.
function admPagesReset() {
  admPageGen++;
  admPageCache.clear();
  admPageShown.clear();
}
// Page à afficher d'une liste : celle de cette adresse une fois arrivée ; avant, la dernière page affichée de la liste
// `shown` (aucune pour une liste qui s'ouvre). shown : la clé « nom:filtres » de la liste (comme paged), qui repart de
// rien quand ses filtres changent ; ou son seul nom, pour garder la page affichée pendant que d'autres filtres chargent
// (recherche d'un compte). → { e, d } (e : entrée de la page demandée ; d : réponse affichée, ou null).
function admPageView(url, shown) {
  const e = admPage(url);
  if (e.data) { admPageShown.set(shown, e.url); return { e, d: e.data }; }
  const prev = admPageCache.get(admPageShown.get(shown) || "");
  return { e, d: prev && prev.data ? prev.data : null };
}
// Page de la liste de clips ou d'opérations `key` (« nom:filtres ») : celle demandée (pageOf) une fois arrivée, avant la
// dernière affichée.
const admClipView = (key, params) => admPageView(admClipUrl({ ...params, page: pageOf(key) }), key);
const admTxView = (key, params) => admPageView(admTxUrl({ ...params, page: pageOf(key) }), key);
// Page pas encore là : chargement, ou erreur avec « Réessayer ». inModal : dans une fiche (texte simple, état vide sans carte).
// one : un seul compte demandé (fiche d'un utilisateur).
function admPageWaiting(e, { inModal = false, one = false } = {}) {
  const users = admIsUserPage(e.url), txs = admIsTxPage(e.url), team = admIsTeamPage(e.url), review = admIsReviewPage(e.url);
  if (e.error && !e.loading) {
    const retry = `<button type="button" data-action="adm-page-retry" data-value="${esc(e.url)}" class="${btn("secondary")}">${t("Réessayer")}</button>`;
    const title = review ? t("Examen indisponible") : team ? t("Équipe indisponible") : txs ? t("Opérations indisponibles") : !users ? t("Clips indisponibles") : one ? t("Compte indisponible") : t("Comptes indisponibles");
    return emptyState("alert", title, esc(tServer(e.error)), retry, inModal ? { inCard: true } : undefined);
  }
  const msg = `<p class="text-small text-fg-muted" role="status">${review ? t("Chargement de l'examen…") : team ? t("Chargement de l'équipe…") : txs ? t("Chargement des opérations…") : !users ? t("Chargement des clips…") : one ? t("Chargement du compte…") : t("Chargement des comptes…")}</p>`;
  return inModal ? `<div class="mt-3">${msg}</div>` : card(msg);
}
// Alerte d'une autre page en erreur, sous la page affichée, avec « Réessayer ».
const admPageFailed = (e) => (!e.data && !e.loading && e.error
  ? `<div class="mt-3">${alertBox("warning", `${esc(tServer(e.error))} <button type="button" data-action="adm-page-retry" data-value="${esc(e.url)}" class="${btn("link")}">${t("Réessayer")}</button>`)}</div>` : "");
// Liste de clips ou d'opérations par pages : draw(éléments de la page) dessine la page affichée, suivie de sa barre de
// pages ; empty : état vide (aucun élément pour ces filtres). Une autre page demandée : la page affichée reste, barre
// « Mise à jour… » ; en erreur, une alerte avec « Réessayer » sous la barre.
function admPagedList({ e, d }, key, draw, empty) {
  if (!d) return admPageWaiting(e);
  if (!d.total) return empty;
  return `${draw(d.items)}${pagerNav(key, d.page, d.total, d.items.length, !e.data && e.loading)}${admPageFailed(e)}`;
}
function admClipList(key, params, draw, empty) { return admPagedList(admClipView(key, params), key, draw, empty); }
function admTxList(key, params, draw, empty) { return admPagedList(admTxView(key, params), key, draw, empty); }
// Fiche d'un clip absent de db.publications (ouverte par une adresse, ou après un rechargement) : demandé au serveur par
// son identifiant ; fiche d'attente pendant le chargement ou en erreur. "" quand le serveur a répondu sans lui (supprimé).
function admClipFetch(id) {
  const e = admClips({ ids: [id] });
  if (e.data) return "";
  return modalShell({
    title: t("Fiche d'examen du clip"), body: admPageWaiting(e, { inModal: true }),
    footer: `<button type="button" data-action="close-modal" class="${btn("secondary")}">${t("Fermer")}</button>`,
  });
}
// Réaffichage à l'arrivée d'une page : rien ne rejoue son animation d'entrée (modale, tiroir, panneaux, déjà ouverts),
// la modale qui reste la même garde son défilement, et la barre de pages qui attendait cette page reprend le focus si
// personne ne l'a déplacé ailleurs entre-temps (pagerFocus, main.js).
const ADM_ENTER = ["animate-fade-in", "animate-sheet-in", "sm:animate-modal-in", "animate-drawer-in", "animate-pop-in"];
function admRerender() {
  const dlg = topDialog(), title = dlg ? (dlg.querySelector("#modal-title") || {}).textContent : null;
  const scroller = dlg && dlg.querySelector(".overflow-y-auto"), top = scroller ? scroller.scrollTop : 0;
  const a = document.activeElement, wait = pagerWait && (!a || a === document.body || !!(a.closest && a.closest("[data-pager]"))) ? pagerWait : null;
  render();
  root.querySelectorAll(ADM_ENTER.map((c) => `.${c.replace(":", "\\:")}`).join(",")).forEach((el) => el.classList.remove(...ADM_ENTER));
  // Ligne visée par l'adresse, arrivée avec sa page (Paiements) : mise en évidence (rowFlash, main.js).
  if (rowFlash && flashRow(rowFlash)) rowFlash = "";
  const now = topDialog(), body = now && now.querySelector(".overflow-y-auto");
  if (body && title !== null && (now.querySelector("#modal-title") || {}).textContent === title) body.scrollTop = top;
  if (wait) pagerFocus(wait.key, wait.dir);
  else pagerWait = null;
}
