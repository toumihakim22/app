// Espace Admin (14/16) : tableau de bord financier (#/admin/finances).
// Les fichiers de web/src/admin/ sont collés dans l'ordre de leur numéro par web/build.mjs (même portée).
// Données : GET /api/admin/finance (lib/server/services/finance.ts), chargées à l'affichage de la page et gardées 30 s
// pour les mêmes filtres ; elles ne font pas partie de /api/state. Définitions des indicateurs : lib/server/ledger.ts.
// Argent détenu aujourd'hui (soldes), mouvements de la période (registre), contrôle de cohérence, détail des opérations
// (pages, export CSV) et écritures de l'équipe (frais d'un prestataire de paiement, correction du crédit d'une agence).

// ---------- Filtres et chargement ----------

// Filtres de la page, gardés pendant la session : période (préréglages ou dates choisies, jours UTC), groupe, page.
const admFinState = () => (state.adm.fin ||= { period: "30j", from: "", to: "", group: "", page: 0 });
const ADM_FIN_PERIODS = [["30j", "30 jours"], ["mois", "Ce mois-ci"], ["mois-1", "Mois dernier"], ["annee", "Cette année"], ["tout", "Depuis l'ouverture"], ["perso", "Dates…"]];
// Groupes de mouvements (LEDGER_GROUPS du serveur).
const ADM_FIN_GROUPS = [["", "Tous les mouvements"], ["recharges", "Recharges"], ["budgets", "Budgets de campagne"], ["gains", "Gains des clips"], ["commissions", "Commissions"],
  ["primes", "Primes et parrainage"], ["retraits", "Retraits"], ["prestataires", "Frais de prestataires"], ["corrections", "Corrections et reprises"]];
// Sortes de mouvements (LEDGER_LABELS du serveur), dans la langue choisie à l'affichage.
const ADM_FIN_KINDS = {
  recharge: "Recharge", financement: "Financement de campagne", complement: "Ajout de budget", remboursement: "Remboursement de fin de campagne",
  gain: "Gain d'un clip", commission: "Commission", gain_interne: "Gain d'un clip (campagne {brand})", prime: "Prime du classement", parrainage: "Prime de parrainage",
  retrait: "Retrait versé", frais_retrait: "Frais de retrait", frais_prestataire: "Frais de prestataire de paiement", correction: "Correction", ouverture: "Reprise à l'ouverture",
};

// Jours « AAAA-MM-JJ » (UTC, comme le serveur) de la période choisie ; "" : sans borne.
function admFinRange(f) {
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10), today = iso(Date.now()), [y, m] = today.split("-").map(Number);
  if (f.period === "mois") return [`${today.slice(0, 7)}-01`, today];
  if (f.period === "mois-1") return [iso(Date.UTC(y, m - 2, 1)), iso(Date.UTC(y, m - 1, 0))];
  if (f.period === "annee") return [`${y}-01-01`, today];
  if (f.period === "tout") return ["", ""];
  if (f.period === "perso") return [f.from || "", f.to || ""];
  return [iso(Date.now() - 29 * 86_400_000), today];
}
function admFinQuery({ page = true } = {}) {
  const f = admFinState(), [from, to] = admFinRange(f), q = new URLSearchParams();
  if (from) q.set("from", from);
  if (to) q.set("to", to);
  if (f.group) q.set("group", f.group);
  if (page && f.page) q.set("page", String(f.page));
  return q.toString();
}
// Dernière réponse : clé des filtres, date, données ou erreur. Une erreur n'est pas redemandée à chaque affichage.
const admFin = { key: null, at: 0, data: null, error: "", loading: false };
function admFinLoad(force = false) {
  const key = admFinQuery();
  if (!force && admFin.key === key && (admFin.loading || Date.now() - admFin.at < 30_000)) return admFin;
  Object.assign(admFin, { key, loading: true });
  api("GET", `/api/admin/finance${key ? `?${key}` : ""}`)
    .then((r) => { if (admFin.key === key) Object.assign(admFin, { data: r, error: "" }); })
    .catch((e) => { if (admFin.key === key) admFin.error = e.message || ""; })
    .then(() => {
      if (admFin.key !== key) return;
      Object.assign(admFin, { at: Date.now(), loading: false });
      if (state.route.area === "admin" && state.route.view === "finances") render();
    });
  return admFin;
}

