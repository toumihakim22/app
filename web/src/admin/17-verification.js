// Espace Admin (17/17) : vérification des clippers (#/admin/verification, domaine des comptes).
// Les fichiers de web/src/admin/ sont collés dans l'ordre de leur numéro par web/build.mjs (même portée).
// Chaque clipper travaille dès son inscription (campagnes, clips, gains, retraits) : l'examen de son profil ne bloque
// jamais rien (lib/server/clipper-review.ts). Statuts : en attente d'examen (nouvelle inscription, ou réponse reçue), en
// cours d'examen, informations complémentaires demandées, vérifié (badge « Vérifié »), refusé (motif obligatoire).
// Liste : clippers d'un statut, page par page (GET /api/admin/users?role=clipper&verification=…, « Pages de l'équipe »,
// 01-commun.js), compteurs envoyés avec l'état (admReviewCounts). Page d'un clipper (#/admin/verification/<id>, lien des
// notifications et du journal d'audit) : profil, comptes sociaux, décision et historique (GET
// /api/admin/clippers/<id>/verification, admReviewApi), justificatifs en grand (modale adm-cr-file). Décisions :
// POST sur la même adresse ; refus et demande d'informations par la modale adm-cr-decide (texte de 3 à 500 caractères,
// lu par le clipper dans sa notification et sur son profil). Le serveur revérifie tout (droits, statut, texte).

const ADM_REVIEW_MAX = 500;
// Onglets de la liste : [statut du serveur, libellé] (sources françaises, traduites à l'affichage).
const ADM_REVIEW_TABS = [["pending", "À examiner"], ["reviewing", "En cours d'examen"], ["info", "Infos demandées"], ["verified", "Vérifiés"], ["rejected", "Refusés"]];
const admReviewTab = () => (ADM_REVIEW_TABS.some(([s]) => s === state.adm.crStatus) ? state.adm.crStatus : "pending");
const admReviewHref = (id) => `#/admin/verification/${encodeURIComponent(id)}`;
// Clipper dont la dernière étape est sa réponse à une demande d'informations : à reprendre en premier.
const admAnswered = (u) => !!u.verificationAnsweredAt && (u.verification || "pending") === "pending";
const admAnsweredTag = (u) => (admAnswered(u) ? badge(esc(t("Réponse reçue")), "info", { ic: "message" }) : "");
// Comptes sociaux vérifiés d'un clipper : icône de chaque plateforme (nom en infobulle), sinon « aucun ».
function admReviewSocial(u) {
  const ok = (u.socialAccounts || []).filter((a) => a.status === "verified");
  if (!ok.length) return `<span class="text-xs text-fg-subtle">${t("Aucun compte vérifié")}</span>`;
  return `<span class="flex flex-wrap items-center gap-1.5">${ok.map((a) => `<span class="grid size-7 place-items-center rounded-tile bg-muted text-fg" title="${esc(`${a.platform} · @${a.handle}`)}" aria-label="${esc(`${a.platform} · @${a.handle}`)}" role="img">${icon(PLATFORM_ICON[a.platform] || "film", "size-3.5")}</span>`).join("")}</span>`;
}

