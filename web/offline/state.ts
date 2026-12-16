// Données renvoyées par GET /api/state : même forme que lib/server/services/state.ts.
import { getSettings, newestFirst, type Store, type UserRow } from "./db";
import { balances, clipperReviewHistory, withdrawalTotals } from "./services";
import { inferLink, type LinkContext } from "../../lib/server/links";
import { OAUTH_PROVIDERS } from "../../lib/server/validation";
import { isTeamCampaign, messageThreads, platformAccounting, type Tally } from "../../lib/server/rules";
import { adminWorkingSet, campaignClipStats, clipCounts, NO_CLIP_STATS, pendingUnderThreshold, publicationViews } from "./clip-pages";
import { adminUserViews, adminUserWorkingSet, fullUser, publicUser, socialOf, userCounts } from "./user-pages";
import { pendingTransactions, transactionViews } from "./transaction-pages";
import { leaderboardState } from "./leaderboard";
import { referralState } from "./referrals";
import { academyState } from "./academy";
import { lastJobRun, simulatedPlatforms, TRACK_EVERY_HOURS, VIEWS_JOB } from "./tracking";

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Profil public d'une agence (organisatrice de campagnes) : aucune donnée privée (email, contact, crédit). */
function publicAgency(u: UserRow) {
  return { id: u.id, name: u.name, avatar: u.avatar, cover: u.cover, verified: u.verification === "verified", country: u.country, bio: u.bio, joined: day(u.createdAt) };
}

/** Série quotidienne sur 30 jours (jours UTC, comme le serveur). */
function daily30(rows: { at: number; v: number }[]) {
  const map = new Map<string, number>();
  for (const r of rows) map.set(day(r.at), (map.get(day(r.at)) ?? 0) + r.v);
  return Array.from({ length: 30 }, (_, i) => map.get(day(Date.now() - (29 - i) * 86_400_000)) ?? 0);
}

/**
 * Tout ce que l'interface affiche pour l'utilisateur connecté, filtré selon son rôle.
 * Un clipper ne voit que ses données, une agence ses campagnes et les compteurs des clips reçus, l'admin tout.
 */
