// Espace Admin (15/16) : journal d'audit (#/admin/journal ; mission globale, phase 3 D).
// Les fichiers de web/src/admin/ sont collés dans l'ordre de leur numéro par web/build.mjs (même portée).
// Données : GET /api/admin/audit (lib/server/services/audit-pages.ts), 50 opérations par page de la plus récente à la plus
// ancienne, chargées à l'affichage de la page et gardées 15 s pour les mêmes filtres ; elles ne font pas partie de
// /api/state. Chaque décision sensible de l'équipe (clips, recours, campagnes, retraits et recharges, comptes et badges,
// écritures au registre, réglages, exports) et chaque changement du budget d'une campagne par son agence y figure avec son
// auteur, sa date, l'élément visé, le motif et ses valeurs. Lecture seule : le serveur refuse toute modification et tout
// effacement. La version autonome n'en tient pas (réponse « offline », expliquée sur la page).

// ---------- Filtres et chargement ----------

// Filtres de la page, gardés pendant la session : famille d'opérations, auteur (actor) ou élément visé (target) choisis
// depuis la fiche d'un compte (label : son nom), page.
const admAudState = () => (state.adm.aud ||= { group: "", actor: "", target: "", label: "", page: 0 });
// Familles d'opérations (AUDIT_GROUPS du serveur).
const ADM_AUD_GROUPS = [["", "Tout"], ["clips", "Clips et recours"], ["campagnes", "Campagnes"], ["argent", "Argent"], ["comptes", "Comptes"], ["site", "Réglages et exports"]];
// Opérations (AuditAction du serveur), dans la langue choisie à l'affichage.
const ADM_AUD_ACTIONS = {
  "clip.valide": "Clip validé", "clip.refuse": "Clip refusé", "clip.vues": "Vues saisies à la main", "clip.propriete": "Propriété de la vidéo confirmée",
  "recours.accepte": "Recours accepté", "recours.refuse": "Recours refusé",
  "campagne.publiee": "Campagne de l'équipe publiée", "campagne.approuvee": "Campagne approuvée", "campagne.refusee": "Campagne refusée",
  "campagne.pause": "Campagne mise en pause", "campagne.reprise": "Campagne reprise", "campagne.terminee": "Campagne terminée", "campagne.budget": "Budget de campagne modifié",
  "retrait.verse": "Retrait payé", "retrait.refuse": "Retrait rejeté", "recharge.confirmee": "Recharge confirmée", "recharge.refusee": "Recharge rejetée",
  "registre.correction": "Correction du crédit d'une agence", "registre.frais": "Frais de prestataire de paiement",
  "compte.suspendu": "Compte suspendu", "compte.reactive": "Compte réactivé", "compte.anonymise": "Compte supprimé (données personnelles effacées)",
  "badge.accorde": "Badge de vérification accordé", "badge.refuse": "Demande de badge refusée", "badge.retire": "Badge de vérification retiré",
  "clipper.examen": "Examen du profil d'un clipper commencé", "clipper.verifie": "Profil d'un clipper vérifié", "clipper.refuse": "Vérification d'un clipper refusée",
  "clipper.infos": "Informations demandées à un clipper",
  "2fa.reinitialisee": "Double authentification remise à zéro",
  "equipe.invitation": "Membre de l'équipe invité", "equipe.droits": "Droits d'un membre de l'équipe modifiés",
  "equipe.suspendu": "Membre de l'équipe suspendu", "equipe.reactive": "Membre de l'équipe réactivé",
  "reglages.modifies": "Réglages du site modifiés", "export.transactions": "Export CSV des transactions", "export.registre": "Export CSV du registre",
};
// Type de l'élément visé (une opération d'argent : retrait ou recharge, d'après l'opération du journal).
const ADM_AUD_TARGETS = { clip: "Clip", recours: "Recours sur un clip", campagne: "Campagne", compte: "Compte", reglages: "Réglages du site", registre: "Registre", export: "Export CSV" };
const admAudKind = (x) => {
  const type = (x.target || {}).type;
  if (type === "transaction") return String(x.action).startsWith("retrait.") ? "Retrait" : "Recharge";
  return ADM_AUD_TARGETS[type] || type || "";
};
// Réglages sans champ numérique (les autres : libellés de ADM_LIMITS, 07-reglages.js).
const ADM_AUD_SETTINGS = { maintenance: "Mode maintenance", signupsOpen: "Inscriptions ouvertes", announcement: "Texte de l'annonce", weeklyPrizes: "Primes du classement" };

