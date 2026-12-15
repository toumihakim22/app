// Espace Admin (16/16) : équipe (#/admin/equipe), réservée à l'accès complet.
// Les fichiers de web/src/admin/ sont collés dans l'ordre de leur numéro par web/build.mjs (même portée).
// Comptes de l'équipe et leurs droits (GET /api/admin/team, lib/server/services/team.ts). Un membre a l'accès complet ou
// seulement certains domaines (ADM_TEAM_AREAS). Inviter un membre crée son compte sans mot de passe : il reçoit par email
// un code valable 3 jours pour le choisir sur « Rejoindre l'équipe » (#/invitation, web/src/auth.js), puis il active la
// double authentification (facultative sur le staging seulement). Tant qu'il n'a pas choisi son mot de passe,
// l'invitation se renvoie. Droits, suspension (motif obligatoire, gardé au journal d'audit) et réactivation : jamais les
// siens ; le serveur revérifie tout, dont l'accès complet de celui qui agit.
// La liste est une page de l'équipe (admPage, 01-commun.js) : redemandée avec l'état après chaque action.
// Version autonome : pas d'équipe à gérer (réponse « offline », expliquée sur la page).

// ---------- Domaines ----------
// TEAM_AREAS du serveur, dans son ordre : [domaine, libellé, ce qu'il ouvre] (français, traduits à l'affichage).
const ADM_TEAM_AREAS = [
  ["clips", "Clips", "Modération des clips, recours des clippers et relevé des vues."],
  ["campagnes", "Campagnes", "Examen des campagnes (approuver, refuser, mettre en pause, terminer, mettre en avant) et campagnes de {brand}."],
  ["argent", "Argent", "Retraits, recharges, Finances et exports CSV."],
  ["comptes", "Comptes", "Utilisateurs : fiches, suspension, badge de vérification et suppression des comptes."],
  ["messages", "Messages", "Réponses aux questions des clippers sur les campagnes de {brand}."],
  ["academie", "Académie", "Leçons de l'Académie."],
];
const admTeamAreaLabel = (k) => t((ADM_TEAM_AREAS.find(([a]) => a === k) || [k, k])[1]);
// Droits en texte (journal d'audit) : « Accès complet » (null, ou « complet » noté au journal), sinon les domaines.
const admTeamRightsText = (rights) => (Array.isArray(rights) ? rights.map(admTeamAreaLabel).join(", ") : t("Accès complet"));
// Droits en pastilles (liste de l'équipe).
const admTeamRightsTags = (rights) => (Array.isArray(rights)
  ? `<span class="flex flex-wrap gap-1">${rights.map((k) => badge(esc(admTeamAreaLabel(k)), "idle")).join("")}</span>`
  : badge(esc(t("Accès complet")), "brand", { ic: "shield" }));

// ---------- Données ----------
const admTeamPage = () => admPage(ADM_TEAM_API);
const admTeamMember = (id) => ((admTeamPage().data || {}).items || []).find((x) => x.id === id) || null;
// Arrivée sur la page (onRoute, main.js) : la liste déjà reçue est redemandée, un membre invité a pu rejoindre l'équipe
// depuis ; elle reste affichée pendant ce temps.
function admTeamRefresh() {
  const e = admPageCache.get(ADM_TEAM_API);
  if (e && e.data && !e.loading) admPageLoad(e);
}
// Adresse de la page « Rejoindre l'équipe » de ce site (la même que celle de l'email d'invitation).
const admTeamJoinUrl = () => `${location.origin}${location.pathname}#/invitation`;

// Statut d'un membre : suspendu, invitation en attente (mot de passe pas encore choisi) ou actif.
const admTeamStatus = (m) => (m.status === "Suspendu" ? statusBadge("Suspendu")
  : m.invited ? badge(esc(t("Invitation envoyée")), "warning", { ic: "mail" }) : statusBadge("Actif"));
// Double authentification : activée, ou pas encore (un membre qui n'a pas encore rejoint l'équipe n'en a pas).
const admTeam2fa = (m) => (m.invited ? "" : m.twoFactor
  ? `<span class="inline-flex items-center gap-1 text-xs text-fg-subtle">${icon("lock", "size-3.5 shrink-0")}${t("Double authentification activée")}</span>`
  : `<span class="text-xs text-fg-subtle">${t("Sans double authentification")}</span>`);

