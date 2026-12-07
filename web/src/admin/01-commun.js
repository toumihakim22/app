// Tableau de bord administrateur : pilotage des utilisateurs, campagnes, clips, paiements et réglages du site.
// Chaque action passe par l'API : les effets sont visibles immédiatement par les clippers et les agences.
// Rendu selon docs/design-system.md §6.4 (recettes et helpers de ui.js). Les helpers locaux sont préfixés « adm ».
// Pages hors navigation : fiche d'un utilisateur (#/admin/utilisateur/<id>, ITEM_PAGES dans main.js : « Utilisateurs »
// reste l'entrée courante) et « Mon compte » (#/admin/compte, ouverte par le menu du compte).
// Fiches d'examen (modales) : campagne (adm-camp) et clip (adm-clip), ouvertes sur place depuis chaque liste, ou par les
// adresses #/admin/campagnes/<id> et #/admin/moderation/<id> (liens des notifications, applyRouteItem dans main.js).
// Tout nom d'agence ou de clipper affiché ici mène à sa fiche (admUserLink).
// Langues : chaque texte affiché passe par t() (dictionnaires web/src/i18n/<langue>/admin.js), au moment du rendu. Les
// valeurs envoyées au serveur ou comparées (statuts, rôles, moyens de paiement, catégories, motifs de refus d'un clip)
// restent en français et ne sont traduites qu'à l'affichage ; les textes venus du serveur (journal d'activité, libellés
// des opérations, motifs) passent par tServer(). Mise en page en propriétés logiques (ms/me, start/end) pour l'arabe.
// Découpé en un fichier par partie dans web/src/admin/ (ordre des numéros) ; ce fichier-ci : fichier d'entrée de l'espace, liste de navigation, helpers locaux et liens vers les fiches.

// Libellés en français : main.js les traduit à l'affichage (t(n.label), t(n.short)).
const ADMIN_NAV = [
  { id: "apercu", label: "Vue d'ensemble", short: "Aperçu", icon: "home" },
  { id: "utilisateurs", label: "Utilisateurs", icon: "users" },
  { id: "campagnes", label: "Campagnes", icon: "target" },
  { id: "moderation", label: "Modération des clips", short: "Clips", icon: "shield" },
  { id: "retraits", label: "Paiements", icon: "wallet" },
  { id: "finances", label: "Finances", icon: "chart" },
  { id: "classement", label: "Classement", icon: "trophy" },
  { id: "messages", label: "Messages", icon: "message" },
  { id: "academie", label: "Académie", icon: "academy" },
  { id: "parametres", label: "Réglages du site", short: "Réglages", icon: "gear" },
];