function admAudQuery() {
  const f = admAudState(), q = new URLSearchParams();
  if (f.group) q.set("group", f.group);
  if (f.actor) q.set("actor", f.actor);
  if (f.target) q.set("target", f.target);
  if (f.page) q.set("page", String(f.page));
  return q.toString();
}
// Dernière réponse : clé des filtres, date, données ou erreur. Une erreur n'est pas redemandée à chaque affichage.
const admAud = { key: null, at: 0, data: null, error: "", loading: false };
function admAudLoad(force = false) {
  const key = admAudQuery();
  if (!force && admAud.key === key && (admAud.loading || Date.now() - admAud.at < 15_000)) return admAud;
  Object.assign(admAud, { key, loading: true });
  api("GET", `/api/admin/audit${key ? `?${key}` : ""}`)
    .then((r) => { if (admAud.key === key) Object.assign(admAud, { data: r, error: "" }); })
    .catch((e) => { if (admAud.key === key) admAud.error = e.message || ""; })
    .then(() => {
      if (admAud.key !== key) return;
      Object.assign(admAud, { at: Date.now(), loading: false });
      if (state.route.area === "admin" && state.route.view === "journal") render();
    });
  return admAud;
}

// ---------- Rendu ----------

// Montant en DA, valeur d'un réglage : textes échappés.
const admAudDa = (n) => esc(da(Number(n) || 0));
function admAudValue(v) {
  if (typeof v === "boolean") return esc(v ? t("activé") : t("désactivé"));
  if (typeof v === "number") return esc(fmt(v));
  if (Array.isArray(v)) return esc(v.map((x) => fmt(Number(x) || 0)).join(" · "));
  const s = String(v ?? "");
  return s ? `<bdi>${esc(s.length > 80 ? `${s.slice(0, 79)}…` : s)}</bdi>` : esc(t("vide"));
}
const admAudSetting = (k) => t(ADM_AUD_SETTINGS[k] || (ADM_LIMITS[k] && ADM_LIMITS[k][0]) || k);
// Filtres d'un export CSV (paramètres validés par le serveur).
function admAudFilters(f) {
  const parts = [];
  if (f.type) parts.push(esc(t(f.type === "retrait" ? "Retraits" : f.type === "recharge" ? "Recharges" : "Gains")));
  if (f.status) parts.push(esc(t(f.status)));
  if (f.group) parts.push(esc(t((ADM_FIN_GROUPS.find(([g]) => g === f.group) || ["", f.group])[1])));
  if (f.from || f.to) parts.push(t("du {from} au {to}", { from: f.from ? date(f.from) : esc(t("début")), to: f.to ? date(f.to) : esc(t("aujourd'hui")) }));
  return parts.length ? t("Filtres : {list}", { list: parts.join(", ") }) : esc(t("Sans filtre"));
}
// Valeurs de l'opération, en une ligne (HTML échappé).
function admAudSummary(x) {
  const d = x.details || {}, parts = [];
  switch (x.action) {
    case "clip.valide": case "recours.accepte":
      parts.push(t("Gain crédité : {amount}", { amount: admAudDa(d.amount) }));
      if (d.ownershipConfirmed) parts.push(esc(t("propriété de la vidéo confirmée à la main")));
      if (d.riskScore !== undefined) parts.push(t("risque élevé accepté ({score})", { score: esc(fmt(d.riskScore)) }));
      break;
    case "clip.vues":
      parts.push(t("{before} → {after} vues", { before: esc(fmt(d.before || 0)), after: esc(fmt(d.after || 0)) }));
      if (d.amount) parts.push(t("gain crédité : {amount}", { amount: admAudDa(d.amount) }));
      break;
    case "campagne.publiee": parts.push(t("Budget : {amount}", { amount: admAudDa(d.budget) })); break;
    case "campagne.approuvee": parts.push(d.debited ? t("Débité à l'agence : {amount}", { amount: admAudDa(d.debited) }) : esc(t("Rien n'est débité"))); break;
    case "campagne.terminee": if (d.refunded) parts.push(t("Rendu à l'agence : {amount}", { amount: admAudDa(d.refunded) })); break;
    case "campagne.budget":
      parts.push(t("Budget : {before} → {after}", { before: admAudDa(d.before), after: admAudDa(d.after) }));
      parts.push(d.funded ? t("débité à l'agence : {amount}", { amount: admAudDa(d.debited) }) : esc(t("pas encore financée")));
      break;
    case "retrait.verse":
      parts.push(t("{amount} demandés, {paid} versés", { amount: admAudDa(d.amount), paid: admAudDa(d.paid) }));
      if (d.riskAccepted) parts.push(esc(t("alertes de risque acceptées")));
      break;
    case "retrait.refuse": parts.push(t("{amount} rendus au solde du clipper", { amount: admAudDa(d.amount) })); break;
    case "recharge.confirmee": parts.push(t("{amount} ajoutés au crédit de l'agence", { amount: admAudDa(d.amount) })); break;
    case "recharge.refusee": parts.push(t("{amount} annoncés, rien n'est crédité", { amount: admAudDa(d.amount) })); break;
    case "registre.correction": parts.push(t("Crédit : {before} → {after}", { before: admAudDa(d.before), after: admAudDa(d.after) })); break;
    case "registre.frais": parts.push(d.date ? t("{amount}, relevé du {date}", { amount: admAudDa(d.amount), date: date(d.date) }) : admAudDa(d.amount)); break;
    case "reglages.modifies":
      for (const [k, c] of Object.entries(d.changes || {})) parts.push(t("{setting} : {before} → {after}", { setting: esc(admAudSetting(k)), before: admAudValue(c && c.before), after: admAudValue(c && c.after) }));
      break;
    case "export.transactions": case "export.registre": parts.push(admAudFilters(d.filters || {})); break;
    case "2fa.reinitialisee": parts.push(esc(t("Par une personne qui a accès au serveur (script)"))); break;
    // Droits notés au journal : les domaines, ou « complet » (accès complet) ; libellés de l'écran Équipe (16-equipe.js).
    case "equipe.invitation": parts.push(t("Droits : {rights}", { rights: esc(admTeamRightsText(d.rights)) })); break;
    case "equipe.droits": parts.push(t("Droits : {before} → {after}", { before: esc(admTeamRightsText(d.before)), after: esc(admTeamRightsText(d.after)) })); break;
    // Vérification des clippers : statut du profil avant et après la décision (libellés de CLIPPER_REVIEW, ui.js).
    case "clipper.examen": case "clipper.verifie": case "clipper.refuse": case "clipper.infos":
      parts.push(t("Statut : {before} → {after}", { before: esc(clipperReviewLabel(d.before)), after: esc(clipperReviewLabel(d.after)) }));
      break;
    case "compte.anonymise":
      parts.push(esc(t(d.role === "agence" ? "Agence" : "Clipper")));
      parts.push(d.requestedAt ? t("demandée par le titulaire le {date}", { date: date(d.requestedAt) }) : esc(t("sans demande dans l'application")));
      break;
  }
  return parts.filter(Boolean).join(" · ");
}
// Motif : texte libre de l'équipe, sauf les motifs proposés pour refuser un clip (en français, traduits à l'affichage).
const admAudReason = (x) => (ADM_CLIP_REASONS.includes(x.reason) ? t(x.reason) : x.reason);
// Élément visé : son type, puis son nom actuel (ou le titre, la référence notés au moment de l'opération s'il a été
// supprimé), qui ouvre sa fiche sur place (clip, recours, campagne) ou mène à sa page (opération, compte, réglages, registre).
function admAudTarget(x) {
  const tg = x.target || {}, d = x.details || {}, kind = esc(t(admAudKind(x)));
  if (tg.type === "reglages" || tg.type === "registre" || tg.type === "export") {
    return tg.link ? `<a href="${esc(tg.link)}" class="${ADM_ROW_LINK}">${kind}</a>` : `<span class="font-medium text-fg">${kind}</span>`;
  }
  const name = tg.name || d.title || d.ref || "", shown = name ? (tg.type === "transaction" ? code(name) : bidi(name)) : "";
  let main;
  if (!tg.name) main = `<span class="text-fg-muted">${shown ? `${shown} · ` : ""}${esc(t(tg.type === "compte" ? "Compte supprimé" : "Élément supprimé"))}</span>`;
  else if (tg.type === "clip" || (tg.type === "recours" && d.clipId)) main = `<button type="button" data-action="adm-clip" data-id="${esc(tg.type === "clip" ? tg.id : d.clipId)}" class="${ADM_ROW_LINK}"><span class="block truncate">${shown}</span></button>`;
  else if (tg.type === "campagne" && campaignById(tg.id)) main = `<button type="button" data-action="adm-camp" data-id="${esc(tg.id)}" class="${ADM_ROW_LINK}"><span class="block truncate">${shown}</span></button>`;
  else main = tg.link ? `<a href="${esc(tg.link)}" class="${ADM_ROW_LINK}"><span class="block truncate">${shown}</span></a>` : `<span class="block truncate text-fg">${shown}</span>`;
  return `<span class="block text-xs text-fg-subtle">${kind}</span>${main}`;
}
// Auteur : lien vers sa fiche (agence signalée) ; script sur le serveur ; compte supprimé depuis.
function admAudActor(x) {
  const a = x.actor;
  if (!a) return `<span class="text-fg-muted">${esc(t("Serveur (script)"))}</span>`;
  if (!a.name) return `<span class="text-fg-muted">${esc(t("Compte supprimé"))}</span>`;
  return `<span class="inline-flex min-w-0 max-w-full items-center gap-1.5"><a href="${admUserHref(a)}" class="min-w-0 truncate rounded-sm underline-offset-2 hover:underline ${FOCUS}">${bidi(a.name)}</a>${a.role === "agence" ? roleBadge("agence") : ""}</span>`;
}