// Actions sur un autre membre : renvoyer l'invitation (en attente), droits, suspension ou réactivation. Soi-même : rien.
function admTeamActions(m, size) {
  if (m.you) return `<span class="text-small text-fg-subtle">${t("C'est vous")}</span>`;
  const resend = m.invited && m.status === "Actif" ? `<button type="button" data-action="adm-team-resend" data-id="${esc(m.id)}" class="${btn("ghost", size)}">${icon("send")}${t("Renvoyer l'invitation")}</button>` : "";
  const rights = `<button type="button" data-action="adm-team-rights" data-id="${esc(m.id)}" class="${btn("secondary", size)}">${t("Droits")}</button>`;
  const status = m.status === "Actif"
    ? `<button type="button" data-action="adm-team-suspend" data-id="${esc(m.id)}" class="${btn("dangerSoft", size)}">${t("Suspendre")}</button>`
    : `<button type="button" data-action="adm-team-reactivate" data-id="${esc(m.id)}" class="${btn("secondary", size)}">${t("Réactiver")}</button>`;
  return `${resend}${rights}${status}`;
}

// ---------- Page ----------
function aEquipe() {
  const e = admTeamPage(), d = e.data;
  const invite = `<button type="button" data-action="adm-team-invite" class="${btn("primary")}">${icon("plus")}${t("Inviter un membre")}</button>`;
  const head = pageHeader(t("Équipe"), t("Les comptes de l'équipe {brand} et ce que chacun peut faire. Un membre invité reçoit un code par email pour choisir son mot de passe."), d && !d.offline ? invite : "");
  if (!d) return `${head}<div class="mt-6">${admPageWaiting(e)}</div>`;
  if (d.offline) return `${head}<div class="mt-6">${alertBox("info", t("Version autonome : l'équipe se gère sur le site en ligne, où chaque membre invité reçoit son code par email."))}</div>`;
  const list = d.items || [];
  const who = (m, cls) => {
    const u = userById(m.id) || { id: m.id, name: m.name, role: "admin" };
    return `<div class="flex min-w-0 items-center gap-3">${avatar(u, "sm")}<div class="min-w-0">
        <p class="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 ${cls}"><span class="min-w-0 truncate">${bidi(m.name)}</span>${m.you ? badge(esc(t("Vous")), "idle") : ""}</p>
        <p class="truncate text-xs text-fg-subtle"><span dir="ltr">${esc(m.email)}</span> · ${m.invited ? t("invité le {date}", { date: date(m.joined) }) : t("depuis le {date}", { date: date(m.joined) })}</p></div></div>`;
  };
  const trs = list.map((m) => `<tr data-row="${esc(m.id)}" class="${TBL.tr}">
      <td class="${ADM_TD_MAIN}">${who(m, "font-medium text-fg")}</td>
      <td class="${TBL.td}"><div class="w-56">${admTeamRightsTags(m.rights)}</div></td>
      <td class="${TBL.td}"><div class="grid justify-items-start gap-1">${admTeamStatus(m)}${admTeam2fa(m)}</div></td>
      <td class="${TBL.td} ${TBL.tdActions}"><div class="flex items-center justify-end gap-2">${admTeamActions(m, "sm")}</div></td></tr>`).join("");
  const lis = list.map((m) => `<li data-row="${esc(m.id)}" class="${TBL.item}">
      <div class="flex items-start justify-between gap-3">${who(m, "text-sm font-medium text-fg")}<span class="shrink-0">${admTeamStatus(m)}</span></div>
      <div class="grid gap-1.5">${admTeamRightsTags(m.rights)}${admTeam2fa(m)}</div>
      <div class="flex flex-wrap gap-2">${admTeamActions(m, "md")}</div></li>`).join("");
  const table = admTable("xl", `<th scope="col" class="${TBL.th}">${t("Membre")}</th><th scope="col" class="${TBL.th}">${t("Droits")}</th><th scope="col" class="${TBL.th}">${t("Statut")}</th>${admThActions()}`, trs, lis);
  // Ce que chaque domaine ouvre, et les pages hors domaines.
  const areas = card(`${cardHeader(t("Domaines"), t("Un membre aux droits limités ne voit que les pages de ses domaines ; le serveur refuse tout le reste."))}
    <dl class="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-2">${ADM_TEAM_AREAS.map(([, label, text]) => `<div class="min-w-0"><dt class="text-sm font-medium text-fg">${esc(t(label))}</dt><dd class="mt-0.5 text-small text-fg-muted">${t(text)}</dd></div>`).join("")}</dl>
    <p class="mt-4 border-t border-line pt-4 text-small text-fg-muted">${t("Vue d'ensemble, journal d'audit, réglages du site et équipe : accès complet seulement. Classement et Mon compte : toute l'équipe.")}</p>`);
  return `${head}
    ${admCountLine(list.length, list.length, "membre", "membres")}
    <div class="mt-3">${table}</div>
    <div class="mt-6">${areas}</div>`;
}

