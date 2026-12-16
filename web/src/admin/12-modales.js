// Espace Admin (12/17) : fenêtres (modales).
// Les fichiers de web/src/admin/ sont collés dans l'ordre de leur numéro par web/build.mjs (même portée).

// ---------- Modales ----------

// Relevé de vues : gain estimé en direct (même règle que le serveur : rien sous le seuil, plafond choisi par l'agence, par
// clip, partagé par les liens de son envoi, ou par plateforme).
LIVE.admViews = (d) => {
  const p = state.modal && db.publications.find((x) => x.id === state.modal.id);
  if (!p) return "";
  const c = campaignById(p.campaign), seuil = viewsFor(c, c.minPayout || 0);
  const typed = Math.floor(admParse(d.views));
  if (!Number.isFinite(typed) || typed < p.views) return `<div class="mt-5">${alertBox("warning", t("Indiquez au moins {views} : le dernier relevé ne peut pas diminuer.", { views: plural(p.views, "vue", "vues") }))}</div>`;
  const v = typed;
  const room = clipRoom(p), raw = Math.floor((v * c.rate) / 1000), capped = raw >= room;
  const est = raw < (c.minPayout || 0) ? 0 : Math.min(raw, room);
  const rows = [[t("Seuil de paiement"), v >= seuil ? t("Atteint") : t("{pct} atteint", { pct: pct(Math.floor((v / Math.max(1, seuil)) * 100)) })]];
  if (p.status === "Validée") {
    rows.push([t("Déjà crédité"), money(p.paid || 0), true]);
    return `${summary(rows)}<p class="mt-2 text-xs text-fg-subtle">${t("Les vues supplémentaires sont payées pendant {days} après la validation, dans la limite du plafond et du budget restant.", { days: plural(db.settings.earningDays, "jour", "jours") })}</p>`;
  }
  rows.push([t("Gain estimé"), est ? `${money(est)}${capped ? `<span class="ms-1.5 text-xs font-normal text-fg-subtle">${t("plafond")}</span>` : ""}` : `<span class="font-normal text-fg-subtle">${t("— sous le seuil")}</span>`, true]);
  return summary(rows);
};

// Motif d'un refus (campagne et décision sur un recours : 300 caractères, badge : 200) : compteur en direct (« 12 / 300 », de gauche à droite).
LIVE.admReason = (d) => ({ count: `${fmt(String(d.reason || "").length)}${NB}/${NB}${!state.modal ? 200 : state.modal.type === "adm-cr-decide" ? ADM_REVIEW_MAX : ["adm-refuse", "adm-appeal-decide", "suspend", "adm-tx", "adm-delete", "adm-team-suspend"].includes(state.modal.type) ? 300 : 200}` });

// Motifs fréquents de refus d'une campagne : [puce, texte inséré dans le motif], sources françaises. Le texte est
// inséré dans la langue affichée : le motif est un message libre de l'admin, envoyé tel qu'il le lit.
const ADM_CAMP_REASONS = [
  ["Budget incohérent", "Le budget, le tarif et le plafond par clip ne sont pas cohérents entre eux."],
  ["Règles trop vagues", "Les règles de la campagne sont trop vagues : précisez ce que les clips doivent montrer."],
  ["Marque non autorisée", "Cette marque ou ce produit ne peut pas être promu sur {brand}."],
  ["Photo inappropriée", "La photo de la campagne n'est pas appropriée : remplacez-la."],
  ["Marque à préciser", "Les informations sur la marque sont insuffisantes : précisez qui finance la campagne."],
];
// Motifs de refus d'un clip : valeurs envoyées en français (le clipper les lit traduites, voir tServer) ; libellés traduits.
const ADM_CLIP_REASONS = ["Règles de la campagne non respectées", "Vues suspectes ou achetées", "Contenu inapproprié", "Lien invalide ou vidéo supprimée", "Doublon d'un clip existant"];
const ADM_REASON_CHIP = `inline-flex h-10 shrink-0 items-center rounded-full border border-line-strong bg-surface px-3.5 text-small font-medium text-fg-muted transition-colors duration-150 hover:border-line-control hover:text-fg md:h-8 ${FOCUS}`;
// Champ de motif avec compteur (refus d'une campagne, refus ou retrait d'un badge, suspension d'un compte, refus d'un
// retrait ou d'une recharge). Textes déjà traduits.
const admReasonField = (id, label, max, required, placeholder, hint) => `<div class="grid gap-1.5" data-field>
    <div class="flex items-baseline justify-between gap-3"><label for="${id}" class="text-small font-medium text-fg">${label}</label><span data-live-out="count" dir="ltr" class="text-xs tabular-nums text-fg-subtle">0${NB}/${NB}${max}</span></div>
    <textarea id="${id}" name="reason" rows="4" maxlength="${max}" ${required ? "required " : ""}autofocus placeholder="${esc(placeholder)}" aria-describedby="${id}-hint" class="${textareaCls}"></textarea>
    <span id="${id}-hint" class="text-xs text-fg-subtle">${hint}</span>
  </div>`;

// ---------- Confirmations des actions sensibles ----------
// Chaque décision qui touche à l'argent passe par une confirmation : valider ou refuser un clip (ou un recours), payer ou
// rejeter un retrait, confirmer ou rejeter une recharge, approuver ou terminer une campagne. Elle montre l'action, la
// personne concernée (nom, lien vers sa fiche, identifiant), le compte ou le moyen, les montants, puis les alertes de
// risque. Le serveur contrôle ensuite la décision (montant affiché, budget, risque élevé confirmé) et répond 409 si l'état
// a changé depuis l'affichage : act() recharge alors les données et la confirmation se met à jour (data.js).