export function stateFor(db: Store, user: UserRow) {
  const settings = getSettings(db);
  const isAdmin = user.role === "admin", isAgency = user.role === "agence", isClipper = user.role === "clipper";

  const campaignRows = newestFirst(db.campaigns.filter((c) => (isAdmin ? true : isAgency ? c.ownerId === user.id : ["Active", "En pause", "Terminée"].includes(c.status))));
  const campaignIds = new Set(campaignRows.map((c) => c.id));
  const clippersOf = new Map<string, number>();
  for (const m of db.members) if (m.joined && campaignIds.has(m.campaignId)) clippersOf.set(m.campaignId, (clippersOf.get(m.campaignId) ?? 0) + 1);

  // Clips : les siens pour un clipper. Une agence n'en reçoit ici que les compteurs de chaque campagne (clipStats) : ses
  // clips reçus arrivent page par page (GET /api/agency/clips) ; l'équipe, les compteurs et les clips dont ses pages ont
  // besoin d'emblée (plus bas) : ses listes arrivent page par page (GET /api/admin/clips, clip-pages.ts), comme sur le serveur.
  const pubRows = isClipper ? newestFirst(db.publications.filter((p) => p.userId === user.id)) : [];

  // Conversations de campagne : les siennes (clipper, campagnes visibles), celles de ses campagnes (agence), celles des
  // campagnes de LOOP (admin).
  const roleOf = new Map(db.users.map((u) => [u.id, u.role]));
  const threadCampaigns = new Set(isAdmin ? campaignRows.filter((c) => isTeamCampaign(c.ownerId, c.ownerId ? roleOf.get(c.ownerId) : null)).map((c) => c.id) : campaignIds);
  const msgRows = db.messages.filter((m) => threadCampaigns.has(m.campaignId) && (!isClipper || m.clipperId === user.id));

  // Utilisateurs visibles : les auteurs des conversations pour une agence (ceux de ses clips arrivent avec leurs pages),
  // soi-même pour un clipper. L'équipe reçoit plus bas les comptes que ses données nomment (adminUserWorkingSet) ; sa liste
  // des comptes arrive page par page (GET /api/admin/users, user-pages.ts), comme sur le serveur.
  const authors = new Set(isAgency ? msgRows.map((m) => m.clipperId) : []);
  const userRows = isAdmin ? [] : db.users.filter((u) => u.id === user.id || authors.has(u.id));

  // Clipper : les agences qui organisent les campagnes visibles (page « Agences » de l'espace Clipper).
  const ownerIds = new Set(isClipper ? campaignRows.flatMap((c) => (c.ownerId ? [c.ownerId] : [])) : []);
  const agencyRows = db.users.filter((u) => ownerIds.has(u.id));

  // Opérations : pour un clipper ou une agence, ses plus récentes et toutes celles encore en cours quel que soit leur âge ;
  // pour l'équipe, celles en cours seulement, son historique arrivant page par page (transaction-pages.ts), comme le serveur.
  const scopedTx = isAdmin ? [] : newestFirst(db.transactions.filter((t) => t.userId === user.id));
  const recentTx = scopedTx.slice(0, 200), shownTx = new Set(recentTx.map((t) => t.id));
  const txRows = isAdmin ? pendingTransactions(db) : [...recentTx, ...scopedTx.filter((t) => t.status === "En cours" && !shownTx.has(t.id))];
  const notifRows = newestFirst(db.notifications.filter((n) => n.userId === user.id)).slice(0, 30);
  const activityRows = isAdmin ? newestFirst(db.activity).slice(0, 30) : [];

  const mine = isClipper ? db.members.filter((m) => m.userId === user.id) : [];
  const since = Date.now() - 30 * 86_400_000;

  // Admin : dernier relevé des vues (même forme que le serveur).
  const viewsRun = isAdmin ? lastJobRun(db, VIEWS_JOB) : null;
  // Recours contre un clip refusé : les siens pour un clipper, tous pour l'admin (avec l'auteur de la décision) ; aucun pour une agence.
  const appealRows = newestFirst(db.appeals.filter((a) => isAdmin || (isClipper && a.userId === user.id)));
  // Équipe : clips des recours et des retraits à risque (adminWorkingSet), compteurs de tous les clips et de chaque campagne.
  // Agence : compteurs des clips de chacune de ses campagnes.
  const adminClips = isAdmin ? adminWorkingSet(db) : [];
  const clipStats = isAdmin ? campaignClipStats(db) : isAgency ? campaignClipStats(db, campaignIds) : null;
  // Classement hebdomadaire (clippers et admin) : semaine en cours en direct, dernière semaine clôturée ; historique pour l'admin.
  const leaderboard = isClipper || isAdmin ? leaderboardState(db, user, settings.weeklyPrizes) : null;
  // Équipe : comptes que ses données nomment (opérations, recours et leur décideur, clips, conversations, classement), avec
  // toutes les agences, les admins et les parrains (adminUserWorkingSet).
  const lbPeople = leaderboard ? [...leaderboard.top, ...(leaderboard.last?.winners ?? []), ...(leaderboard.history ?? []).flatMap((w) => w.winners)] : [];
  const adminUsers = isAdmin ? adminUserViews(db, adminUserWorkingSet(db, [
    ...txRows.map((t) => t.userId), ...appealRows.flatMap((a) => [a.userId, a.decidedBy ?? ""]), ...adminClips.map((p) => p.userId),
    ...msgRows.flatMap((m) => [m.clipperId, m.senderId]), ...lbPeople.map((r) => r.userId),
  ])) : [];

  // Séries des graphiques.
  let series: { daily: number[]; label: string };
  if (isAdmin) {
    series = { daily: daily30(db.users.filter((u) => u.role !== "admin" && u.createdAt >= since).map((u) => ({ at: u.createdAt, v: 1 }))), label: "Inscriptions par jour" };
  } else {
    // Agence : gains versés pour les clips de ses campagnes.
    const received = new Set(isAgency ? db.publications.filter((p) => campaignIds.has(p.campaignId)).map((p) => p.id) : []);
    const gains = db.transactions.filter((t) => t.type === "gain" && t.createdAt >= since && (isAgency ? t.publicationId !== null && received.has(t.publicationId) : t.userId === user.id));
    series = { daily: daily30(gains.map((t) => ({ at: t.createdAt, v: t.amount }))), label: isAgency ? "Budget consommé par jour (DA)" : "Gains par jour (DA)" };
  }

  // Soldes : pour soi-même (clipper) ; ceux des clippers vus par l'équipe avec leur compte (adminUserViews).
  const balanceTargets = user.role === "clipper" ? [user] : [];
  const balanceOf = new Map(balanceTargets.map((u) => [u.id, balances(db, u.id)]));

  // Notifications antérieures aux liens (ancienne copie du navigateur) : lien déduit du texte (voir inferLink). Équipe :
  // l'opération citée par sa référence est cherchée parmi toutes (le serveur lit en base celles que citent ses notifications).
  const linkCtx: LinkContext = { campaigns: campaignRows, publications: pubRows, transactions: isAdmin ? db.transactions : txRows };

  // Comptes Google, Apple, Discord reliés ; hasPassword faux pour un compte créé avec l'un d'eux, tant qu'il n'a pas défini de mot de passe.
  const linked = new Set(db.oauth.filter((a) => a.userId === user.id).map((a) => a.provider));

  return {
    me: {
      ...fullUser(user), hasPassword: user.passwordHash !== "", providers: OAUTH_PROVIDERS.filter((p) => linked.has(p)),
      favorites: mine.filter((m) => m.favorite).map((m) => m.campaignId), joinedCampaigns: mine.filter((m) => m.joined).map((m) => m.campaignId), ...(balanceOf.get(user.id) ?? {}),
      // Clipper : historique de l'examen de son profil (sans les noms de l'équipe), comme le serveur.
      ...(isClipper ? { socialAccounts: socialOf(db, user.id), verificationHistory: clipperReviewHistory(db, user.id), ...withdrawalTotals(db, user.id) } : {}),
    },
    settings: { maintenance: settings.maintenance, signupsOpen: settings.signupsOpen, announcement: settings.announcement, minAge: settings.minAge, minWithdraw: settings.minWithdraw, commissionRate: settings.commissionRate, minBudget: settings.minBudget, holdDays: settings.holdDays, earningDays: settings.earningDays, instantFeePercent: settings.instantFeePercent, instantMinFee: settings.instantMinFee, weeklyPrizes: settings.weeklyPrizes, referralBonus: settings.referralBonus },
    users: isAdmin ? adminUsers : userRows.map((u) => ({
      ...(u.id === user.id ? fullUser(u) : publicUser(u)), ...(balanceOf.get(u.id) ?? {}),
      ...(u.role === "clipper" && u.id === user.id ? { socialAccounts: socialOf(db, u.id) } : {}),
    })),
    // Équipe : nombre de comptes par rôle et de clippers suspendus.
    ...(isAdmin ? { userCounts: userCounts(db) } : {}),
    campaigns: campaignRows.map((c) => ({
      id: c.id, ownerId: c.ownerId, title: c.title, brand: c.brand, category: c.category, rate: c.rate, budget: c.budget, spent: c.spent,
      minPayout: c.minPayout, maxPayout: c.maxPayout, capScope: c.capScope, commissionRate: c.commissionRate, reserved: c.reserved, status: c.status, top: c.top,
      emoji: c.emoji, gradient: c.gradient, platforms: c.platforms, rules: c.rules, image: c.image, reviewNote: c.reviewNote,
      createdAt: day(c.createdAt), updatedAt: new Date(c.updatedAt).toISOString(), startedAt: c.startedAt === null ? null : new Date(c.startedAt).toISOString(), clippers: clippersOf.get(c.id) ?? 0,
      // Équipe, agence : clips reçus de la campagne, par statut, et vues des clips validés (ses clips arrivent page par page).
      ...(clipStats ? { clipStats: clipStats.get(c.id) ?? NO_CLIP_STATS } : {}),
    })),
    agencies: agencyRows.map(publicAgency).sort((a, b) => a.name.localeCompare(b.name, "fr") || a.id.localeCompare(b.id)),
    // Score de risque, signaux, historique et propriété de la vidéo (ownershipToConfirm : à confirmer par l'équipe) : pour
    // l'admin seulement (publicationViews). Agence : aucun (ses clips reçus arrivent page par page).
    publications: (isAdmin ? adminClips : pubRows).map(publicationViews(db, isAdmin)),
    // Équipe : nombre de clips par statut, vues des clips validés, clips en attente sous le seuil de paiement.
    ...(isAdmin ? { clipCounts: { ...clipCounts(db.publications), under: pendingUnderThreshold(db) } } : {}),
    appeals: appealRows.map((a) => ({
      id: a.id, publicationId: a.publicationId, userId: a.userId, message: a.message, proof: a.proof, status: a.status, decisionNote: a.decisionNote,
      decidedAt: a.decidedAt === null ? null : new Date(a.decidedAt).toISOString(), createdAt: new Date(a.createdAt).toISOString(), ...(isAdmin ? { decidedBy: a.decidedBy } : {}),
    })),
    threads: messageThreads(msgRows, isClipper),
    transactions: transactionViews(db, txRows, isAdmin),
    notifications: notifRows.map((n) => ({ id: n.id, icon: n.icon, text: n.text, link: n.link ?? inferLink(user.role, n.text, linkCtx), unread: !n.read, at: new Date(n.createdAt).toISOString() })),
    activity: activityRows.map((a) => ({ icon: a.icon, text: a.text, at: new Date(a.createdAt).toISOString() })),
    series,
    // Paiement en ligne des recharges : toujours simulé hors ligne (page de paiement simulée de l'app).
    ...(isAdmin || isAgency ? { payments: { simulated: true } } : {}),
    ...(leaderboard ? { leaderboard } : {}),
    // Parrainage (clipper) : son code, ses filleuls (nom, inscription, premier retrait) et les primes reçues.
    ...(isClipper ? { referral: referralState(db, user) } : {}),
    // Académie : leçons publiées pour un clipper ; toutes (brouillons et corps brut pour l'éditeur) pour l'admin.
    ...(isClipper || isAdmin ? { lessons: academyState(db, user) } : {}),
    // Relevé des vues (admin) : dernière exécution, son bilan, plateformes en mode simulé (toutes, hors ligne).
    ...(isAdmin ? { tracking: { everyHours: TRACK_EVERY_HOURS, lastRunAt: viewsRun ? new Date(viewsRun.lastRunAt).toISOString() : null, summary: viewsRun?.summary ?? null, simulated: simulatedPlatforms(), unconfigured: [], unavailable: [], manualViews: [] } } : {}),
    // Comptabilité de LOOP (admin, vue d'ensemble) : commissions, primes, parrainages et campagnes de l'équipe.
    ...(isAdmin ? { accounting: accountingState(db) } : {}),
  };
}