// ---------- Liste ----------
function admReviewList() {
  const f = state.adm, status = admReviewTab(), q = f.crQ.trim(), counts = admReviewCounts();
  const tabs = ADM_REVIEW_TABS.map(([s, label]) => [s, t(label), counts[s] || 0]);
  const key = `adm-cr:${status}:${q.toLowerCase()}`;
  const { e, d } = admPageView(admUserUrl({ role: "clipper", verification: status, q, page: pageOf(key) }), "adm-cr");
  const busy = !e.data && e.loading;
  const examine = (u, size) => `<a href="${admReviewHref(u.id)}" class="${btn(status === "pending" || status === "reviewing" ? "secondary" : "ghost", size)}">${t("Examiner")}</a>`;
  const nameLine = (u, cls) => `<div class="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1"><a href="${admReviewHref(u.id)}" class="${HIT} inline-flex min-w-0 max-w-full items-center gap-1 rounded-sm underline-offset-2 hover:underline ${FOCUS} ${cls}"><span class="min-w-0 truncate">${bidi(u.name)}</span>${u.verified ? verifiedBadge("size-3.5", verifiedLabel(u)) : ""}</a>${admAnsweredTag(u)}</div>`;
  const rows = (d ? d.items : []).map((u) => ({
    tr: `<tr data-row="${esc(u.id)}" class="${TBL.tr}">
        <td class="${ADM_TD_MAIN}"><div class="flex min-w-0 items-center gap-3">${avatar(u, "sm")}<div class="min-w-0">${nameLine(u, "font-medium text-fg")}<span class="${TBL.tdSub} truncate">${admEmail(u)}</span></div></div></td>
        <td class="${TBL.td}">${admReviewSocial(u)}</td>
        <td class="${TBL.td} hidden xl:table-cell"><span class="whitespace-nowrap tabular-nums text-fg-muted">${date(u.joined)}</span></td>
        <td class="${TBL.td}">${clipperReviewBadge(u.verification)}</td>
        <td class="${TBL.td} ${TBL.tdActions}"><div class="flex items-center justify-end gap-2">${examine(u, "sm")}</div></td>
      </tr>`,
    li: `<li data-row="${esc(u.id)}" class="${TBL.item}">
        <div class="flex items-start gap-3">${avatar(u, "md")}<div class="min-w-0 flex-1">${nameLine(u, "text-sm font-medium text-fg")}<p class="truncate text-xs text-fg-subtle">${admEmail(u)}</p></div></div>
        <div class="flex flex-wrap items-center justify-between gap-2">${clipperReviewBadge(u.verification)}<span class="text-xs text-fg-subtle">${t("inscrit le {date}", { date: date(u.joined) })}</span></div>
        <div class="flex items-center justify-between gap-3">${admReviewSocial(u)}${examine(u, "md")}</div>
      </li>`,
  }));
  const table = admTable("md", `<th scope="col" class="${TBL.th}">${t("Clipper")}</th><th scope="col" class="${TBL.th}">${t("Comptes vérifiés")}</th><th scope="col" class="${TBL.th} hidden xl:table-cell">${t("Date d'inscription")}</th><th scope="col" class="${TBL.th}">${t("Statut")}</th>${admThActions()}`,
    rows.map((r) => r.tr).join(""), rows.map((r) => r.li).join(""));
  const EMPTY = {
    pending: [t("Aucun profil à examiner"), t("Les nouveaux clippers apparaissent ici dès leur inscription, et ceux qui répondent à une demande d'informations.")],
    reviewing: [t("Aucun examen en cours"), t("Commencez l'examen d'un profil pour le retrouver ici.")],
    info: [t("Aucune demande en attente de réponse"), t("Les clippers à qui vous avez demandé des informations apparaissent ici jusqu'à leur réponse.")],
    verified: [t("Aucun clipper vérifié"), t("Les clippers dont vous vérifiez le profil apparaissent ici, avec leur badge.")],
    rejected: [t("Aucun profil refusé"), t("Les profils refusés apparaissent ici, avec leur motif.")],
  }[status];
  const empty = q
    ? emptyState("search", t("Aucun clipper ne correspond"), t("Essayez un autre nom ou une autre adresse email."), `<button type="button" data-action="adm-cr-clear" class="${btn("secondary")}">${t("Effacer la recherche")}</button>`)
    : emptyState("checkCircle", EMPTY[0], EMPTY[1]);
  return `${pageHeader(t("Vérification des clippers"), t("Chaque clipper travaille dès son inscription : il rejoint des campagnes, publie et gagne pendant l'examen. Vérifiez son profil pour lui donner le badge « Vérifié », demandez-lui des informations ou refusez avec un motif."))}
    ${admToolbar(searchInput("adm-cr-q", f.crQ, t("Nom ou email"), t("Rechercher un clipper"), "min-w-0 xl:max-w-xs"), segmented("adm-cr-status", status, tabs, t("Statut de l'examen"), { scroll: true }))}
    ${!d ? `<div class="mt-4">${admPageWaiting(e)}</div>` : `${admCountLine(d.total, counts[status] || 0, "clipper", "clippers", busy ? `<span class="inline-flex items-center gap-1">${icon("refresh", "size-3.5 animate-spin")}${t("Mise à jour…")}</span>` : "")}
    <div class="mt-3"${busy ? ' aria-busy="true"' : ""}>${d.total ? `${table}${pagerNav(key, d.page, d.total, d.items.length, busy)}` : empty}${admPageFailed(e)}</div>`}`;
}