// Identifiant d'un compte, à copier (chasse fixe, de gauche à droite).
const admIdLine = (id) => `<span class="inline-flex min-w-0 items-center gap-0.5"><span class="truncate font-mono text-xs text-fg" dir="ltr">${esc(id)}</span>${admCopyBtn(id, t("Copier l'identifiant"), t("Identifiant copié"))}</span>`;
// Récapitulatif : [libellé, valeur HTML, fort ?] ; la ligne forte (montant de la décision) est séparée par un trait.
// Les lignes absentes (null) sont ignorées. Libellés déjà traduits.
const admRecap = (rows) => `<dl class="grid gap-2 rounded-tile bg-subtle p-4 text-sm">${rows.filter(Boolean).map(([l, v, strong]) =>
  `<div class="flex items-baseline justify-between gap-4 ${strong ? "mt-1 border-t border-line pt-3 font-semibold text-fg" : "text-fg-muted"}"><dt class="shrink-0">${l}</dt><dd class="flex min-w-0 justify-end text-end tabular-nums ${strong ? "" : "text-fg"}">${v}</dd></div>`).join("")}</dl>`;
// Premières lignes : l'action, puis la personne concernée (label : « Bénéficiaire », « Clipper »…) et son identifiant.
const admRecapHead = (action, label, u) => [[t("Action"), `<span class="font-medium">${action}</span>`], [label, admUserLink(u, "", { inModal: true })], [t("Identifiant du compte"), admIdLine(u.id)]];
// Alertes de risque : [ton, HTML] (null ignoré) ; sans alerte, une ligne le dit.
function admAlerts(list) {
  const alerts = list.filter(Boolean);
  return `<h3 class="mt-5 text-small font-medium text-fg">${t("Alertes de risque")}</h3>${alerts.length
    ? `<div class="mt-2 grid gap-2">${alerts.map(([tone, html]) => alertBox(tone, html)).join("")}</div>`
    : `<p class="mt-2 flex items-center gap-2 text-small text-fg-muted">${icon("shield", "size-4 shrink-0 text-success-fg")}${t("Aucune alerte de risque.")}</p>`}`;
}
// Case obligatoire quand le serveur exige la confirmation du risque (clip à risque élevé, retrait à risque).
const admRiskConfirm = (label) => `<div class="mt-4 grid gap-1.5" data-field><label class="${CHOICE}"><input type="checkbox" name="confirmRisk" class="${CHECKBOX} mt-0.5"/><span class="text-sm font-medium text-fg">${label}</span></label></div>`;
// Vidéo d'un clip : plateforme et compte vérifié du clipper (« TikTok · @compte »), dans un seul span (la valeur du
// récapitulatif est en flex, qui supprimerait l'espace entre le texte et le compte).
const admClipAccount = (p) => { const h = admVerifiedHandle(p); return `<span>${esc(p.platform)}${h ? ` · <bdi dir="ltr">${esc(h)}</bdi>` : ""}</span>`; };
// Gain d'une décision sur un clip : montant, sinon « Aucun » avec sa raison (texte déjà traduit).
const admClipGain = (amount, none) => (amount ? money(amount) : `<span class="font-normal text-fg-subtle">${none}</span>`);
// Alertes d'un retrait (même règle que withdrawalRisks, lib/server/rules.ts) : clipper suspendu, clips validés à risque
// élevé (leurs gains sont dans son solde). Le serveur ne paie alors qu'avec la confirmation de l'équipe (confirmRisk).
function admWithdrawalRisk(userId) {
  const u = userById(userId), clips = db.publications.filter((p) => p.userId === userId && p.status === "Validée" && admIsHighRisk(p.riskScore));
  const suspended = !!u && u.status === "Suspendu";
  return { suspended, clips, any: suspended || clips.length > 0 };
}

// Validation d'un clip : gain crédité sur le solde du clipper, alertes (risque, propriété, campagne, seuil), puis les cases
// exigées aussi par le serveur (validateClip) : propriété vérifiée à la main, risque élevé examiné. Comme les autres
// modales d'un clip (refus, relevé, propriété) : clip absent de db.publications (pages rechargées sans lui), demandé au
// serveur (admClipFetch).
function admValidateModal(m, cancel) {
  const p = db.publications.find((x) => x.id === m.id), c = p && campaignById(p.campaign);
  if (!p || !c) return (!p && admClipFetch(m.id)) || admGone(t("Clip introuvable"), t("Ce clip n'existe plus."));
  if (p.status !== "En attente") return admGone(t("Clip déjà traité"), t("Ce clip a déjà été validé ou refusé."));
  const u = admUser(p.userId), { est, blocked } = admClipCheck(p, c), risky = admIsHighRisk(p.riskScore), own = !!p.ownershipToConfirm;
  const fromSheet = m.back && m.back.type === "adm-clip" && m.back.id === p.id;
  const riskAlert = admClipRiskAlert(p);
  const alerts = [
    riskAlert && risky ? [riskAlert[0], `${riskAlert[1]}<p class="mt-1">${t("Examinez ses signaux et l'historique de ses vues avant de le valider : vous confirmerez ce risque ci-dessous.")}</p>`] : riskAlert,
    own ? admOwnershipAlert(p) : null,
    blocked ? ["warning", esc(blocked)] : null,
  ];
  return modalShell({
    title: t("Valider le clip"), description: `${admQuoted(p.title)} · ${bidi(u.name)}`, form: "adm-validate",
    body: `${admRecap([...admRecapHead(t("Valider le clip et créditer son gain"), t("Bénéficiaire"), u),
        [t("Crédité sur"), t("Solde {brand} du clipper")],
        [t("Vidéo"), admClipAccount(p)],
        [t("Vues relevées"), fmt(p.views)],
        [t("Gain crédité au clipper"), admClipGain(est, blocked ? "—" : t("Aucun : plafond ou budget atteint")), true]])}
      ${fromSheet ? "" : `<p class="mt-3"><button type="button" data-action="adm-clip" data-id="${p.id}" class="${btn("link", "", "text-small")}">${t("Fiche d'examen du clip")}</button></p>`}
      ${admAlerts(alerts)}
      ${own && !blocked ? `<div class="mt-5">${admOwnershipCheck(p, c, { alert: false })}</div>` : ""}
      ${risky && !blocked ? admRiskConfirm(t("J'ai examiné les signaux de risque de ce clip et je confirme sa validation.")) : ""}`,
    footer: `${cancel()}<button type="submit" class="${btn("primary")}"${blocked ? " disabled" : ""}>${icon("check")}${t("Confirmer et valider")}</button>`,
  });
}