const clippers = () => db.users.filter((u) => u.role === "clipper");
// Compteurs des clips, envoyés avec l'état (l'équipe ne reçoit plus tous les clips, voir « Clips de l'équipe, page par
// page » plus bas) : par statut, total, vues des clips validés, clips en attente sous le seuil de paiement (under).
const admClipCounts = () => db.clipCounts || { pending: 0, validated: 0, refused: 0, total: 0, views: 0, under: 0 };
// Clips d'une campagne (clipStats, envoyés avec l'état) : reçus, en attente, vues des clips validés.
const admClipStats = (c) => (c && c.clipStats) || { total: 0, pending: 0, views: 0 };
const pendingWithdrawals = () => db.transactions.filter((tx) => tx.type === "retrait" && tx.status === "En cours");
// Recharges à confirmer : celles annoncées (virement, Visa / Mastercard). Un paiement en ligne en cours (Chargily) se confirme seul.
const admOnlinePay = (tx) => tx.provider === "chargily";
const pendingRecharges = () => db.transactions.filter((tx) => tx.type === "recharge" && tx.status === "En cours" && !admOnlinePay(tx));
// Agences qui attendent une décision sur leur demande de badge de vérification.
const admPendingBadges = () => db.users.filter((u) => u.role === "agence" && u.verification === "pending");
// Recours des clippers (contestation d'un refus), du plus récent au plus ancien ; en attente : à examiner.
const admAppeals = () => db.appeals || [];
const admPendingAppeals = () => admAppeals().filter((a) => a.status === "En attente");
const admAppealOf = (p) => admAppeals().find((a) => a.publicationId === p.id) || null;
const adminBadge = (id) => ({
  moderation: admClipCounts().pending + admPendingAppeals().length, retraits: pendingWithdrawals().length + pendingRecharges().length,
  campagnes: db.campaigns.filter((c) => c.status === "En attente").length, utilisateurs: admPendingBadges().length,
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
// Gain de la plateforme en KPI : grand montant (comme bigMoney), signe « + » et vert, car l'argent entre chez ClipBoost.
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
const admCountLine = (n, total, one, many) =>
  `<p class="mt-4 text-small tabular-nums text-fg-subtle">${n === total ? plural(n, one, many) : t("{count} sur {total}", { count: plural(n, one, many), total: fmt(total) })}</p>`;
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
const admPubTable = (html, bp = "pub") => html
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
function admUserLink(u, cls = "", { inModal = false } = {}) {
  if (!u || !u.id || !userById(u.id)) return `<span class="min-w-0 truncate ${cls}">${esc(u && u.name ? u.name : t("Compte supprimé"))}</span>`;
  return `<a href="${admUserHref(u)}"${inModal ? ' data-action="close-modal"' : ""} title="${esc(t("Voir le profil de {name}", { name: u.name }))}" class="${HIT} inline-flex min-w-0 max-w-full items-center gap-1 rounded-sm underline-offset-2 transition-colors duration-150 hover:underline ${FOCUS} ${cls}"><span class="min-w-0 truncate">${bidi(u.name)}</span>${u.verified ? verifiedBadge("size-3.5") : ""}</a>`;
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
// Carte Visa / Mastercard d'une recharge : marque et 4 derniers chiffres, ajoutés au libellé par l'API (« … · Visa •••• 4242 »).
const admCardOf = (tx) => { const m = /(Visa|Mastercard)\s*•+\s*(\d{4})\s*$/.exec(String(tx.label || "")); return m ? { brand: m[1], last4: m[2] } : null; };
const admCardNumber = (card) => `<span class="whitespace-nowrap font-mono text-xs text-fg-muted" dir="ltr">••••${NB}${card.last4}</span>`;
// « Titre » entre guillemets (description des modales) : guillemets de la langue choisie.
const admQuoted = (title) => t("« {title} »", { title: bidi(title) });

// ---------- Clips de l'équipe, page par page (GET /api/admin/clips ; audit final, constat C3) ----------
// L'état (/api/state) n'envoie plus tous les clips à l'équipe : leurs compteurs (admClipCounts, admClipStats) et les seuls
// clips dont ses pages ont besoin d'emblée (recours, clips validés à risque élevé des retraits en cours, autres plateformes
// de leurs envois). Chaque liste (modération, vue d'ensemble, fiche d'un clipper, fiche d'une campagne) et chaque fiche
// d'un clip absent de db.publications demande sa page au serveur pendant le rendu : admClips(filtres) → entrée
// { url, data, error, loading } ; le rendu affiche le chargement, puis la page est réaffichée à son arrivée si le dernier
// rendu l'a utilisée (renderSeq, main.js). Les clips reçus (et les autres plateformes de leurs envois, related) rejoignent
// db.publications : fiches, modales de décision, plafond partagé d'un envoi (otherLinksPaid), « Aussi publié sur ».
// Après chaque action, refresh() (data.js) redemande les pages affichées avec l'état (admClipsToReload) et les adopte
// en même temps que lui (admClipsAdopt) : les autres pages gardées sont oubliées. Une erreur se réessaie au bout de
// 10 secondes au plus tôt, ou par « Réessayer ».
const admClipCache = new Map(); // adresse → entrée
const admClipShown = new Map(); // clé d'une liste par pages → adresse de la dernière page affichée
let admClipGen = 0; // incrémenté à chaque adoption : une réponse d'avant est ignorée

// Adresse d'une page : filtres dans un ordre fixe (même page, même adresse) ; ids triés.
function admClipUrl({ status, sort, user, campaign, ids, page } = {}) {
  const q = new URLSearchParams();
  if (status) q.set("status", status);
  if (sort && sort !== "recent") q.set("sort", sort);
  if (user) q.set("user", user);
  if (campaign) q.set("campaign", campaign);
  if (ids && ids.length) q.set("ids", [...new Set(ids)].sort().join(","));
  if (page) q.set("page", String(page));
  const query = q.toString();
  return `/api/admin/clips${query ? `?${query}` : ""}`;
}
// Clips d'une réponse ajoutés à db.publications (une copie plus récente remplace l'ancienne).
function admClipAdd(r) {
  const fresh = new Map([...(r.items || []), ...(r.related || [])].map((p) => [p.id, p]));
  if (fresh.size) db.publications = db.publications.filter((p) => !fresh.has(p.id)).concat([...fresh.values()]);
}
function admClipLoad(e) {
  const gen = admClipGen;
  e.loading = true;
  api("GET", e.url)
    .then((r) => { if (gen !== admClipGen) return; Object.assign(e, { data: r, error: "", failedAt: 0 }); admClipAdd(r); })
    .catch((err) => { if (gen !== admClipGen) return; Object.assign(e, { error: err.message || t("Une erreur est survenue, réessayez."), failedAt: Date.now() }); })
    .then(() => {
      if (gen !== admClipGen) return;
      e.loading = false;
      if (e.seq === renderSeq && state.route.area === "admin") admRerender();
    });
}
// Page de clips pour ces filtres (voir plus haut), demandée au serveur si elle n'est pas encore là.
function admClips(params) {
  const url = admClipUrl(params);
  let e = admClipCache.get(url);
  if (!e) admClipCache.set(url, (e = { url, data: null, error: "", loading: false, failedAt: 0, seq: 0 }));
  e.seq = renderSeq;
  if (!e.data && !e.loading && (!e.failedAt || Date.now() - e.failedAt > 10_000)) admClipLoad(e);
  return e;
}
// « Réessayer » d'une page en erreur.
function admClipRetry(url) {
  const e = admClipCache.get(url);
  if (e && !e.loading) { e.failedAt = 0; admClipLoad(e); }
  render();
}
// Clips des modales ouvertes (fiche, validation, refus, relevé, propriété), du dessus jusqu'à la première.
const ADM_CLIP_MODALS = ["adm-clip", "adm-validate", "adm-ownership", "reject", "views"];
function admModalChain() {
  const list = [];
  for (let m = state.modal; m; m = m.back) list.push(m);
  return list;
}
// Pages à redemander avec l'état : celles du dernier rendu, les clips des modales ouvertes et les premiers clips des
// fiches de campagne ouvertes (même sous une autre fiche).
function admClipsToReload() {
  const urls = [...admClipCache.values()].filter((e) => e.seq === renderSeq).map((e) => e.url);
  const chain = admModalChain(), ids = chain.filter((m) => ADM_CLIP_MODALS.includes(m.type) && m.id).map((m) => m.id);
  if (ids.length) urls.push(admClipUrl({ ids }));
  chain.filter((m) => m.type === "adm-camp" && m.id).forEach((m) => urls.push(admClipUrl({ campaign: m.id })));
  return [...new Set(urls)];
}
// Pages reçues avec l'état (refresh) : elles remplacent toutes les pages gardées ; null : échec, redemandée à l'affichage.
function admClipsAdopt(urls, results) {
  admClipGen++;
  admClipCache.clear();
  urls.forEach((url, i) => {
    const r = results[i];
    if (!r) return;
    admClipCache.set(url, { url, data: r, error: "", loading: false, failedAt: 0, seq: renderSeq });
    admClipAdd(r);
  });
}
// Déconnexion, autre rôle : plus aucune page gardée.
function admClipsReset() {
  admClipGen++;
  admClipCache.clear();
  admClipShown.clear();
}
// Page de la liste `key` (« nom:filtres », comme paged) à afficher : celle demandée (pageOf) une fois arrivée ; avant, la
// dernière page affichée de la même liste (aucune pour une liste qui s'ouvre ou change de filtres). → { e, d }
// (e : entrée de la page demandée ; d : réponse affichée, ou null).
function admClipView(key, params) {
  const e = admClips({ ...params, page: pageOf(key) });
  if (e.data) { admClipShown.set(key, e.url); return { e, d: e.data }; }
  const prev = admClipCache.get(admClipShown.get(key) || "");
  return { e, d: prev && prev.data ? prev.data : null };
}
// Page pas encore là : chargement, ou erreur avec « Réessayer ». inModal : dans une fiche (texte simple, état vide sans carte).
function admClipWaiting(e, { inModal = false } = {}) {
  if (e.error && !e.loading) {
    const retry = `<button type="button" data-action="adm-clips-retry" data-value="${esc(e.url)}" class="${btn("secondary")}">${t("Réessayer")}</button>`;
    return emptyState("alert", t("Clips indisponibles"), esc(tServer(e.error)), retry, inModal ? { inCard: true } : undefined);
  }
  const msg = `<p class="text-small text-fg-muted" role="status">${t("Chargement des clips…")}</p>`;
  return inModal ? `<div class="mt-3">${msg}</div>` : card(msg);
}
// Liste de clips par pages : draw(clips de la page) dessine la page affichée, suivie de sa barre de pages ; empty : état
// vide (aucun clip pour ces filtres). Une autre page demandée : la page affichée reste, barre « Mise à jour… » ; en
// erreur, une alerte avec « Réessayer » sous la barre.
function admClipList(key, params, draw, empty) {
  const { e, d } = admClipView(key, params);
  if (!d) return admClipWaiting(e);
  if (!d.total) return empty;
  const failed = !e.data && !e.loading && e.error
    ? `<div class="mt-3">${alertBox("warning", `${esc(tServer(e.error))} <button type="button" data-action="adm-clips-retry" data-value="${esc(e.url)}" class="${btn("link")}">${t("Réessayer")}</button>`)}</div>` : "";
  return `${draw(d.items)}${pagerNav(key, d.page, d.total, d.items.length, !e.data && e.loading)}${failed}`;
}
// Fiche d'un clip absent de db.publications (ouverte par une adresse, ou après un rechargement) : demandé au serveur par
// son identifiant ; fiche d'attente pendant le chargement ou en erreur. "" quand le serveur a répondu sans lui (supprimé).
function admClipFetch(id) {
  const e = admClips({ ids: [id] });
  if (e.data) return "";
  return modalShell({
    title: t("Fiche d'examen du clip"), body: admClipWaiting(e, { inModal: true }),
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
  const now = topDialog(), body = now && now.querySelector(".overflow-y-auto");
  if (body && title !== null && (now.querySelector("#modal-title") || {}).textContent === title) body.scrollTop = top;
  if (wait) pagerFocus(wait.key, wait.dir);
  else pagerWait = null;
}