// ---------- Rendu ----------

const admFinFlow = (f) => f || { amount: 0, count: 0 };
// Ligne d'un tableau d'indicateurs : libellé et précision, montant ; strong : total.
const admFinRows = (rows) => `<dl class="mt-4 grid gap-0 text-sm">${rows.map(([label, sub, value, strong]) => `<div class="flex items-baseline justify-between gap-4 py-2.5 ${strong ? "mt-1 border-t border-line-strong font-semibold text-fg" : "border-t border-line first:border-t-0 text-fg-muted"}">
    <dt class="min-w-0"><span class="${strong ? "" : "text-fg"}">${label}</span>${sub ? `<span class="mt-0.5 block text-xs font-normal text-fg-subtle">${sub}</span>` : ""}</dt><dd class="shrink-0 text-end tabular-nums">${value}</dd></div>`).join("")}</dl>`;
const admFinNa = () => `<span class="text-small font-normal text-fg-subtle">${t("Non applicable")}</span>`;
const admFinCount = (f, one, many) => (f.count ? plural(f.count, one, many) : "");

// Compte d'un mouvement : extérieur (banque, paiement), la plateforme, le crédit d'une agence, la réserve d'une campagne ou
// les gains d'un clipper (nom isolé, lien vers sa fiche, qui demande le compte au serveur s'il n'est pas dans db.users).
// Tronqué à la largeur disponible, texte entier au survol.
const ADM_FIN_ACC = "inline-block min-w-0 max-w-full truncate align-bottom";
function admFinAccount(a) {
  const plain = (text, full) => `<span class="${ADM_FIN_ACC}" title="${esc(full)}">${text}</span>`;
  if (a.type === "externe") return plain(esc(t("Extérieur (banque, paiement)")), t("Extérieur (banque, paiement)"));
  if (a.type === "clipboost") return plain(esc(BRAND), BRAND);
  if (a.type === "campagne") {
    const title = a.name ? bidi(a.name) : esc(t("campagne supprimée")), full = t("Campagne « {title} »", { title: a.name || t("campagne supprimée") });
    return a.name && campaignById(a.id)
      ? `<button type="button" data-action="adm-camp" data-id="${esc(a.id)}" title="${esc(full)}" class="${ADM_FIN_ACC} rounded-sm text-start font-medium text-fg underline-offset-2 hover:underline ${FOCUS}">${t("Campagne « {title} »", { title })}</button>`
      : plain(t("Campagne « {title} »", { title }), full);
  }
  const name = a.name ? bidi(a.name) : esc(t("Compte supprimé")), key = a.type === "agence" ? "Crédit de {name}" : "Gains de {name}";
  const text = t(key, { name }), full = t(key, { name: a.name || t("Compte supprimé") });
  // Fiche du compte : avec le domaine Utilisateurs (lib/server/team.ts), sinon le texte seul.
  return a.name && admCan("comptes")
    ? `<a href="#/admin/utilisateur/${encodeURIComponent(a.id)}" title="${esc(full)}" class="${ADM_FIN_ACC} rounded-sm underline-offset-2 hover:underline ${FOCUS}">${text}</a>`
    : plain(text, full);
}