// Retrait (payer ou rejeter) et recharge annoncée (confirmer ou rejeter) : moyen et compte, référence, montants, alertes.
// Le montant affiché est renvoyé au serveur ; payer un retrait à risque demande une case (confirmRisk), exigée aussi par
// le serveur (reviewTransaction). Un retrait se vire sur le compte enregistré avec sa demande (tx.payoutAccount), pas sur
// celui du profil : une alerte signale un compte changé depuis. Premier retrait d'un filleul : indiqué par le serveur
// (tx.firstWithdrawal : aucun retrait validé, l'historique des opérations n'étant plus dans les données).
function admTxModal(m, cancel) {
  const tx = db.transactions.find((x) => x.id === m.id);
  if (!tx) return admGone(t("Opération introuvable"), t("Cette opération n'existe plus."));
  if (tx.status !== "En cours") return admGone(t("Opération déjà traitée"), t("Cette opération a déjà été traitée."));
  const u = admUser(tx.userId), approve = !!m.approve;
  const ref = `<span class="inline-flex items-center gap-0.5">${code(tx.ref)}${admCopyBtn(tx.ref, t("Copier la référence"), t("Référence copiée"))}</span>`;
  const submit = (label, ic) => `${cancel()}<button type="submit" class="${btn(approve ? "primary" : "danger")}">${ic ? icon(ic) : ""}${label}</button>`;
  if (tx.type === "retrait") {
    const acc = admAccountValue(tx.payoutAccount), current = admAccountValue(u.payoutAccount), risk = admWithdrawalRisk(tx.userId);
    const changed = !!acc && (current !== acc || (u.payoutMethod || "") !== (tx.method || ""));
    const referrer = u.referredBy ? userById(u.referredBy) : null;
    const first = !!tx.firstWithdrawal, closing = admClosing(tx);
    const clipLinks = risk.clips.slice(0, 3).map((p) => `<li><button type="button" data-action="adm-clip" data-id="${p.id}" class="${btn("link", "", "text-small")}">${bidi(p.title)}</button></li>`).join("");
    const alerts = [
      risk.suspended ? ["danger", t("Compte suspendu : vérifiez la raison de la suspension avant de payer ce retrait.")] : null,
      risk.clips.length ? ["danger", `<p>${t("{clips} à risque élevé, dont les gains sont dans ce solde :", { clips: plural(risk.clips.length, "clip validé", "clips validés") })}</p><ul class="mt-1 grid gap-0.5">${clipLinks}</ul>`] : null,
      acc ? null : ["danger", t("Aucun compte de retrait enregistré avec cette demande : rejetez-la, le clipper en fera une nouvelle avec son compte.")],
      changed ? ["warning", t("Compte de retrait changé depuis cette demande (compte actuel du profil : {account}). Virez sur le compte de la demande, ci-dessus, ou rejetez ce retrait : le clipper en demandera un nouveau.", { account: current ? `<span class="font-mono" dir="ltr">${admAccount(current)}</span>` : t("Aucun compte enregistré") })] : null,
      // Retrait de clôture : sous le minimum, tout le solde ; jamais de prime de parrainage (referralDecision, « closing »).
      closing ? ["info", t("Retrait de clôture : {name} a demandé la suppression de son compte et retire tout son solde, même sous le minimum de retrait.", { name: bidi(u.name) })] : null,
      approve && referrer && first && db.settings.referralBonus > 0
        ? ["info", closing
          ? t("Premier retrait d'un filleul, mais de clôture sous le minimum : son parrain, {name}, ne recevra pas de prime de parrainage.", { name: bidi(referrer.name) })
          : t("Premier retrait d'un filleul : son parrain, {name}, recevra la prime de parrainage de {amount}, sauf si l'un des deux est suspendu, s'ils ont le même compte de retrait ou la même boîte mail, ou si ce filleul a des clips validés à risque élevé.", { name: bidi(referrer.name), amount: da(db.settings.referralBonus) })] : null,
    ];
    return modalShell({
      title: approve ? t("Confirmer le virement") : t("Rejeter le retrait"), description: `${t("Retrait de {amount}", { amount: da(-tx.amount) })} · ${bidi(u.name)}`, form: "adm-tx", live: approve ? "" : "admReason",
      body: `${admRecap([...admRecapHead(approve ? t("Payer le retrait (virement effectué)") : t("Rejeter le retrait"), t("Bénéficiaire"), u),
          [t("Moyen de retrait"), tx.method ? admMethod(tx.method) : admDash],
          [t("Compte"), acc ? `<span class="inline-flex min-w-0 items-center gap-0.5"><span class="truncate font-mono text-small text-fg" dir="ltr">${admAccount(acc)}</span>${admCopyBtn(acc, t("Copier le numéro"), t("Numéro copié"))}</span>` : `<span class="text-danger-fg">${t("Aucun compte enregistré")}</span>`],
          [t("Référence"), ref],
          ...(approve ? [[t("Montant demandé"), money(-tx.amount)], [t("Frais"), tx.fee ? admMuted(tx.fee) : admDash], [t("Net à virer"), money(admNet(tx)), true]]
            : [[t("Rendu au solde du clipper"), money(-tx.amount), true]])])}
        ${admAlerts(alerts)}
        ${approve && risk.any ? admRiskConfirm(t("J'ai examiné ces alertes et je confirme le paiement de ce retrait.")) : ""}
        ${approve ? "" : `<p class="mt-4 text-small text-fg-muted">${t("Rien n'est versé : le montant redevient disponible sur le solde du clipper, qui est prévenu.")}</p>
          <div class="mt-5">${admReasonField("adm-tx-reason", t("Motif du refus"), 300, true, t("Ex. Le compte indiqué est incomplet : vérifiez votre RIB et refaites la demande."), t("Entre 3 et 300 caractères. Le clipper le lit dans sa notification ; il est gardé au journal d'audit."))}</div>`}`,
      footer: submit(approve ? t("Virement effectué") : t("Rejeter le retrait"), approve ? "check" : ""),
    });
  }
  const card_ = admCardOf(tx), credit = u.credit || 0;
  const alerts = [
    approve ? ["warning", t("Vérifiez sur votre relevé que {amount} sont bien arrivés avec la référence {ref} : le crédit est utilisable aussitôt par l'agence.", { amount: da(tx.amount), ref: code(tx.ref) })] : null,
    u.status === "Suspendu" ? ["warning", t("Compte de l'agence suspendu.")] : null,
  ];
  return modalShell({
    title: approve ? t("Confirmer la recharge") : t("Rejeter la recharge"), description: `${t("Recharge de {amount}", { amount: da(tx.amount) })} · ${bidi(u.name)}`, form: "adm-tx", live: approve ? "" : "admReason",
    body: `${admRecap([...admRecapHead(approve ? t("Créditer l'agence (paiement reçu)") : t("Rejeter la recharge"), t("Agence"), u),
        [t("Moyen de paiement"), card_ ? `<span dir="ltr">${esc(card_.brand)} •••• ${esc(card_.last4)}</span>` : tx.method ? admMethod(tx.method) : admDash],
        [t("Référence"), ref],
        ...(approve ? [[t("Crédit actuel de l'agence"), money(credit)], [t("Crédit après confirmation"), money(credit + tx.amount)], [t("Ajouté au crédit de l'agence"), money(tx.amount), true]]
          : [[t("Montant annoncé"), money(tx.amount), true]])])}
      ${admAlerts(alerts)}
      ${approve ? "" : `<p class="mt-4 text-small text-fg-muted">${t("Rien n'est crédité : l'agence est prévenue.")}</p>
        <div class="mt-5">${admReasonField("adm-tx-reason", t("Motif du refus"), 300, true, t("Ex. Aucun virement reçu avec cette référence à ce jour."), t("Entre 3 et 300 caractères. L'agence le lit dans sa notification ; il est gardé au journal d'audit."))}</div>`}`,
    footer: submit(approve ? t("Paiement reçu") : t("Rejeter la recharge"), approve ? "check" : ""),
  });
}