/**
 * Comptabilité de LOOP pour l'admin (platformAccounting) : commissions des campagnes d'agences, primes du
 * classement et de parrainage versées (les gains référencés par weeklyAwards et referralRewards), gains versés sur les
 * campagnes de l'équipe (isTeamCampaign).
 */
export function accountingState(db: Store) {
  const tally = (ids: (string | null)[]): Tally => {
    const paid = db.transactions.filter((t) => ids.includes(t.id) && t.status !== "Refusé");
    return { amount: paid.reduce((s, t) => s + t.amount, 0), count: paid.length };
  };
  const roleOf = new Map(db.users.map((u) => [u.id, u.role]));
  const rows = db.campaigns.map((c) => ({ team: isTeamCampaign(c.ownerId, c.ownerId ? roleOf.get(c.ownerId) : null), spent: c.spent, commissionRate: c.commissionRate }));
  return platformAccounting(rows, tally(db.weeklyAwards.map((a) => a.transactionId)), tally(db.referralRewards.map((r) => r.transactionId)));
}

/** Données publiques de la page d'accueil et des écrans de connexion (aucune connexion requise). */
export function publicState(db: Store) {
  const settings = getSettings(db);
  const campaigns = newestFirst(db.campaigns.filter((c) => c.status === "Active"))
    .sort((a, b) => Number(b.top) - Number(a.top))
    .slice(0, 12);
  return {
    settings: { maintenance: settings.maintenance, signupsOpen: settings.signupsOpen, announcement: settings.announcement, minAge: settings.minAge },
    campaigns: campaigns.map((c) => ({ id: c.id, title: c.title, brand: c.brand, category: c.category, rate: c.rate, budget: c.budget, spent: c.spent, minPayout: c.minPayout, maxPayout: c.maxPayout, emoji: c.emoji, gradient: c.gradient, image: c.image, top: c.top, platforms: c.platforms, createdAt: day(c.createdAt) })),
    // Hors ligne, les trois connexions sont proposées (simulées, voir POST /api/auth/oauth/demo).
    oauth: [...OAUTH_PROVIDERS],
  };
}