// ---------- Fenêtres (appelées par adminModal, 12-modales.js) ----------

// Droits choisis : accès complet, ou domaines cochés (au moins un). Le choix réaffiche la fenêtre (data-rerender) : les
// domaines ne s'affichent que pour les droits limités, et les cases cochées restent dans le brouillon. current : droits
// actuels du membre (modification) ; undefined : invitation (droits limités proposés d'abord).
function admTeamRightsField(m, current) {
  const dr = m.draft || {}, access = dr.access || (current === null ? "complet" : "limited");
  const checked = Array.isArray(dr.rights) ? dr.rights : Array.isArray(current) ? current : [];
  const choice = (value, title, text) => `<label class="${CHOICE}"><input type="radio" name="access" value="${value}" ${access === value ? "checked" : ""} class="${RADIO}"/>
      <span class="min-w-0"><span class="block text-sm font-medium text-fg">${title}</span><span class="mt-0.5 block text-xs text-fg-subtle">${text}</span></span></label>`;
  const areas = access !== "limited" ? "" : `<fieldset class="mt-4 grid gap-2" data-field><legend class="mb-1.5 text-small font-medium text-fg">${t("Domaines")}</legend>
      <div class="grid gap-2 sm:grid-cols-2">${ADM_TEAM_AREAS.map(([k, label, text]) => `<label class="flex cursor-pointer items-start gap-3 rounded-control border border-line-strong bg-surface p-3 transition-colors duration-150 hover:border-line-control has-checked:border-brand has-checked:bg-brand-soft">
        <input type="checkbox" name="rights" value="${k}" ${checked.includes(k) ? "checked" : ""} class="${CHECKBOX} mt-0.5"/>
        <span class="min-w-0"><span class="block text-sm font-medium text-fg">${esc(t(label))}</span><span class="mt-0.5 block text-xs text-fg-subtle">${t(text)}</span></span></label>`).join("")}</div>
    </fieldset>`;
  return `<fieldset class="grid gap-2" data-rerender><legend class="mb-1.5 text-small font-medium text-fg">${t("Droits")}</legend>
      ${choice("limited", t("Droits limités"), t("Seulement les pages des domaines cochés ci-dessous."))}
      ${choice("complet", t("Accès complet"), t("Toutes les pages, dont l'équipe, les réglages du site et le journal d'audit."))}
    </fieldset>${areas}`;
}