// ---------- Page d'un clipper ----------
// Étape de l'historique : [icône, ton de la pastille, titre] selon la décision ; réponse du clipper à part.
const ADM_REVIEW_STEP = {
  reviewing: ["clock", "bg-info-bg text-info-fg", "Examen commencé"],
  verified: ["checkCircle", "bg-success-bg text-success-fg", "Profil vérifié"],
  rejected: ["xCircle", "bg-danger-bg text-danger-fg", "Vérification refusée"],
  info: ["help", "bg-warning-bg text-warning-fg", "Informations demandées"],
};
// Justificatifs d'une réponse : vignettes qui s'ouvrent en grand (images privées : clipper et équipe des comptes).
const admReviewFiles = (u, files) => (files && files.length ? `<div class="mt-2.5 flex flex-wrap gap-2">${files.map((url, i) =>
  `<button type="button" data-action="adm-cr-file" data-id="${esc(u.id)}" data-value="${esc(url)}" class="group relative size-20 overflow-hidden rounded-tile border border-line bg-muted ${FOCUS}" aria-label="${esc(t("Ouvrir le justificatif {n}", { n: i + 1 }))}"><img src="${esc(url)}" alt="" loading="lazy" decoding="async" class="size-full object-cover transition-opacity group-hover:opacity-90"/></button>`).join("")}</div>` : "");
// Historique, du plus récent au plus ancien, terminé par l'inscription (en attente d'examen).
function admReviewHistory(u, history) {
  const item = (ic, tone, title, meta, body = "") => `<li class="relative flex gap-3 pb-5 last:pb-0">
      <span class="relative z-10 grid size-8 shrink-0 place-items-center rounded-full ${tone}" aria-hidden="true">${icon(ic, "size-4")}</span>
      <div class="min-w-0 flex-1 pt-1"><p class="text-sm font-medium text-fg">${title}</p><p class="mt-0.5 text-xs text-fg-subtle">${meta}</p>${body}</div></li>`;
  const quote = (text) => (text ? `<p class="mt-2 whitespace-pre-line break-words rounded-tile bg-subtle p-3 text-small text-fg-muted" dir="auto">${esc(text)}</p>` : "");
  const steps = history.slice().reverse().map((h) => {
    const when = `<span class="tabular-nums">${ago(h.at)}</span>`;
    if (h.kind === "reponse") return item("message", "bg-brand-soft text-brand-fg", t("Réponse du clipper"), when, `${quote(h.message)}${admReviewFiles(u, h.files)}`);
    const [ic, tone, title] = ADM_REVIEW_STEP[h.status] || ADM_REVIEW_STEP.reviewing;
    const by = h.authorName ? t("par {name}", { name: bidi(h.authorName) }) : t("par l'équipe");
    return item(ic, tone, t(title), `${by} · ${when}`, quote(h.message));
  });
  steps.push(item("user", "bg-muted text-fg-muted", t("Inscription : en attente d'examen"), `<span class="tabular-nums">${date(u.joined)}</span>`));
  return `<ol class="relative mt-4 before:absolute before:inset-y-4 before:start-4 before:w-px before:bg-line">${steps.join("")}</ol>`;
}