// Approbation d'une campagne : budget et commission débités du crédit de l'agence (avant, après), alertes ; impossible si
// le crédit ne suffit pas. Le montant débité affiché est renvoyé au serveur, qui refuse s'il a changé (setCampaignStatus).
function admApproveModal(m, cancel) {
  const c = campaignById(m.id);
  if (!c) return admGone(t("Campagne introuvable"), t("Cette campagne a été annulée ou supprimée par son agence."));
  if (c.status !== "En attente") return admGone(t("Campagne déjà traitée"), t("Cette campagne a déjà été approuvée ou refusée."));
  const o = c.ownerId ? userById(c.ownerId) : null, cost = admFunding(c.budget, c.commissionRate), credit = o ? o.credit || 0 : 0;
  const short = o ? Math.max(0, cost - credit) : 0, edit = admCampEdit(c, o);
  const alerts = [
    short ? ["danger", `<p><strong class="font-semibold">${t("Crédit de l'agence insuffisant.")}</strong> ${t("{credit} disponibles : il manque {missing}. L'approbation sera possible dès que l'agence aura rechargé son crédit.", { credit: da(credit), missing: `<strong class="font-semibold tabular-nums">${da(short)}</strong>` })}</p>`] : null,
    o && o.status === "Suspendu" ? ["warning", t("Compte de l'agence suspendu.")] : null,
    edit ? ["info", edit.relaunch ? t("Relancée par l'agence le {date} après un refus : vérifiez ses corrections.", { date: date(edit.at) }) : t("Modifiée par l'agence le {date}.", { date: date(edit.at) })] : null,
  ];
  return modalShell({
    title: t("Approuver la campagne"), description: `${admQuoted(c.title)}${o ? ` · ${bidi(o.name)}` : ""}`, form: "adm-camp-approve",
    body: `${admRecap([...(o ? admRecapHead(t("Mettre en ligne et débiter l'agence"), t("Agence débitée"), o) : [[t("Action"), `<span class="font-medium">${t("Mettre en ligne la campagne")}</span>`]]),
        o ? [t("Débité sur"), t("Crédit {brand} de l'agence")] : null,
        [t("Budget de la campagne"), money(c.budget)],
        o ? [t("Commission {brand} ({rate} %)", { rate: c.commissionRate }), money(cost - c.budget)] : null,
        o ? [t("Crédit actuel de l'agence"), money(credit)] : null,
        o && !short ? [t("Crédit après approbation"), money(credit - cost)] : null,
        [t("Débité à l'approbation"), o ? money(cost) : t("Aucun"), true]])}
      ${admAlerts(alerts)}
      <p class="mt-4 text-small text-fg-muted">${t("La campagne est mise en ligne aussitôt : les clippers sont prévenus et peuvent la rejoindre.")}</p>`,
    footer: `${cancel()}<button type="submit" class="${btn("primary")}"${short ? " disabled" : ""}>${icon("check")}${o ? t("Approuver et débiter") : t("Approuver")}</button>`,
  });
}