function admTeamModal(m, cancel) {
  const page = admTeamPage().data || {};
  if (m.type === "adm-team-invite") {
    const lang = m.draft && LOCALES[m.draft.locale] ? m.draft.locale : LANG;
    return modalShell({
      title: t("Inviter un membre"), description: t("Il reçoit par email un code valable 3 jours pour choisir son mot de passe."), size: "lg", form: "adm-team-invite",
      body: `<div class="grid gap-4 sm:grid-cols-2">
          ${field(t("Nom"), `<input name="name" required maxlength="80" autocomplete="off" autofocus class="${inputCls}"/>`)}
          ${field(t("Adresse email"), `<input name="email" type="email" required maxlength="254" dir="ltr" autocomplete="off" placeholder="${esc(t("vous@exemple.dz"))}" class="${inputCls}"/>`)}
        </div>
        <div class="mt-5">${admTeamRightsField(m)}</div>
        <div class="mt-5">${field(t("Langue de l'email"), `<span class="relative block"><select name="locale" class="${selectCls}">${Object.entries(LOCALES).map(([k, l]) => `<option value="${k}"${k === lang ? " selected" : ""}>${esc(l.label)}</option>`).join("")}</select>${CHEVRON}</span>`,
          t("Celle de son espace, qu'il pourra changer ensuite."))}</div>
        <p class="mt-5 text-small text-fg-muted">${page.twoFactorRequired === false
          ? t("Sur ce site de test, la double authentification est facultative pour l'équipe.")
          : t("À sa première connexion, il active la double authentification avec une application de son téléphone.")}</p>`,
      footer: `${cancel()}<button type="submit" class="${btn("primary")}">${icon("send")}${t("Envoyer l'invitation")}</button>`,
    });
  }
  // Invitation envoyée (ou renvoyée) : ce que l'invité doit faire, l'adresse de la page à lui donner ; sur le staging,
  // l'email est arrivé dans la boîte unique du site ; email pas parti : à renvoyer ; développement : le code.
  if (m.type === "adm-team-invited") {
    const url = admTeamJoinUrl(), name = bidi(m.name);
    const alerts = [
      m.emailSent ? ["success", t("Invitation envoyée à {email}.", { email: `<span dir="ltr">${esc(m.email)}</span>` })]
        : ["warning", t("Le membre est ajouté, mais l'email n'a pas pu partir. Réessayez avec « Renvoyer l'invitation » dans quelques minutes.")],
      m.emailSent && page.emailRedirected ? ["info", t("Site de test : l'email est arrivé dans la boîte de test du site, pas chez {name}. Transmettez-lui le code qu'il contient et l'adresse ci-dessous.", { name })] : null,
    ].filter(Boolean);
    const step = (n, html) => `<li class="flex gap-3"><span class="grid size-6 shrink-0 place-items-center rounded-full bg-brand-soft text-xs font-semibold text-brand-fg" aria-hidden="true">${n}</span><span class="min-w-0 flex-1 text-sm text-fg">${html}</span></li>`;
    return modalShell({
      title: m.resent ? t("Invitation renvoyée") : t("Membre invité"), description: `${name} · <span dir="ltr">${esc(m.email)}</span>`,
      body: `<div class="grid gap-3">${alerts.map(([tone, html]) => alertBox(tone, html)).join("")}</div>
        ${m.devCode ? `<div class="mt-3">${devCodeNotice(m.devCode)}</div>` : ""}
        <ol class="mt-5 grid gap-3">
          ${step(1, t("{name} ouvre la page « Rejoindre l'équipe » :", { name }))}
          ${step(2, t("Il saisit son adresse email, le code reçu et le mot de passe de son choix."))}
          ${step(3, page.twoFactorRequired === false ? t("Il arrive dans son espace, avec ses droits.") : t("Il active la double authentification, puis arrive dans son espace, avec ses droits."))}
        </ol>
        <div class="mt-3 flex items-center gap-2 rounded-md border border-line bg-muted px-3 py-2">
          <span class="min-w-0 flex-1 break-all font-mono text-small text-fg" dir="ltr">${esc(url)}</span>${admCopyBtn(url, t("Copier l'adresse"), t("Adresse copiée"))}
        </div>
        <p class="mt-4 text-small text-fg-muted">${t("Le code expire dans 3 jours. Ensuite, renvoyez l'invitation depuis la liste de l'équipe.")}</p>`,
      footer: `<button type="button" data-action="close-modal" class="${btn("primary")}">${t("Terminé")}</button>`,
    });
  }
  const member = admTeamMember(m.id);
  if (!member) return admGone(t("Membre introuvable"), t("Ce compte ne fait plus partie de l'équipe."));
  if (m.type === "adm-team-rights") {
    return modalShell({
      title: t("Droits de {name}", { name: bidi(member.name) }), description: `<span dir="ltr">${esc(member.email)}</span>`, size: "lg", form: "adm-team-rights",
      body: `${admTeamRightsField(m, member.rights)}
        <p class="mt-5 text-small text-fg-muted">${t("Ils s'appliquent dès sa prochaine action, sans le déconnecter.")}</p>`,
      footer: `${cancel()}<button type="submit" class="${btn("primary")}">${t("Enregistrer")}</button>`,
    });
  }
  if (m.type === "adm-team-suspend") {
    return modalShell({
      title: t("Suspendre ce membre ?"), description: `${bidi(member.name)} · <span dir="ltr">${esc(member.email)}</span>`, form: "adm-team-suspend", live: "admReason",
      body: `<p class="text-sm text-fg-muted">${t("{name} est déconnecté aussitôt et ne peut plus se connecter. Vous pourrez le réactiver à tout moment depuis la liste de l'équipe.", { name: bidi(member.name) })}</p>
        <div class="mt-5">${admReasonField("adm-team-suspend-reason", t("Motif de la suspension"), 300, true, t("Ex. Départ de l'équipe le 15 décembre."), t("Entre 3 et 300 caractères. Gardé au journal d'audit."))}</div>`,
      footer: `${cancel()}<button type="submit" class="${btn("danger")}">${t("Suspendre le membre")}</button>`,
    });
  }
  return "";
}