// Opérations de la page : tableau à partir de xl, liste en dessous ; barre de pages (50 par page).
function admAudList(d) {
  const rows = d.items || [];
  if (!rows.length) return emptyState("fileText", t("Aucune opération enregistrée"), t("Aucune opération sensible enregistrée avec ces filtres."));
  const time = (x) => `<span dir="ltr">${esc(String(x.at).slice(11, 16))}</span>`;
  const what = (x) => {
    const s = admAudSummary(x);
    return `<span class="font-medium text-fg">${esc(t(ADM_AUD_ACTIONS[x.action] || x.action))}</span>${s ? `<span class="${TBL.tdSub} whitespace-normal break-words">${s}</span>` : ""}`;
  };
  const why = (x) => (x.reason ? `<span class="whitespace-normal break-words" dir="auto">${esc(admAudReason(x))}</span>` : admDash);
  const trs = rows.map((x) => `<tr class="${TBL.tr}">
      <td class="${TBL.td} whitespace-nowrap text-small text-fg-muted">${date(x.at)}<span class="${TBL.tdSub}">${time(x)}</span></td>
      <td class="${ADM_TD_MAIN} whitespace-normal">${what(x)}</td>
      <td class="${TBL.td} text-small"><div class="w-48 2xl:w-56">${admAudTarget(x)}</div></td>
      <td class="${TBL.td} text-small"><div class="w-40">${admAudActor(x)}</div></td>
      <td class="${TBL.td} text-small text-fg-muted"><div class="w-56 2xl:w-72">${why(x)}</div></td></tr>`).join("");
  const lis = rows.map((x) => `<li class="${TBL.item}">
      <p class="min-w-0 text-sm">${what(x)}</p>
      <div class="min-w-0 text-small">${admAudTarget(x)}</div>
      ${x.reason ? `<p class="break-words text-small text-fg-muted">${t("Motif : {reason}", { reason: `<span dir="auto">${esc(admAudReason(x))}</span>` })}</p>` : ""}
      <p class="flex flex-wrap items-center gap-x-1.5 text-xs text-fg-subtle">${date(x.at)} · ${time(x)} · ${admAudActor(x)}</p></li>`).join("");
  const table = admTable("xl", `<th scope="col" class="${TBL.th}">${t("Date (UTC)")}</th><th scope="col" class="${TBL.th}">${t("Opération")}</th><th scope="col" class="${TBL.th}">${t("Élément")}</th><th scope="col" class="${TBL.th}">${t("Par")}</th><th scope="col" class="${TBL.th}">${t("Motif")}</th>`, trs, lis);
  const { total, page, pageSize } = d, pages = Math.max(1, Math.ceil(total / pageSize));
  const pager = total > pageSize ? `<div class="mt-3 flex flex-wrap items-center justify-between gap-3">
      <p class="text-small tabular-nums text-fg-subtle">${t("{first} à {last} sur {total}", { first: fmt(page * pageSize + 1), last: fmt(Math.min(total, (page + 1) * pageSize)), total: fmt(total) })}</p>
      <div class="flex gap-2"><button type="button" data-action="adm-aud-page" data-value="${page - 1}" class="${btn("secondary", "sm")}"${page <= 0 ? " disabled" : ""}>${icon("chevronRight", "size-4 rotate-180 rtl:rotate-0")}${t("Précédents")}</button>
        <button type="button" data-action="adm-aud-page" data-value="${page + 1}" class="${btn("secondary", "sm")}"${page >= pages - 1 ? " disabled" : ""}>${t("Suivants")}${icon("chevronRight", "size-4 rtl:-scale-x-100")}</button></div></div>`
    : `<p class="mt-3 text-small tabular-nums text-fg-subtle">${plural(total, "opération", "opérations")}</p>`;
  return `${table}${pager}`;
}