// Anomalie du contrôle de cohérence : texte dans la langue choisie (code et valeurs du serveur), gravité, lien.
const ADM_FIN_SEVERITY = { critique: ["Critique", "danger"], attention: ["À vérifier", "warning"], info: ["Info", "info"] };
const ADM_FIN_STATS = { commissions: "commissions {brand}", prizes: "primes du classement", referrals: "primes de parrainage", internal: "campagnes {brand}" };
function admFinAnomalyText(a) {
  const p = a.params || {}, name = p.name ? bidi(p.name) : "", title = p.title ? bidi(p.title) : "";
  const D = (k) => da(p[k] || 0);
  switch (a.code) {
    case "agency_credit": return t("Crédit de {name} : {recorded} enregistrés, {ledger} au registre (écart de {diff}).", { name, recorded: D("recorded"), ledger: D("ledger"), diff: D("diff") });
    case "agency_negative": return t("Crédit de {name} négatif : {recorded}.", { name, recorded: D("recorded") });
    case "campaign_spent": return t("Campagne « {title} » : {spent} consommés, {gains} de gains versés (écart de {diff}).", { title, spent: D("spent"), gains: D("gains"), diff: D("diff") });
    case "campaign_reserve": return t("Campagne « {title} » : réserve attendue de {expected}, {ledger} au registre (écart de {diff}).", { title, expected: D("expected"), ledger: D("ledger"), diff: D("diff") });
    case "campaign_overspent": return t("Campagne « {title} » : réserve négative au registre ({ledger}).", { title, ledger: D("ledger") });
    case "campaign_closed_balance": return t("Campagne « {title} » close : {ledger} restent dans sa réserve.", { title, ledger: D("ledger") });
    case "campaign_unfunded": return t("Campagne « {title} » en ligne sans budget prélevé.", { title });
    case "clipper_balance": return t("Gains de {name} : {expected} attendus, {ledger} au registre (écart de {diff}).", { name, expected: D("expected"), ledger: D("ledger"), diff: D("diff") });
    case "clipper_overdrawn": return t("Gains de {name} : retraits demandés au-delà du solde ({amount}).", { name, amount: D("amount") });
    case "unrecorded": return t("Opération {ref} ({type}, {amount}) validée sans mouvement au registre.", { ref: code(p.ref || ""), type: esc(t(p.type === "gain" ? "Gain" : p.type === "retrait" ? "Retrait" : "Recharge")), amount: D("amount") });
    case "statistics": return t("Vue d'ensemble, {what} : {statistics} affichés, {ledger} au registre (écart de {diff}).", { what: esc(t(ADM_FIN_STATS[p.what] || p.what)), statistics: D("statistics"), ledger: D("ledger"), diff: D("diff") });
    case "stale_recharges": return t("Recharges annoncées en attente depuis plus de {days} jours : {count} ({amount}).", { days: fmt(p.days), count: fmt(p.count), amount: D("amount") });
    case "stale_withdrawals": return t("Retraits à virer depuis plus de {days} jours : {count} ({amount}).", { days: fmt(p.days), count: fmt(p.count), amount: D("amount") });
    case "opening": return t("Ouverture du registre : {amount} repris sans origine connue ({count}), une seule fois. Détail dans « Corrections et reprises ».", { amount: D("amount"), count: plural(p.count, "mouvement", "mouvements") });
    default: return esc(a.code);
  }
}
function admFinAnomalies(d) {
  const list = d.anomalies || [], serious = list.filter((a) => a.severity !== "info");
  const checked = t("Contrôlé à {time} (UTC).", { time: `<span dir="ltr">${new Date(d.checkedAt).toISOString().slice(11, 16)}</span>` });
  const items = list.map((a) => {
    const [label, tone] = ADM_FIN_SEVERITY[a.severity] || ADM_FIN_SEVERITY.info;
    const go = a.link ? `<a href="${esc(a.link)}" class="${btn("link")} shrink-0 text-small">${t("Voir")}</a>` : "";
    return `<li class="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:gap-3"><span class="shrink-0">${badge(esc(t(label)), tone, { dot: true })}</span><p class="min-w-0 flex-1 text-small text-fg">${admFinAnomalyText(a)}</p>${go}</li>`;
  }).join("");
  const head = cardHeader(t("Contrôle de cohérence"), `${t("Registre comparé au crédit des agences, aux réserves des campagnes, aux gains des clippers, aux opérations validées et à la vue d'ensemble.")} ${checked}`);
  const summary = serious.length
    ? alertBox(serious.some((a) => a.severity === "critique") ? "danger" : "warning", t("{count} à examiner : un écart ne se corrige jamais en modifiant un solde, mais par une écriture motivée.", { count: plural(serious.length, "anomalie", "anomalies") }))
    : alertBox("success", t("Tout concorde : registre, soldes enregistrés et statistiques."));
  return card(`${head}<div class="mt-4">${summary}</div>${items ? `<ul class="mt-4 divide-y divide-line">${items}</ul>` : ""}`);
}