// Décision : statut, motif ou demande en cours, puis les décisions possibles (jamais le statut actuel, sauf une nouvelle
// demande d'informations). Commencer l'examen et vérifier : aussitôt ; refuser et demander des informations : modale.
function admReviewDecision(u, r) {
  const s = r.status, note = r.note || "";
  const act_ = (action, variant, label, ic = "", value = "") => `<button type="button" data-action="${action}" data-id="${esc(u.id)}"${value ? ` data-value="${value}"` : ""} class="${btn(variant, "md", "w-full sm:w-auto")}">${ic ? icon(ic) : ""}${label}</button>`;
  const start = act_("adm-cr-start", "secondary", s === "pending" ? t("Commencer l'examen") : t("Réexaminer le profil"), "clock");
  const ask = act_("adm-cr-decide", "secondary", s === "info" ? t("Nouvelle demande") : t("Demander des informations"), "help", "info");
  const refuse = act_("adm-cr-decide", "dangerSoft", t("Refuser"), "", "rejected");
  const verify = act_("adm-cr-verify", "primary", t("Vérifier le profil"), "checkCircle");
  const actions = {
    pending: [start, ask, refuse, verify], reviewing: [ask, refuse, verify], info: [ask, refuse, verify],
    verified: [start, ask, refuse], rejected: [start, ask, verify],
  }[s] || [start, ask, refuse, verify];
  const status = {
    pending: admAnswered(u) ? t("Le clipper a répondu à votre demande d'informations : reprenez l'examen de son profil.") : t("Ce profil n'a pas encore été examiné."),
    reviewing: t("L'examen de ce profil est en cours."),
    info: t("Le clipper peut répondre depuis son profil, avec 3 captures au plus. Son activité continue pendant ce temps."),
    verified: t("Le badge « Vérifié » s'affiche à côté du nom du clipper."),
    rejected: t("Le clipper connaît le motif. Son activité continue : rien n'est bloqué."),
  }[s];
  const noteBox = !note ? "" : s === "rejected"
    ? `<div class="mt-4">${alertBox("danger", `<p class="font-medium">${t("Motif du refus")}</p><p class="mt-0.5 whitespace-pre-line break-words" dir="auto">${esc(note)}</p>`)}</div>`
    : s === "info" ? `<div class="mt-4 rounded-tile bg-subtle p-3.5"><p class="text-xs font-medium text-fg-subtle">${t("Informations demandées")}</p><p class="mt-1 whitespace-pre-line break-words text-sm text-fg" dir="auto">${esc(note)}</p></div>` : "";
  return card(`${cardHeader(t("Décision"), t("Le clipper est prévenu par une notification, sauf quand l'examen commence."), clipperReviewBadge(s))}
    <p class="mt-4 text-sm text-fg-muted">${status}</p>
    ${noteBox}
    <div class="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">${actions.join("")}</div>`);
}

// Comptes sociaux : vérifiés (code dans la bio) ou en attente ; un « @compte » du profil jamais vérifié est signalé.
function admReviewAccounts(u) {
  const social = u.socialAccounts || [];
  const legacy = PLATFORMS.filter((p) => u.handles && u.handles[p.toLowerCase()] && !social.some((a) => a.platform === p && a.status === "verified"))
    .map((p) => ({ platform: p, handle: String(u.handles[p.toLowerCase()]).replace(/^@+/, ""), status: "legacy" }));
  const row = (a) => `<li class="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
      <span class="grid size-9 shrink-0 place-items-center rounded-tile bg-muted text-fg">${icon(PLATFORM_ICON[a.platform] || "film", "size-4")}</span>
      <div class="min-w-0 flex-1"><p class="truncate text-sm font-medium text-fg" dir="ltr">@${esc(a.handle)}</p><p class="text-xs text-fg-subtle">${esc(a.platform)}${a.status === "verified" && a.verifiedAt ? ` · ${t("Vérifié le {date}", { date: date(a.verifiedAt) })}` : ""}</p></div>
      ${a.status === "verified" ? badge(t("Vérifié"), "success", { ic: "check" }) : a.status === "pending" ? badge(t("En attente"), "warning", { dot: true }) : badge(t("Non vérifié"), "idle")}</li>`;
  const rows = [...social, ...legacy];
  return card(`${cardHeader(t("Comptes sociaux"), t("Vérifiés par un code dans leur bio : seuls leurs clips sont acceptés."))}
    ${rows.length ? `<ul class="mt-4 divide-y divide-line">${rows.map(row).join("")}</ul>` : `<p class="mt-4 text-small text-fg-subtle">${t("Aucun compte social ajouté.")}</p>`}`);
}