// ---------- Actions et formulaires (appelés par 13-actions.js) ----------

function admTeamAction(action, el) {
  const id = el.dataset.id, member = id ? admTeamMember(id) : null, url = id ? `${ADM_TEAM_API}/${encodeURIComponent(id)}` : "";
  switch (action) {
    case "adm-team-invite": state.modal = { type: "adm-team-invite", draft: {} }; return render();
    case "adm-team-rights": return member ? admOpen({ type: "adm-team-rights", id }) : undefined;
    case "adm-team-suspend": return member ? admOpen({ type: "adm-team-suspend", id }) : undefined;
    case "adm-team-reactivate": return member ? act("PATCH", url, { status: "Actif" }, t("{name} : membre réactivé", { name: member.name })) : undefined;
    // Renvoi : dans la langue choisie à l'invitation (celle de son compte), nouveau code ; l'ancien ne sert plus.
    case "adm-team-resend":
      if (!member) return;
      return act("POST", `${url}/invitation`, {}, null, (r) => {
        state.modal = { type: "adm-team-invited", id, name: member.name, email: member.email, emailSent: r.emailSent !== false, devCode: r.devCode || "", resent: true };
      });
  }
  return false;
}

// Droits du formulaire : null (accès complet), la liste des domaines cochés, ou undefined (aucun domaine coché).
// FormData ne garde qu'une case cochée par nom (Object.fromEntries) : les cases sont relues dans le formulaire.
function admTeamRightsOf(form, data) {
  if (data.access === "complet") return null;
  const el = root.querySelector(`form[data-form="${form}"]`);
  const list = el ? [...el.querySelectorAll('input[name="rights"]:checked')].map((x) => x.value) : [];
  return list.length ? ADM_TEAM_AREAS.map(([k]) => k).filter((k) => list.includes(k)) : undefined;
}

function admTeamSubmit(form, data) {
  const m = state.modal;
  const noArea = t("Cochez au moins un domaine, ou choisissez l'accès complet.");
  if (form === "adm-team-invite") {
    const name = String(data.name || "").trim(), email = String(data.email || "").trim().toLowerCase();
    if (!name) return admInvalid(form, "name", t("Indiquez le nom du membre."));
    if (!isEmail(email)) return admInvalid(form, "email", t("Saisissez une adresse email valide."));
    const rights = admTeamRightsOf(form, data);
    if (rights === undefined) return admInvalid(form, "rights", noArea);
    const locale = LOCALES[data.locale] ? data.locale : LANG;
    return act("POST", ADM_TEAM_API, { name, email, rights, locale }, null, (r) => {
      state.modal = { type: "adm-team-invited", id: r.id, name, email, emailSent: r.emailSent !== false, devCode: r.devCode || "" };
    });
  }
  const member = m && admTeamMember(m.id);
  if (!member) return;
  if (form === "adm-team-rights") {
    const rights = admTeamRightsOf(form, data);
    if (rights === undefined) return admInvalid(form, "rights", noArea);
    return act("PATCH", `${ADM_TEAM_API}/${encodeURIComponent(m.id)}`, { rights }, t("Droits de {name} enregistrés", { name: member.name }), () => admPop(["adm-team-rights"], m.id));
  }
  if (form === "adm-team-suspend") {
    const reason = String(data.reason || "").trim();
    if (reason.length < 3) return admInvalid(form, "reason", t("Indiquez le motif de la suspension (3 caractères minimum)."));
    return act("PATCH", `${ADM_TEAM_API}/${encodeURIComponent(m.id)}`, { status: "Suspendu", reason }, t("{name} : membre suspendu", { name: member.name }), () => admPop(["adm-team-suspend"], m.id));
  }
}