function adminModal() {
  const m = state.modal;
  if (!m) return "";
  const cancel = (label = t("Annuler")) => `<button type="button" data-action="close-modal" class="${btn("ghost")}">${label}</button>`;

  if (m.type === "adm-lesson") return admLessonModal(m);
  if (m.type === "adm-fin-entry") return admFinEntryModal(m);
  // Équipe (16-equipe.js) : invitation, invitation envoyée, droits et suspension d'un membre.
  if (m.type.startsWith("adm-team-")) return admTeamModal(m, cancel);
  // Vérification des clippers (17-verification.js) : refus ou demande d'informations, avec son texte.
  if (m.type.startsWith("adm-cr-")) return admReviewModal(m, cancel);
  // Suppression d'une leçon : définitive, après confirmation.
  if (m.type === "adm-lesson-delete") {
    const l = admLessonById(m.id);
    if (!l) return admGone(t("Leçon introuvable"), t("Cette leçon a été supprimée."));
    return modalShell({
      title: t("Supprimer la leçon ?"), description: admQuoted(lsText(l.title)),
      body: `<p class="text-sm text-fg-muted">${l.published ? t("Elle disparaît aussitôt de l'Académie des clippers et ses textes sont effacés dans toutes les langues : cette action est définitive.") : t("Ce brouillon est effacé avec ses textes dans toutes les langues : cette action est définitive.")}</p>
        ${l.published ? `<p class="mt-3 text-small text-fg-subtle">${t("Pour la cacher sans la perdre, repassez-la plutôt en brouillon.")}</p>` : ""}`,
      footer: `${cancel()}<button type="button" data-action="adm-lesson-delete-confirm" data-id="${esc(l.id)}" class="${btn("danger")}">${icon("trash")}${t("Supprimer la leçon")}</button>`,
    });
  }
  if (m.type === "adm-camp") return admCampSheet(m);
  if (m.type === "adm-export") return admExportModal(m);
  if (m.type === "adm-clip") return admClipSheet(m);
  // Confirmations des actions sensibles (voir plus haut) : validation d'un clip, retrait ou recharge, approbation d'une campagne.
  if (m.type === "adm-validate") return admValidateModal(m, cancel);
  if (m.type === "adm-tx") return admTxModal(m, cancel);
  if (m.type === "adm-camp-approve") return admApproveModal(m, cancel);
  // Propriété de la vidéo d'un clip déjà validé, que l'API n'a pas vérifiée : confirmée par l'équipe (ses vues
  // supplémentaires sont de nouveau payées). Un clip en attente est confirmé à sa validation (admValidateModal). Le serveur
  // refuse sans cette confirmation (confirmClipOwnership).
  if (m.type === "adm-ownership") {
    const p = db.publications.find((x) => x.id === m.id), c = p && campaignById(p.campaign);
    if (!p || !c) return (!p && admClipFetch(m.id)) || admGone(t("Clip introuvable"), t("Ce clip n'existe plus."));
    return modalShell({
      title: t("Confirmer la propriété de la vidéo"), description: `${admQuoted(p.title)} · ${bidi(admUser(p.userId).name)}`, form: "adm-ownership",
      body: admOwnershipCheck(p, c),
      footer: `${cancel()}<button type="submit" class="${btn("primary")}">${icon("check")}${t("Confirmer la propriété")}</button>`,
    });
  }
  if (m.type === "adm-appeal") return admAppealSheet(m);
  // Preuve d'un recours en grand (image entière, proportions gardées).
  if (m.type === "adm-proof") {
    const a = admAppeals().find((x) => x.id === m.id), p = a && db.publications.find((x) => x.id === a.publicationId);
    if (!a || !a.proof) return admGone(t("Recours introuvable"), t("Ce recours n'existe plus."));
    return modalShell({
      title: t("Preuve du recours"), description: `${p ? `${admQuoted(p.title)} · ` : ""}${bidi(admUser(a.userId).name)}`, size: "xl",
      body: `<div class="grid place-items-center rounded-tile bg-muted"><img src="${esc(a.proof)}" alt="${esc(t("Capture d'écran jointe au recours"))}" class="max-h-[70dvh] w-auto max-w-full object-contain"/></div>`,
      footer: `<button type="button" data-action="close-modal" class="${btn("secondary")}">${t("Fermer")}</button>`,
    });
  }
  // Décision sur un recours : récapitulatif (accepter valide le clip et crédite son gain), alertes, motif obligatoire (3 à
  // 300 caractères, lu par le clipper dans sa notification) ; accepter un clip à propriété non vérifiée ou à risque élevé
  // demande les mêmes cases qu'une validation (le serveur les exige aussi).
  if (m.type === "adm-appeal-decide") {
    const a = admAppeals().find((x) => x.id === m.id), p = a && db.publications.find((x) => x.id === a.publicationId), c = p && campaignById(p.campaign);
    if (!a || !p || !c) return admGone(t("Recours introuvable"), t("Ce recours n'existe plus."));
    const approve = m.decision === "approve", { est, under, blocked } = admClipCheck(p, c), u = admUser(a.userId);
    const ownership = approve && !blocked && p.ownershipToConfirm, risky = approve && !blocked && admIsHighRisk(p.riskScore);
    const alerts = [admClipRiskAlert(p), ownership ? admOwnershipAlert(p) : null, approve && blocked ? ["warning", esc(blocked)] : null];
    return modalShell({
      title: approve ? t("Accepter le recours") : t("Refuser le recours"), description: `${admQuoted(p.title)} · ${bidi(u.name)}`, form: "adm-appeal-decide", live: "admReason",
      body: `${admRecap([...admRecapHead(approve ? t("Accepter le recours et valider le clip") : t("Refuser le recours"), approve ? t("Bénéficiaire") : t("Clipper"), u),
          [t("Vidéo"), admClipAccount(p)],
          [t("Vues relevées"), fmt(p.views)],
          approve ? [t("Gain crédité au clipper"), admClipGain(est, blocked ? "—" : t("Aucun : plafond ou budget atteint")), true]
            : [t("Gain non crédité"), admClipGain(under ? 0 : est, t("— sous le seuil")), true]])}
        ${admAlerts(alerts)}
        <div class="mt-5">${admReasonField("adm-appeal-reason", t("Motif de la décision"), 300, true,
          approve ? t("Ex. Licence de la musique vérifiée : le son est libre de droits.") : t("Ex. La capture ne montre pas la licence du son utilisé."),
          t("Entre 3 et 300 caractères. Le clipper le lit dans sa notification."))}</div>
        ${approve ? "" : `<div class="mt-5">${alertBox("warning", t("Décision définitive : le clip reste refusé et le clipper ne pourra plus le contester."))}</div>`}
        ${ownership ? `<div class="mt-5">${admOwnershipCheck(p, c, { alert: false })}</div>` : ""}
        ${risky ? admRiskConfirm(t("J'ai examiné les signaux de risque de ce clip et je confirme sa validation.")) : ""}`,
      footer: `${cancel()}<button type="submit" class="${btn(approve ? "primary" : "danger")}"${approve && blocked ? " disabled" : ""}>${approve ? `${icon("check")}${t("Accepter et valider le clip")}` : t("Refuser le recours")}</button>`,
    });
  }
  if (m.type === "adm-refuse") {
    const c = campaignById(m.id);
    if (!c) return admGone(t("Campagne introuvable"), t("Cette campagne a été annulée ou supprimée par son agence."));
    const o = c.ownerId ? userById(c.ownerId) : null;
    return modalShell({
      title: t("Refuser la campagne"), description: `${admQuoted(c.title)}${o ? ` · ${bidi(o.name)}` : ""}`, form: "adm-refuse", live: "admReason",
      body: `${admReasonField("adm-refuse-reason", t("Motif du refus"), 300, true, t("Ex. Le plafond par clip est trop élevé pour ce budget."), t("Entre 3 et 300 caractères. L'agence le lit dans sa notification et sur sa campagne."))}
        <div class="mt-4"><p class="text-xs text-fg-subtle">${t("Motifs fréquents")}</p>
          <div class="mt-1.5 flex flex-wrap gap-2" role="group" aria-label="${esc(t("Motifs fréquents"))}">${ADM_CAMP_REASONS.map(([l], i) => `<button type="button" data-action="adm-reason" data-value="${i}" class="${ADM_REASON_CHIP}">${esc(t(l))}</button>`).join("")}</div></div>
        <div class="mt-5">${alertBox("info", t("L'agence est prévenue et peut modifier sa campagne puis la relancer, ou la supprimer. Rien n'est débité de son crédit."))}</div>`,
      footer: `${cancel()}<button type="submit" class="${btn("danger")}">${t("Refuser la campagne")}</button>`,
    });
  }
  // Fin d'une campagne : budget non consommé et sa commission rendus au crédit de l'agence ; les clips encore en attente ne
  // pourront plus être validés (alerte).
  if (m.type === "adm-end") {
    const c = campaignById(m.id);
    if (!c) return admGone(t("Campagne introuvable"), t("Cette campagne n'existe plus."));
    const o = c.ownerId ? userById(c.ownerId) : null, refund = o && c.reserved > 0 ? admEndRefund(c) : 0, unspent = Math.min(refund, Math.max(0, c.budget - c.spent));
    const waiting = admClipStats(c).pending;
    return modalShell({
      title: t("Terminer la campagne ?"), description: `${admQuoted(c.title)}${o ? ` · ${bidi(o.name)}` : ""}`,
      body: `<p class="text-sm text-fg-muted">${t("La campagne disparaît de Découvrir et n'accepte plus de nouveaux clips. Les gains déjà crédités aux clippers restent acquis. Cette action est définitive.")}</p>
        <div class="mt-5">${admRecap([...(o ? admRecapHead(t("Terminer la campagne et rembourser l'agence"), t("Agence"), o) : [[t("Action"), `<span class="font-medium">${t("Terminer la campagne")}</span>`]]),
          ...(refund ? [[t("Budget non consommé"), money(unspent)], [t("Commission correspondante ({rate} %)", { rate: c.commissionRate }), money(refund - unspent)]] : []),
          [t("Rendu au crédit de l'agence"), refund ? money(refund) : t("Aucun"), true]])}</div>
        ${admAlerts([waiting ? ["warning", (waiting === 1 ? t("Un clip est encore en attente : il ne pourra plus être validé une fois la campagne terminée. Examinez-le d'abord.")
          : t("{clips} sont encore en attente : ils ne pourront plus être validés une fois la campagne terminée. Examinez-les d'abord.", { clips: plural(waiting, "clip", "clips") }))] : null])}`,
      footer: `${cancel()}<button type="button" data-action="adm-camp-end-confirm" data-id="${c.id}" class="${btn("danger")}">${t("Terminer la campagne")}</button>`,
    });
  }
  if (m.type === "adm-verify") {
    const u = userById(m.id);
    if (!u) return admGone(t("Compte introuvable"), t("Ce compte n'existe plus."));
    const reject = m.decision !== "revoke";
    return modalShell({
      title: reject ? t("Refuser la demande de badge") : t("Retirer le badge de vérification"), description: bidi(u.name), form: "adm-verify", live: "admReason",
      body: `${reject ? `<div class="mb-4 rounded-tile bg-muted p-3"><p class="text-xs font-medium text-fg-subtle">${t("Message de l'agence")}</p><p class="mt-1 break-words text-small ${u.verificationNote ? "text-fg" : "text-fg-subtle"}" dir="auto">${u.verificationNote ? esc(u.verificationNote) : t("Aucun message joint à la demande.")}</p></div>` : ""}
        ${reject
          ? admReasonField("adm-verify-reason", t("Motif du refus"), 200, true, t("Ex. Impossible de vérifier le registre du commerce de l'agence."), t("Entre 3 et 200 caractères. L'agence pourra faire une nouvelle demande."))
          : admReasonField("adm-verify-reason", `${t("Motif")} ${OPTIONAL}`, 200, false, t("Ex. Informations de l'agence devenues inexactes."), t("Transmis à l'agence s'il est indiqué. Elle pourra demander de nouveau le badge."))}`,
      footer: `${cancel()}<button type="submit" class="${btn("danger")}">${reject ? t("Refuser la demande") : t("Retirer le badge")}</button>`,
    });
  }
  // Suspension : motif obligatoire, gardé au journal d'audit (le titulaire n'en reçoit pas le texte).
  if (m.type === "suspend") {
    const u = userById(m.id);
    if (!u) return "";
    return modalShell({
      title: t("Suspendre ce compte ?"), description: `${bidi(u.name)} · <span dir="ltr">${esc(u.email)}</span>`, form: "adm-suspend", live: "admReason",
      body: `<p class="text-sm text-fg-muted">${t("{name} sera déconnecté immédiatement et ne pourra plus se connecter. Vous pourrez réactiver le compte à tout moment depuis sa fiche ou la liste des utilisateurs.", { name: bidi(u.name) })}</p>
        <div class="mt-5">${admReasonField("adm-suspend-reason", t("Motif de la suspension"), 300, true, t("Ex. Vues achetées sur plusieurs clips (voir leurs fiches)."), t("Entre 3 et 300 caractères. Gardé au journal d'audit pour l'équipe ; il n'est pas envoyé au titulaire du compte."))}</div>`,
      footer: `${cancel()}<button type="submit" class="${btn("danger")}">${t("Suspendre le compte")}</button>`,
    });
  }
  // Suppression d'un compte (anonymisation) : ce qui est effacé et gardé, ce qui l'empêche encore (le bouton reste
  // inactif), motif obligatoire si le titulaire ne l'a pas demandée dans l'application, facultatif sinon. Le serveur
  // revérifie tout sous verrou (services/deletion.ts) et répond 409 si l'état a changé.
  if (m.type === "adm-delete") {
    const u = userById(m.id);
    if (!u) return "";
    if (u.anonymizedAt) return admGone(t("Compte déjà supprimé"), t("Ce compte a déjà été supprimé."));
    const requested = !!u.deletionRequestedAt, blockers = admDeletionBlockersOf(u) || [];
    return modalShell({
      title: t("Supprimer ce compte ?"), description: `${bidi(u.name)} · <span dir="ltr">${esc(u.email)}</span>`, form: "adm-delete", live: "admReason",
      body: `${requested
          ? `<p class="text-sm text-fg-muted">${t("{name} a demandé la suppression de son compte le {date}.", { name: bidi(u.name), date: date(u.deletionRequestedAt) })}</p>`
          : alertBox("warning", t("Le titulaire n'a pas demandé la suppression dans l'application : indiquez d'où vient sa demande (email, courrier) et comment son identité a été vérifiée."))}
        <dl class="mt-4 grid gap-3 rounded-tile bg-subtle p-4 text-small">
          <div><dt class="font-medium text-fg">${t("Effacé")}</dt><dd class="mt-0.5 text-fg-muted">${t("Nom, email, mot de passe, photos, présentation, contact, moyen de retrait, comptes sociaux et connexions : la connexion devient impossible.")}</dd></div>
          <div><dt class="font-medium text-fg">${t("Gardé")}</dt><dd class="mt-0.5 text-fg-muted">${t("Opérations et registre, sous le nom « Compte supprimé » ; factures et reçus avec le nom à leur émission ; clips, contestations, conversations et journal d'audit.")}</dd></div>
        </dl>
        ${blockers.length ? `<div class="mt-4">${alertBox("danger", `<p class="font-medium">${t("Ce compte ne peut pas encore être supprimé :")}</p><div class="mt-2">${deletionBlockerList(blockers, "text-small")}</div>`)}</div>` : ""}
        <div class="mt-5">${admReasonField("adm-delete-reason", requested ? `${t("Motif")} ${OPTIONAL}` : t("Motif de la suppression"), 300, !requested,
          requested ? t("Ex. Demande confirmée par email le 2 décembre.") : t("Ex. Demande reçue par email le 2 décembre, identité vérifiée par téléphone."),
          t("Gardé au journal d'audit. La suppression est définitive : le compte ne pourra pas être récupéré."))}</div>`,
      footer: `${cancel()}<button type="submit" class="${btn("danger")}"${blockers.length ? " disabled" : ""}>${icon("trash")}${t("Supprimer définitivement")}</button>`,
    });
  }
  // Refus d'un clip : récapitulatif (gain non crédité), alertes de risque, motif (un des motifs proposés, lu par le clipper).
  if (m.type === "reject") {
    const p = db.publications.find((x) => x.id === m.id), c = p && campaignById(p.campaign);
    if (!p || !c) return (!p && admClipFetch(m.id)) || admGone(t("Clip introuvable"), t("Ce clip n'existe plus."));
    if (p.status !== "En attente") return admGone(t("Clip déjà traité"), t("Ce clip a déjà été validé ou refusé."));
    const u = admUser(p.userId), { est, under } = admClipCheck(p, c);
    return modalShell({
      title: t("Refuser le clip"), description: t("« {title} » de {name}. Le clipper sera notifié du motif.", { title: bidi(p.title), name: bidi(u.name) }), form: "adm-reject",
      body: `${admRecap([...admRecapHead(t("Refuser le clip"), t("Clipper"), u), [t("Vidéo"), admClipAccount(p)], [t("Vues relevées"), fmt(p.views)],
          [t("Gain non crédité"), admClipGain(under ? 0 : est, under ? t("— sous le seuil") : t("Aucun : plafond ou budget atteint")), true]])}
        ${admAlerts([admClipRiskAlert(p)])}
        <fieldset class="mt-5 grid gap-2"><legend class="mb-1.5 text-small font-medium text-fg">${t("Motif du refus")}</legend>
        ${ADM_CLIP_REASONS.map((r, i) => `<label class="${CHOICE_DANGER}"><input type="radio" name="reason" value="${esc(r)}" ${i === 0 ? "checked autofocus" : ""} class="mt-0.5 size-4 shrink-0 cursor-pointer accent-danger-solid focus-visible:outline-none"/><span class="text-sm font-medium text-fg">${esc(t(r))}</span></label>`).join("")}</fieldset>
        <p class="mt-4 text-small text-fg-muted">${t("Le clipper est prévenu du motif et peut contester ce refus une fois, avec une preuve.")}</p>`,
      footer: `${cancel()}<button type="submit" class="${btn("danger")}">${t("Confirmer le refus")}</button>`,
    });
  }
  if (m.type === "views") {
    const p = db.publications.find((x) => x.id === m.id);
    if (!p) return admClipFetch(m.id);
    const c = campaignById(p.campaign);
    return modalShell({
      title: t("Relever les vues"), description: `${admQuoted(p.title)} · ${bidi(admUser(p.userId).name)}`, form: "adm-views", live: "admViews",
      body: `${field(t("Nombre de vues affiché sur la plateforme"),
          unitInput(`name="views" type="text" value="${fmt(p.views)}" required autofocus autocomplete="off"`, tPlural(p.views, "vue", "vues"), { lg: true }),
          t("Seuil {min} · plafond {max}. Le nombre ne peut pas diminuer.", { min: plural(viewsFor(c, c.minPayout), "vue", "vues"), max: plural(viewsFor(c, c.maxPayout), "vue", "vues") }))}
        <div class="mt-4">${field(`${t("Likes")} ${OPTIONAL}`, `<input name="likes" type="text" inputmode="numeric" value="${typeof p.likes === "number" ? fmt(p.likes) : ""}" autocomplete="off" class="${inputCls} tabular-nums"/>`,
          t("Servent au score de risque : beaucoup de vues pour très peu de likes est suspect."))}</div>
        <div data-live-out>${LIVE.admViews({ views: p.views })}</div>
        ${p.url ? `<p class="mt-4"><a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer" class="${btn("link", "", "text-small")}">${icon("external", "size-4")}${t("Ouvrir le clip sur {platform}", { platform: esc(p.platform) })}</a></p>` : ""}`,
      footer: `${cancel()}<button type="submit" class="${btn("primary")}">${t("Enregistrer")}</button>`,
    });
  }
  if (m.type === "reset-demo") {
    return modalShell({
      title: t("Réinitialiser la démo ?"),
      body: `<p class="text-sm text-fg-muted">${t("Les comptes créés, campagnes, clips et paiements enregistrés dans ce navigateur seront effacés, puis les données d'exemple recréées. Vous serez déconnecté.")}</p>`,
      footer: `${cancel()}<button type="button" data-action="adm-reset-demo-confirm" class="${btn("danger")}">${t("Effacer et recommencer")}</button>`,
    });
  }
  // Campagne créée par l'équipe : même formulaire que l'agence (agency.js : photo, catégories et « Autre », plateformes
  // dont Facebook), avec la marque en plus ; publiée aussitôt, sans crédit d'agence. campaignForm attend des textes traduits.
  if (m.type === "new-campaign") {
    return modalShell({
      title: t("Nouvelle campagne"), description: t("Créée par {brand}, elle est immédiatement visible par les clippers."), size: "xl", form: "adm-campaign", live: "campaign",
      body: campaignForm("adm-campaign", t("Publier la campagne"), t("Campagne gérée directement par {brand} : aucun crédit d'agence n'est prélevé.")),
      footer: `${cancel()}<button type="submit" class="${btn("primary")}">${t("Publier la campagne")}</button>`,
    });
  }
  return "";
}