// Argent détenu aujourd'hui : ne dépend pas de la période.
function admFinHoldings(i) {
  const k = (label, value, sub) => kpi({ label, value: bigMoney(value), sub });
  return `<section class="mt-8" aria-label="${esc(t("Argent détenu aujourd'hui"))}">
    ${admSectionTitle(t("Argent détenu aujourd'hui"))}
    <p class="mt-1 text-small text-fg-muted">${t("Fonds des clients : l'argent des agences et des clippers que {brand} garde pour eux. Il ne dépend pas de la période choisie et n'est jamais un revenu.")}</p>
    <div class="mt-3 grid grid-cols-2 gap-3 sm:gap-4 lg:gap-5 xl:grid-cols-4">
      ${k(t("Crédit des agences"), i.agencyCredit, t("prépayé, pas encore engagé"))}
      ${k(t("Budget campagne disponible"), i.budgetAvailable, t("réservé dans les campagnes, commission non gagnée comprise"))}
      ${k(t("Gains clipper en attente"), i.clipperPending, t("en rétention, pas encore retirables"))}
      ${k(t("Gains clipper validés"), i.clipperValidated, t("retirables par les clippers"))}
      ${k(t("Retraits en cours"), i.withdrawalsPending.amount, i.withdrawalsPending.count ? plural(i.withdrawalsPending.count, "demande à virer", "demandes à virer") : t("aucune demande à virer"))}
      ${k(t("Total des fonds des clients"), i.clientFunds, t("à dépenser ou à reverser"))}
      ${k(t("Recharges annoncées"), i.rechargesPending.amount, i.rechargesPending.count ? t("{count}, pas encore dans le total", { count: plural(i.rechargesPending.count, "recharge à confirmer", "recharges à confirmer") }) : t("aucune à confirmer"))}
    </div></section>`;
}

// Mouvements de la période : argent des clients, revenus et coûts de la plateforme, marges estimées.
function admFinPeriod(i) {
  const m = (f) => money(admFinFlow(f).amount), online = admFinFlow(i.onlineRecharges);
  const clients = admFinRows([
    [t("Total des recharges"), [admFinCount(i.recharges, "recharge validée", "recharges validées"), online.count ? t("dont {amount} payés en ligne", { amount: da(online.amount) }) : ""].filter(Boolean).join(" · "), m(i.recharges)],
    [t("Budget campagne réservé"), t("prélevé sur le crédit des agences, commission comprise"), m(i.budgetReserved)],
    [t("Budget campagne dépensé"), t("gains des clips des campagnes d'agences"), m(i.budgetSpent)],
    [t("Budget rendu aux agences"), t("fins de campagne"), m(i.budgetRefunded)],
    [t("Gains clipper payés"), [admFinCount(i.clipperPaid, "retrait versé", "retraits versés"), t("frais de retrait compris")].filter(Boolean).join(" · "), m(i.clipperPaid)],
    [t("Retraits refusés"), t("demandés dans la période, restés dans les gains"), m(i.withdrawalsRefused)],
    [t("Corrections du crédit des agences"), t("écritures de l'équipe"), m(i.corrections)],
  ]);
  const revenue = admFinRows([
    [t("Commissions de campagne"), t("gagnées sur le budget consommé"), m(i.commissions)],
    [t("Frais de retrait collectés"), t("retraits instantanés"), m(i.withdrawalFees)],
    [t("Revenus d'abonnement"), t("aucun abonnement dans l'application"), admFinNa()],
    [t("Revenus de campagnes mises en avant"), i.featuredCampaigns ? t("{count} gratuitement", { count: plural(i.featuredCampaigns, "campagne mise en avant", "campagnes mises en avant") }) : t("mise en avant gratuite"), admFinNa()],
    [t("Total des revenus"), "", money(i.revenue), true],
  ]);
  const costs = admFinRows([
    [t("Coûts des primes"), t("classement hebdomadaire"), m(i.prizes)],
    [t("Coûts du parrainage"), "", m(i.referrals)],
    [t("Coûts des campagnes internes"), t("gains des campagnes {brand}"), m(i.internal)],
    [t("Frais prestataires de paiement"), t("saisis par l'équipe d'après les relevés"), m(i.providerFees)],
    [t("Total des coûts"), "", money(i.platformCosts + admFinFlow(i.providerFees).amount), true],
  ]);
  const margin = (n) => (n > 0 ? admIncome(n) : bigMoney(n));
  return `<section class="mt-8" aria-label="${esc(t("Mouvements de la période"))}">
    ${admSectionTitle(t("Mouvements de la période"))}
    <div class="mt-3 grid gap-4 lg:gap-5 xl:grid-cols-3">
      ${card(cardHeader(t("Argent des clients"), t("Ce qui entre, est engagé, dépensé, rendu ou versé.")) + clients)}
      ${card(cardHeader(t("Revenus de {brand}"), t("Seul argent gagné par {brand}.")) + revenue)}
      ${card(cardHeader(t("Coûts de {brand}"), t("Ce que {brand} paie lui-même.")) + costs)}
    </div>
    <div class="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:gap-5">
      ${kpi({ label: t("Marge brute estimée"), value: margin(i.grossMargin), sub: t("revenus moins frais des prestataires de paiement") })}
      ${kpi({ label: t("Marge nette estimée"), value: margin(i.netMargin), sub: t("marge brute moins primes, parrainage et campagnes internes ; hors charges de l'entreprise, impôts et taxes") })}
    </div></section>`;
}