function admReviewPage(id) {
  const e = admUsers({ ids: [id] }), u = userById(id);
  const crumb = (name) => `<nav aria-label="${esc(t("Fil d'Ariane"))}"><ol class="flex min-w-0 items-center gap-1.5 text-small">
      <li class="shrink-0"><a href="#/admin/verification" class="${HIT} inline-flex items-center gap-1 rounded-sm font-medium text-fg-muted transition-colors duration-150 hover:text-fg ${FOCUS}">${icon("arrowLeft", "size-4 sm:hidden rtl:-scale-x-100")}${t("Vérification des clippers")}</a></li>
      <li class="hidden shrink-0 text-fg-subtle sm:block" aria-hidden="true">${icon("chevronRight", "size-3.5 rtl:-scale-x-100")}</li>
      <li class="hidden min-w-0 truncate text-fg-subtle sm:block" aria-current="page">${name}</li></ol></nav>`;
  const back = `<a href="#/admin/verification" class="${btn("secondary")}">${t("Voir les clippers à examiner")}</a>`;
  if (!u && !e.data) return `${crumb(esc(t("Clipper")))}<h1 class="sr-only">${t("Clipper")}</h1><div class="mt-6">${admPageWaiting(e, { one: true })}</div>`;
  if (!u || u.anonymizedAt) return `${crumb(esc(t("Compte introuvable")))}<h1 class="sr-only">${t("Compte introuvable")}</h1><div class="mt-6">${emptyState("users", t("Compte introuvable"), t("Ce compte n'existe pas ou a été supprimé."), back)}</div>`;
  if (u.role !== "clipper") {
    return `${crumb(bidi(u.name))}<h1 class="sr-only">${bidi(u.name)}</h1><div class="mt-6">${emptyState("info", t("Pas un clipper"), t("Seuls les profils des clippers sont examinés ici. Le badge des agences se gère depuis leur fiche."), `<a href="${admUserHref(u)}" class="${btn("secondary")}">${t("Voir la fiche du compte")}</a>`)}</div>`;
  }
  const r = admPage(admReviewApi(u.id));
  const fact = (label, value) => `<div class="min-w-0"><dt class="text-xs text-fg-subtle">${label}</dt><dd class="mt-0.5 flex min-w-0 items-center gap-1 text-sm text-fg">${value}</dd></div>`;
  const country = u.country || "Algérie";
  const header = `<section class="mt-4 ${CARD} p-4 sm:p-6">
      <div class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div class="flex min-w-0 items-center gap-4">${avatar(u, "size-16 text-xl")}
          <div class="min-w-0"><h1 class="break-words text-title-sm text-fg">${nameWithBadge(u, "size-5")}</h1>
            <div class="mt-2 flex flex-wrap items-center gap-1.5">${clipperReviewBadge(u.verification)}${admAnsweredTag(u)}${u.status !== "Actif" ? statusBadge(u.status) : ""}</div></div></div>
        <a href="${admUserHref(u)}" class="${btn("secondary", "md", "shrink-0 self-start")}">${icon("user")}${t("Fiche complète")}</a>
      </div>
      ${u.bio ? `<p class="mt-4 max-w-2xl break-words text-sm leading-6 text-fg-muted" dir="auto">${esc(u.bio)}</p>` : ""}
      <dl class="mt-5 grid gap-x-8 gap-y-3 border-t border-line pt-5 sm:grid-cols-2 lg:grid-cols-4">
        ${fact(t("Email"), `<span class="min-w-0 break-all" dir="ltr">${esc(u.email || "")}</span>${u.email ? admCopyBtn(u.email, t("Copier l'adresse email"), t("Adresse copiée")) : ""}`)}
        ${fact(t("Inscrit le"), `<span class="tabular-nums">${date(u.joined)}</span>`)}
        ${fact(t("Pays"), `<span class="inline-flex items-center gap-1.5">${esc(t(country))}${country === "Algérie" ? flagDz() : ""}</span>`)}
        ${fact(t("Gains validés"), money(totalEarned(u)))}
      </dl>
    </section>`;
  const work = alertBox("info", t("L'examen ne bloque rien : ce clipper rejoint des campagnes, publie ses clips et gagne normalement, quel que soit le statut de son profil. Les retraits gardent leurs contrôles habituels."));
  const decision = r.data ? admReviewDecision(u, r.data) : admPageWaiting(r);
  const history = r.data ? card(`${cardHeader(t("Historique de l'examen"), t("Décisions de l'équipe et réponses du clipper, du plus récent au plus ancien."))}${admReviewHistory(u, r.data.history || [])}`) : "";
  return `${crumb(bidi(u.name))}${header}
    <div class="mt-4 grid items-start gap-4 lg:mt-5 lg:gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div class="grid min-w-0 content-start gap-4 lg:gap-5">${decision}${history}</div>
      <div class="grid min-w-0 content-start gap-4 lg:gap-5">${work}${admReviewAccounts(u)}</div>
    </div>`;
}

function aVerification() {
  return state.route.item ? admReviewPage(state.route.item) : admReviewList();
}