function aJournal() {
  const f = admAudState(), aud = admAudLoad(), d = aud.data;
  const actions = `<button type="button" data-action="adm-aud-refresh" class="${btn("secondary")}">${icon("refresh", aud.loading ? "animate-spin" : "")}${t("Actualiser")}</button>`;
  const who = f.actor || f.target
    ? `<p class="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-small text-fg-muted">${f.actor ? t("Opérations faites par {name}.", { name: bidi(f.label || f.actor) }) : t("Décisions sur le compte {name}.", { name: bidi(f.label || f.target) })}
        <button type="button" data-action="adm-aud-clear" class="${btn("link")}">${t("Tout afficher")}</button></p>` : "";
  const filters = `<div class="mt-6">${segmented("adm-aud-group", f.group, ADM_AUD_GROUPS.map(([v, l]) => [v, t(l)]), t("Famille d'opérations"), { scroll: true })}</div>${who}`;
  let body;
  if (!d && aud.error) body = emptyState("alert", t("Journal indisponible"), esc(tServer(aud.error)), `<button type="button" data-action="adm-aud-refresh" class="${btn("secondary")}">${t("Réessayer")}</button>`);
  else if (!d) body = card(`<p class="text-small text-fg-muted" role="status">${t("Chargement du journal…")}</p>`);
  else if (d.offline) body = alertBox("info", t("Version autonome : le journal d'audit n'est tenu que par le serveur. Les décisions prises dans cette démonstration n'y sont pas enregistrées."));
  else body = `${aud.error ? `<div class="mb-3">${alertBox("warning", `${esc(tServer(aud.error))} <button type="button" data-action="adm-aud-refresh" class="${btn("link")}">${t("Réessayer")}</button>`)}</div>` : ""}${admAudList(d)}`;
  return `${pageHeader(t("Journal d'audit"), t("Chaque décision sensible de l'équipe et chaque changement du budget d'une campagne, avec son auteur, sa date, l'élément visé et le motif. Rien n'y est jamais modifié ni effacé."), actions)}
    ${filters}<div class="mt-4"${aud.loading ? ' aria-busy="true"' : ""}>${body}</div>`;
}

// ---------- Actions (appelées par 13-actions.js) ----------

function admJournalAction(action, el) {
  const f = admAudState(), v = el.dataset.value;
  switch (action) {
    case "adm-aud-group": f.group = ADM_AUD_GROUPS.some(([g]) => g === v) ? v : ""; f.page = 0; return render();
    case "adm-aud-page": f.page = Math.max(0, Number(v) || 0); return render();
    case "adm-aud-refresh": admAudLoad(true); return render();
    case "adm-aud-clear": Object.assign(f, { actor: "", target: "", label: "", page: 0 }); return render();
    // Lien de la fiche d'un compte (#/admin/journal) : le lien ouvre la page, on y présélectionne ce compte, comme auteur
    // (membre de l'équipe) ou comme élément visé (clipper, agence).
    case "adm-aud-user": {
      const id = el.dataset.id || "";
      Object.assign(f, { group: "", actor: v === "actor" ? id : "", target: v === "actor" ? "" : id, label: el.dataset.name || "", page: 0 });
      return;
    }
  }
  return false;
}