// Détail des opérations : mouvements du registre, du plus récent au plus ancien, 50 par page.
function admFinEntries(d) {
  const { rows, total, page, pageSize } = d.entries;
  const iso = (e) => new Date(e.occurredAt).toISOString();
  const when = (e) => `${date(iso(e))} · <span dir="ltr">${iso(e).slice(11, 16)}</span>`;
  const what = (e) => `<span class="font-medium text-fg">${esc(t(ADM_FIN_KINDS[e.kind] || e.kind))}</span>${e.note ? `<span class="${TBL.tdSub} whitespace-normal break-words" dir="auto">${esc(tServer(e.note))}</span>` : ""}`;
  const arrow = icon("chevronRight", "size-3.5 shrink-0 text-fg-subtle rtl:-scale-x-100");
  // Liste (mobile) : les deux comptes à la suite ; tableau : un compte par ligne, dans une colonne de largeur fixe.
  const route = (e) => `<span class="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">${admFinAccount(e.from)}${arrow}${admFinAccount(e.to)}</span>`;
  const routeCell = (e) => `<div class="grid w-56 gap-0.5 2xl:w-64">${admFinAccount(e.from)}<span class="flex min-w-0 items-center gap-1">${arrow}${admFinAccount(e.to)}</span></div>`;
  const by = (e) => (e.actor ? bidi(e.actor) : esc(t("Automatique")));
  const trs = rows.map((e) => `<tr class="${TBL.tr}">
      <td class="${TBL.td} whitespace-nowrap text-small text-fg-muted">${date(iso(e))}<span class="${TBL.tdSub}"><span dir="ltr">${iso(e).slice(11, 16)}</span></span></td>
      <td class="${ADM_TD_MAIN} whitespace-normal">${what(e)}</td>
      <td class="${TBL.td} text-small">${routeCell(e)}</td>
      <td class="${TBL.td} ${TBL.tdNum}">${money(e.amount)}</td>
      <td class="${TBL.td} whitespace-nowrap text-small">${e.ref ? code(e.ref) : `<span class="text-fg-subtle">—</span>`}</td>
      <td class="${TBL.td} whitespace-nowrap text-small text-fg-muted">${by(e)}</td></tr>`).join("");
  const lis = rows.map((e) => `<li class="${TBL.item}">
      <div class="flex items-start justify-between gap-3"><p class="min-w-0 text-sm">${what(e)}</p>${money(e.amount, { cls: "font-medium" })}</div>
      <p class="text-small text-fg-muted">${route(e)}</p>
      <p class="text-xs text-fg-subtle">${when(e)}${e.ref ? ` · ${code(e.ref)}` : ""} · ${by(e)}</p></li>`).join("");
  const table = rows.length
    ? admTable("xl", `<th scope="col" class="${TBL.th}">${t("Date (UTC)")}</th><th scope="col" class="${TBL.th}">${t("Mouvement")}</th><th scope="col" class="${TBL.th}">${t("De → Vers")}</th><th scope="col" class="${TBL.th} ${TBL.thNum}">${t("Montant")}</th><th scope="col" class="${TBL.th}">${t("Référence")}</th><th scope="col" class="${TBL.th}">${t("Par")}</th>`, trs, lis)
    : emptyState("chart", t("Aucun mouvement"), t("Aucun mouvement d'argent sur cette période avec ces filtres."));
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const pager = total > pageSize ? `<div class="mt-3 flex flex-wrap items-center justify-between gap-3">
      <p class="text-small tabular-nums text-fg-subtle">${t("{first} à {last} sur {total}", { first: fmt(page * pageSize + 1), last: fmt(Math.min(total, (page + 1) * pageSize)), total: fmt(total) })}</p>
      <div class="flex gap-2"><button type="button" data-action="adm-fin-page" data-value="${page - 1}" class="${btn("secondary", "sm")}"${page <= 0 ? " disabled" : ""}>${icon("chevronRight", "size-4 rotate-180 rtl:rotate-0")}${t("Précédents")}</button>
        <button type="button" data-action="adm-fin-page" data-value="${page + 1}" class="${btn("secondary", "sm")}"${page >= pages - 1 ? " disabled" : ""}>${t("Suivants")}${icon("chevronRight", "size-4 rtl:-scale-x-100")}</button></div></div>`
    : total ? `<p class="mt-3 text-small tabular-nums text-fg-subtle">${plural(total, "mouvement", "mouvements")}</p>` : "";
  return `<section class="mt-8" aria-label="${esc(t("Détail des opérations"))}">
    ${admSectionTitle(t("Détail des opérations"))}
    <p class="mt-1 text-small text-fg-muted">${t("Chaque mouvement d'argent, une seule fois, avec sa transaction et son auteur. Rien n'y est jamais modifié ni effacé.")}</p>
    <div class="mt-3">${table}</div>${pager}</section>`;
}