// Carte de la fiche d'un clipper (Utilisateurs) : statut de l'examen, motif ou demande, lien vers sa page d'examen.
function admReviewCard(u) {
  const s = u.verification || "pending", note = u.verificationNote || "";
  return card(`${cardHeader(t("Vérification du profil"), t("Examinée par l'équipe, elle donne le badge « Vérifié ». Elle ne bloque jamais l'activité du clipper."), clipperReviewBadge(s))}
    ${note && (s === "rejected" || s === "info") ? `<p class="mt-4 break-words text-small text-fg-muted"><span class="font-medium text-fg">${s === "rejected" ? t("Motif du refus") : t("Informations demandées")} :</span> <bdi>${esc(note)}</bdi></p>` : ""}
    <div class="mt-4 flex flex-wrap items-center justify-between gap-2">${admAnsweredTag(u) || "<span></span>"}<a href="${admReviewHref(u.id)}" class="${btn("secondary", "md")}">${icon("checkCircle")}${t("Ouvrir l'examen")}</a></div>`);
}

// ---------- Actions, modales et formulaires (préfixe adm-cr-) ----------
function admReviewAction(action, el) {
  const id = el.dataset.id, v = el.dataset.value, u = id ? userById(id) : null, name = u ? u.name : "";
  const post = (status, msg) => act("POST", admReviewApi(id), { status }, msg);
  switch (action) {
    case "adm-cr-status": state.adm.crStatus = v; return render();
    case "adm-cr-clear": state.adm.crQ = ""; return render();
    case "adm-cr-start": return post("reviewing", t("Examen du profil de {name} commencé", { name }));
    case "adm-cr-verify": return post("verified", t("Profil de {name} vérifié : le badge « Vérifié » s'affiche à côté de son nom", { name }));
    case "adm-cr-decide": return u ? admOpen({ type: "adm-cr-decide", id, decision: v === "info" ? "info" : "rejected" }) : undefined;
    case "adm-cr-file": return admOpen({ type: "adm-cr-file", id, url: v });
  }
}

function admReviewModal(m, cancel) {
  const u = userById(m.id);
  if (m.type === "adm-cr-file") {
    return modalShell({
      title: t("Justificatif"), description: u ? bidi(u.name) : "", size: "xl",
      body: `<div class="grid place-items-center rounded-tile bg-muted"><img src="${esc(m.url || "")}" alt="${esc(t("Justificatif envoyé par le clipper"))}" class="max-h-[70dvh] w-auto max-w-full object-contain"/></div>`,
      footer: `<button type="button" data-action="close-modal" class="${btn("secondary")}">${t("Fermer")}</button>`,
    });
  }
  if (m.type !== "adm-cr-decide") return "";
  if (!u) return admGone(t("Compte introuvable"), t("Ce compte n'existe plus."));
  const info = m.decision === "info";
  return modalShell({
    title: info ? t("Demander des informations") : t("Refuser la vérification du profil"), description: bidi(u.name), form: "adm-cr-decide", live: "admReason",
    body: `${info
      ? admReasonField("adm-cr-reason", t("Informations demandées"), ADM_REVIEW_MAX, true, t("Ex. Envoyez une capture d'écran des statistiques de votre compte TikTok."), t("Entre 3 et 500 caractères. Le clipper répond depuis son profil, avec 3 captures au plus."))
      : admReasonField("adm-cr-reason", t("Motif du refus"), ADM_REVIEW_MAX, true, t("Ex. Le compte TikTok indiqué n'appartient pas à ce clipper."), t("Entre 3 et 500 caractères. Le clipper le lit dans sa notification et sur son profil."))}
      <div class="mt-5">${alertBox("info", t("Son activité continue : il garde ses campagnes, ses clips, ses gains et ses retraits."))}</div>`,
    footer: `${cancel()}<button type="submit" class="${btn(info ? "primary" : "danger")}">${info ? `${icon("send", "rtl:-scale-x-100")}${t("Envoyer la demande")}` : t("Refuser la vérification")}</button>`,
  });
}

function admReviewSubmit(form, data) {
  const m = state.modal;
  if (form !== "adm-cr-decide" || !m) return;
  const message = String(data.reason || "").trim(), u = userById(m.id), info = m.decision === "info";
  if (message.length < 3) return admInvalid(form, "reason", info ? t("Indiquez les informations demandées (3 caractères minimum).") : t("Indiquez le motif du refus (3 caractères minimum)."));
  const msg = info ? t("Demande d'informations envoyée à {name}", { name: u ? u.name : "" }) : t("Vérification du profil de {name} refusée : le clipper est prévenu", { name: u ? u.name : "" });
  return act("POST", admReviewApi(m.id), { status: m.decision, message }, msg, () => admPop(["adm-cr-decide"], m.id));
}