function aFinances() {
  const f = admFinState(), fin = admFinLoad(), d = fin.data, [from, to] = admFinRange(f);
  const actions = `<button type="button" data-action="adm-fin-entry" class="${btn("secondary")}">${icon("plus")}${t("Nouvelle écriture")}</button>
    <button type="button" data-action="adm-fin-export" class="${btn("secondary")}">${icon("download")}${t("Exporter en CSV")}</button>`;
  const groupSelect = `<label class="relative block w-full sm:w-64"><span class="sr-only">${esc(t("Type d'opération"))}</span><select data-input="adm-fin-group" class="${selectCls}">${ADM_FIN_GROUPS.map(([v, l]) => `<option value="${esc(v)}"${v === f.group ? " selected" : ""}>${esc(t(l))}</option>`).join("")}</select>${CHEVRON}</label>`;
  const custom = f.period === "perso" ? `<form data-form="adm-fin-dates" novalidate class="mt-3 flex flex-wrap items-end gap-3">
      ${field(t("Du"), `<input type="date" name="from" value="${esc(f.from)}" class="${inputCls} tabular-nums" dir="ltr" max="9999-12-31"/>`)}
      ${field(t("Au"), `<input type="date" name="to" value="${esc(f.to)}" class="${inputCls} tabular-nums" dir="ltr" max="9999-12-31"/>`)}
      <button type="submit" class="${btn("secondary")}">${t("Appliquer")}</button></form>` : "";
  const span = from || to
    ? t("Période : {from} au {to} (jours UTC).", { from: from ? date(from) : t("l'ouverture"), to: to ? date(to) : t("aujourd'hui") })
    : t("Période : depuis l'ouverture du registre{date}.", { date: d && d.openedAt ? ` (${date(new Date(d.openedAt).toISOString())})` : "" });
  const filters = `<div class="mt-6 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
      ${segmented("adm-fin-period", f.period, ADM_FIN_PERIODS.map(([v, l]) => [v, t(l)]), t("Période"), { scroll: true })}${groupSelect}</div>
    ${custom}
    <p class="mt-3 flex flex-wrap items-center gap-2 text-small text-fg-muted">${span}${fin.loading && d ? `<span class="inline-flex items-center gap-1 text-fg-subtle">${icon("refresh", "size-3.5 animate-spin")}${t("Mise à jour…")}</span>` : ""}</p>`;
  let body;
  if (!d && fin.error) body = `<div class="mt-6">${emptyState("alert", t("Tableau de bord indisponible"), esc(tServer(fin.error)), `<button type="button" data-action="adm-fin-retry" class="${btn("secondary")}">${t("Réessayer")}</button>`)}</div>`;
  else if (!d) body = `<div class="mt-6">${card(`<p class="text-small text-fg-muted" role="status">${t("Chargement du tableau de bord…")}</p>`)}</div>`;
  else {
    const i = d.indicators;
    body = `${fin.error ? `<div class="mt-6">${alertBox("warning", `${esc(tServer(fin.error))} <button type="button" data-action="adm-fin-retry" class="${btn("link")}">${t("Réessayer")}</button>`)}</div>` : ""}
      <div class="mt-6">${admFinAnomalies(d)}</div>
      ${admFinHoldings(i)}${admFinPeriod(i)}${admFinEntries(d)}`;
  }
  return `${pageHeader(t("Finances"), t("Argent des agences et des clippers, revenus et coûts de {brand}, d'après le registre des mouvements d'argent."), actions)}
    ${filters}<div${fin.loading ? ' aria-busy="true"' : ""}>${body}</div>`;
}

// ---------- Écriture de l'équipe ----------

// Frais d'un prestataire de paiement (relevé de Chargily ou de la banque) ou correction du crédit d'une agence : montant
// et motif obligatoires, enregistrés au registre avec le nom de l'auteur, jamais modifiés ni effacés.
function admFinEntryModal(m) {
  const kind = m.kind === "correction" ? "correction" : "frais_prestataire", today = new Date().toISOString().slice(0, 10);
  const agencies = db.users.filter((u) => u.role === "agence").sort((a, b) => a.name.localeCompare(b.name));
  const sel = (name, options, value = "") => `<span class="relative block"><select name="${name}" class="${selectCls}">${options.map(([v, l]) => `<option value="${esc(v)}"${v === value ? " selected" : ""}>${l}</option>`).join("")}</select>${CHEVRON}</span>`;
  const specific = kind === "correction"
    ? `${field(t("Agence"), sel("agencyId", [["", esc(t("Choisir une agence"))], ...agencies.map((u) => [u.id, bidi(u.name)])], m.agencyId || ""))}
      ${field(t("Sens"), sel("direction", [["credit", esc(t("Ajouter au crédit"))], ["debit", esc(t("Retirer du crédit"))]]), t("Le crédit d'une agence ne peut jamais devenir négatif."))}`
    : field(`${t("Date du relevé")} ${OPTIONAL}`, `<input type="date" name="date" max="${today}" class="${inputCls} tabular-nums" dir="ltr"/>`, t("Aujourd'hui si vide ; jamais dans le futur."));
  return modalShell({
    title: t("Nouvelle écriture"), form: "adm-fin-entry",
    description: t("Enregistrée au registre avec votre nom, jamais modifiée ni effacée : une erreur se corrige par une écriture inverse."),
    body: `<div class="grid gap-4">
        ${segmented("adm-fin-kind", kind, [["frais_prestataire", t("Frais de prestataire")], ["correction", t("Correction de crédit")]], t("Type d'écriture"))}
        <p class="text-small text-fg-muted">${kind === "correction"
          ? t("Quand le crédit enregistré ne correspond pas à l'argent reçu ou rendu (virement reçu sans recharge annoncée, crédit remboursé par virement…). L'agence est prévenue.")
          : t("Frais payés par {brand} à Chargily ou à la banque, d'après leurs relevés : ils réduisent la marge brute. Aucun solde de client ne change.")}</p>
        ${specific}
        ${field(t("Montant"), unitInput('name="amount" required', t("DA")))}
        ${field(t("Motif"), `<textarea name="note" rows="3" maxlength="300" required class="${textareaCls}" placeholder="${esc(kind === "correction" ? t("Ex. : virement du 28/11 reçu sans recharge annoncée") : t("Ex. : relevé Chargily de novembre"))}"></textarea>`, t("Obligatoire : 3 à 300 caractères."))}
      </div>`,
    footer: `<button type="button" data-action="close-modal" class="${btn("ghost")}">${t("Annuler")}</button><button type="submit" class="${btn("primary")}">${icon("check")}${t("Enregistrer l'écriture")}</button>`,
  });
}

// ---------- Actions et formulaires (appelés par 13-actions.js et main.js) ----------

function admFinanceAction(action, el) {
  const f = admFinState(), v = el.dataset.value;
  switch (action) {
    case "adm-fin-period": f.period = ADM_FIN_PERIODS.some(([p]) => p === v) ? v : "30j"; f.page = 0; return render();
    case "adm-fin-page": f.page = Math.max(0, Number(v) || 0); return render();
    case "adm-fin-retry": admFinLoad(true); return render();
    case "adm-fin-entry": state.modal = { type: "adm-fin-entry", kind: "frais_prestataire" }; return render();
    case "adm-fin-kind": if (state.modal && state.modal.type === "adm-fin-entry") { state.modal.kind = v === "correction" ? "correction" : "frais_prestataire"; render(); } return;
    case "adm-fin-export": {
      const q = admFinQuery({ page: false });
      return downloadFile(`/api/admin/finance/export${q ? `?${q}` : ""}`, "registre.csv").then((ok) => { if (ok) toast(t("Export CSV téléchargé")); });
    }
  }
  return false;
}

function admFinanceSubmit(form, data) {
  if (form === "adm-fin-dates") {
    const from = String(data.from || ""), to = String(data.to || "");
    if (from && to && from > to) return admInvalid(form, "to", t("La date de fin doit suivre la date de début."));
    Object.assign(admFinState(), { from, to, page: 0 });
    return render();
  }
  if (form !== "adm-fin-entry") return;
  const m = state.modal || {}, kind = m.kind === "correction" ? "correction" : "frais_prestataire";
  const amount = admParse(data.amount), note = String(data.note || "").trim();
  if (kind === "correction" && !data.agencyId) return admInvalid(form, "agencyId", t("Choisissez l'agence."));
  if (!Number.isInteger(amount) || amount < 1) return admInvalid(form, "amount", t("Indiquez un montant en DA (nombre entier)."));
  if (note.length < 3) return admInvalid(form, "note", t("Indiquez le motif (3 caractères minimum)."));
  const body = kind === "correction"
    ? { kind, agencyId: String(data.agencyId), direction: data.direction === "debit" ? "debit" : "credit", amount, note }
    : { kind, amount, note, ...(data.date ? { date: String(data.date) } : {}) };
  return act("POST", "/api/admin/finance/entries", body, t("Écriture enregistrée au registre"), () => { state.modal = null; admFin.at = 0; });
}

// Liste déroulante du groupe de mouvements (main.js : champs data-input de l'espace).
function handleAdminInput(k, el) {
  if (k === "adm-fin-group") {
    Object.assign(admFinState(), { group: ADM_FIN_GROUPS.some(([g]) => g === el.value) ? el.value : "", page: 0 });
    render();
  }
}
