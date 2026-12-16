import { and, desc, eq, gte, inArray, ne, or, sql } from "drizzle-orm";
import { getDb, schema, type Db } from "../db";
import type { User } from "../auth";
import { getSettings } from "../settings";
import { balancesOf, withdrawalTotals } from "./money";
import { notFound } from "../http";
import { inferLink, type LinkContext } from "../links";
import { configuredProviders } from "../oauth";
import { chargilyConfigured } from "../chargily";
import { simulationAllowed } from "../simulation";
import { OAUTH_PROVIDERS } from "../validation";
import { PLATFORMS } from "../gradients";
import { socialView } from "./social";
import { adminWorkingSet, campaignClipStats, clipCounts, NO_CLIP_STATS, pendingUnderThreshold, publicationView } from "./clip-pages";
import { adminUserViews, adminUserWorkingSet, fullUser, publicUser, teamUserView, userCounts } from "./user-pages";
import { pendingTransactions, transactionViews } from "./transaction-pages";
import { dailyGains, isTeamCampaign, messageThreads, platformAccounting, RISK_WINDOW_DAYS, utcDay } from "../rules";
import { manualViewsPlatforms, simulatedPlatforms, TRACK_EVERY_HOURS, unavailablePlatforms, unconfiguredPlatforms, VIEWS_JOB } from "./tracking";
import { leaderboardState } from "./leaderboard";
import { referralState } from "./referrals";
import { consentState } from "./consent";
import { closingRequested, deletionBlockers } from "./deletion";
import { clipperReviewHistory } from "./clipper-review";
import { academyState } from "./academy";
import { alertRecipients, recentServerErrors } from "../monitoring";
import { teamCan, type TeamAccess } from "../team";

const day = (d: Date) => d.toISOString().slice(0, 10);

type UserRow = typeof schema.users.$inferSelect;
type CampaignRow = typeof schema.campaigns.$inferSelect;

/** Profil public d'une agence (organisatrice de campagnes) : aucune donnée privée (email, contact, crédit). */
function publicAgency(u: UserRow) {
  return { id: u.id, name: u.name, country: u.country, bio: u.bio, joined: day(u.createdAt), avatar: u.avatar, cover: u.cover, verified: u.verification === "verified" };
}

/**
 * Campagne vue par un clipper : ce que ses pages affichent (organisatrice, tarif, seuil et plafond, budget restant, règles,
 * plateformes, photo), sans le financement entre l'agence et LOOP (commission, montant réservé) ni le suivi de
 * l'équipe (motif de refus, dates de mise en ligne et de modification). Liste fermée : une nouvelle colonne n'est pas
 * envoyée aux clippers sans être ajoutée ici.
 */
function clipperCampaign(c: CampaignRow, clippers: number) {
  return {
    id: c.id, ownerId: c.ownerId, title: c.title, brand: c.brand, category: c.category, rate: c.rate, budget: c.budget, spent: c.spent,
    minPayout: c.minPayout, maxPayout: c.maxPayout, capScope: c.capScope, status: c.status, top: c.top, emoji: c.emoji, gradient: c.gradient,
    platforms: c.platforms, rules: c.rules, image: c.image, createdAt: day(c.createdAt), clippers,
  };
}

/**
 * Opérations envoyées avec l'état d'un clipper ou d'une agence : ses plus récentes (et toutes celles en cours). L'équipe
 * ne reçoit que celles en cours ; son historique arrive page par page (services/transaction-pages.ts).
 */
export const RECENT_TRANSACTIONS = 200;

/** Série quotidienne sur 30 jours à partir de lignes { d: 'YYYY-MM-DD', v }. */
function daily30(rows: { d: string; v: number }[]) {
  const map = new Map(rows.map((r) => [r.d, Number(r.v)]));
  return Array.from({ length: 30 }, (_, i) => map.get(day(new Date(Date.now() - (29 - i) * 86_400_000))) ?? 0);
}

/**
 * Tout ce que l'interface affiche pour l'utilisateur connecté, filtré selon son rôle.
 * Un clipper ne voit que ses données, une agence ses campagnes et les compteurs des clips reçus, l'admin tout. Un membre
 * de l'équipe aux droits limités (lib/server/team.ts) reçoit les campagnes, leurs compteurs et le classement, et seulement
 * les données de ses domaines (can) ; les données de la vue d'ensemble (activité, inscriptions, erreurs du serveur,
 * comptabilité) vont à l'accès complet (full).
 */
export async function stateFor(user: User) {
  const db = await getDb();
  const settings = await getSettings();
  const isAdmin = user.role === "admin", isAgency = user.role === "agence", isClipper = user.role === "clipper";
  const can = (...areas: TeamAccess[]) => isAdmin && teamCan(user.teamRights, ...areas), full = can("complet");
  const C = schema.campaigns, P = schema.publications, T = schema.transactions, M = schema.campaignMembers;

  const campaignRows = await db.select().from(C).where(
    isAdmin ? undefined : isAgency ? eq(C.ownerId, user.id) : inArray(C.status, ["Active", "En pause", "Terminée"]),
  ).orderBy(desc(C.createdAt));
  const campaignIds = campaignRows.map((c) => c.id);

  const memberCounts = campaignIds.length
    ? await db.select({ id: M.campaignId, n: sql<number>`count(*)` }).from(M).where(and(inArray(M.campaignId, campaignIds), eq(M.joined, true))).groupBy(M.campaignId)
    : [];
  const clippersOf = new Map(memberCounts.map((r) => [r.id, Number(r.n)]));

  // Clips : les siens pour un clipper. Une agence n'en reçoit ici que les compteurs de chaque campagne (clipStats, plus
  // bas) : ses clips reçus arrivent page par page (GET /api/agency/clips) ; l'équipe, les compteurs et les clips dont ses
  // pages ont besoin d'emblée (plus bas) : ses listes arrivent page par page (GET /api/admin/clips, services/clip-pages.ts).
  const pubRows = isClipper ? await db.select().from(P).where(eq(P.userId, user.id)).orderBy(desc(P.createdAt)) : [];

  // Conversations de campagne : les siennes pour un clipper (campagnes qu'il voit), celles de ses campagnes pour une
  // agence, celles des campagnes de LOOP pour l'admin (une agence répond seule à ses clippers).
  const MS = schema.messages;
  let msgRows: (typeof MS.$inferSelect)[] = [];
  if (isClipper) msgRows = (await db.select().from(MS).where(eq(MS.clipperId, user.id))).filter((m) => campaignIds.includes(m.campaignId));
  else if (isAgency) msgRows = campaignIds.length ? await db.select().from(MS).where(inArray(MS.campaignId, campaignIds)) : [];
  else if (can("messages")) {
    const admins = new Set((await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.role, "admin"))).map((r) => r.id));
    const team = campaignRows.filter((c) => isTeamCampaign(c.ownerId, c.ownerId && admins.has(c.ownerId) ? "admin" : null)).map((c) => c.id);
    msgRows = team.length ? await db.select().from(MS).where(inArray(MS.campaignId, team)) : [];
  }

  // Utilisateurs visibles : les auteurs des conversations pour une agence (ceux de ses clips arrivent avec leurs pages),
  // soi-même pour un clipper. L'équipe reçoit plus bas les comptes que ses données nomment (adminUserWorkingSet) ; sa liste
  // des comptes arrive page par page (GET /api/admin/users, services/user-pages.ts).
  const seenIds = isAgency ? [...new Set(msgRows.map((m) => m.clipperId))] : [];
  const userRows = isAdmin ? []
    : await db.select().from(schema.users).where(or(eq(schema.users.id, user.id), seenIds.length ? inArray(schema.users.id, seenIds) : sql`false`));

  // Clipper : les agences qui organisent les campagnes visibles (page « Agences » de l'espace Clipper).
  const ownerIds = isClipper ? [...new Set(campaignRows.flatMap((c) => (c.ownerId ? [c.ownerId] : [])))] : [];
  const agencyRows = ownerIds.length ? await db.select().from(schema.users).where(inArray(schema.users.id, ownerIds)) : [];

  // Opérations : pour un clipper ou une agence, ses plus récentes et toutes celles encore en cours quel que soit leur âge
  // (l'agence voit son crédit en attente, le clipper son retrait en cours) ; pour l'équipe, celles en cours seulement, sa
  // file à traiter quel que soit leur âge : son historique arrive page par page (GET /api/admin/transactions,
  // services/transaction-pages.ts). Les plus récentes d'abord.
  let txRows: (typeof T.$inferSelect)[];
  if (isAdmin) txRows = can("argent") ? await pendingTransactions(db) : [];
  else {
    const recentTx = await db.select().from(T).where(eq(T.userId, user.id)).orderBy(desc(T.createdAt)).limit(RECENT_TRANSACTIONS);
    const shownTx = new Set(recentTx.map((t) => t.id));
    const olderPending = (await db.select().from(T).where(and(eq(T.userId, user.id), eq(T.status, "En cours")))).filter((t) => !shownTx.has(t.id));
    txRows = [...recentTx, ...olderPending].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }
  const notifRows = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, user.id)).orderBy(desc(schema.notifications.createdAt)).limit(30);
  const activityRows = full ? await db.select().from(schema.activity).orderBy(desc(schema.activity.createdAt)).limit(30) : [];

  const mine = isClipper ? await db.select().from(M).where(eq(M.userId, user.id)) : [];
  // Comptes sociaux : les siens pour un clipper, dans l'ordre des plateformes (l'équipe : avec chaque compte, adminUserViews).
  const SA = schema.socialAccounts;
  const socialRows = isClipper ? await db.select().from(SA).where(eq(SA.userId, user.id)) : [];
  const socialOf = (id: string) => socialRows.filter((a) => a.userId === id).sort((a, b) => PLATFORMS.indexOf(a.platform) - PLATFORMS.indexOf(b.platform)).map(socialView);
  // Comptes Google, Apple ou Discord reliés (Paramètres), dans l'ordre des boutons ; hasPassword : faux pour un compte créé par l'un d'eux sans mot de passe.
  const providers = (await db.select({ provider: schema.oauthAccounts.provider }).from(schema.oauthAccounts).where(eq(schema.oauthAccounts.userId, user.id))).map((r) => r.provider);
  const since = new Date(Date.now() - 30 * 86_400_000);

  // Admin : dernier relevé automatique. L'historique jour par jour d'un clip est envoyé à part (clipHistory).
  const [viewsRun] = can("clips") ? await db.select().from(schema.jobRuns).where(eq(schema.jobRuns.name, VIEWS_JOB)) : [];
  // Recours contre un clip refusé : les siens pour un clipper, tous pour l'admin (avec l'auteur de la décision) ; aucun
  // pour une agence (message et preuve restent entre le clipper et l'équipe).
  const A = schema.appeals;
  const appealRows = can("clips") ? await db.select().from(A).orderBy(desc(A.createdAt))
    : isClipper ? await db.select().from(A).where(eq(A.userId, user.id)).orderBy(desc(A.createdAt)) : [];
  // Équipe : clips des recours (Modération des clips) et des retraits à risque (Modération des clips, Paiements et
  // finances : adminWorkingSet), compteurs de tous les clips et de chaque campagne.
  // Agence : compteurs des clips de chacune de ses campagnes.
  const adminClips = can("clips", "argent") ? await adminWorkingSet(db, appealRows.map((a) => a.publicationId)) : [];
  const clipStats = isAdmin ? await campaignClipStats(db) : isAgency ? await campaignClipStats(db, campaignIds) : null;
  // Classement hebdomadaire (clippers et admin) : semaine en cours en direct, dernière semaine clôturée ; historique pour l'admin.
  const leaderboard = isClipper || isAdmin ? await leaderboardState(user, settings.weeklyPrizes) : null;
  // Équipe : comptes que ses données nomment (opérations, recours et leur décideur, clips, conversations, classement), avec
  // toutes les agences, les admins et les parrains ; nombre de comptes par rôle (userCounts).
  const lbPeople = leaderboard ? [...leaderboard.top, ...(leaderboard.last?.winners ?? []), ...(leaderboard.history ?? []).flatMap((w) => w.winners)] : [];
  // Membre limité : sans les suppressions demandées hors du domaine Utilisateurs, et comptes réduits à leur profil hors
  // des domaines Utilisateurs et Paiements (teamUserView).
  const adminUsers = isAdmin ? (await adminUserViews(db, await adminUserWorkingSet(db, [
    ...txRows.map((t) => t.userId), ...appealRows.flatMap((a) => [a.userId, a.decidedBy ?? ""]), ...adminClips.map((p) => p.userId),
    ...msgRows.flatMap((m) => [m.clipperId, m.senderId]), ...lbPeople.map((r) => r.userId),
  ], { deletions: can("comptes") }))).map((u) => teamUserView(u, user.teamRights)) : [];

  // Séries des graphiques.
  let series: { daily: number[]; label: string };
  if (isAdmin) {
    const rows = !full ? [] : await db.select({ d: sql<string>`to_char(${schema.users.createdAt}, 'YYYY-MM-DD')`, v: sql<number>`count(*)` }).from(schema.users).where(and(ne(schema.users.role, "admin"), gte(schema.users.createdAt, since))).groupBy(sql`1`);
    series = { daily: daily30(rows), label: "Inscriptions par jour" };
  } else {
    // Agence : gains versés pour les clips de ses campagnes.
    const received = isAgency && campaignIds.length ? inArray(T.publicationId, db.select({ id: P.id }).from(P).where(inArray(P.campaignId, campaignIds))) : sql`false`;
    const rows = await db.select({ d: sql<string>`to_char(${T.createdAt}, 'YYYY-MM-DD')`, v: sql<number>`sum(${T.amount})` }).from(T)
      .where(and(eq(T.type, "gain"), gte(T.createdAt, since), isAgency ? received : eq(T.userId, user.id)))
      .groupBy(sql`1`);
    series = { daily: daily30(rows), label: isAgency ? "Budget consommé par jour (DA)" : "Gains par jour (DA)" };
  }

  // Soldes : pour soi-même (clipper) ; ceux des clippers vus par l'équipe avec leur compte (adminUserViews).
  const balanceTargets = user.role === "clipper" ? [user] : [];
  const balanceOf = await balancesOf(db, balanceTargets.map((u) => u.id));
  const consent = await consentState(db, user, settings.minAge);

  // Notifications antérieures aux liens : lien déduit du texte (voir inferLink). Équipe : les opérations que leur texte
  // cite par leur référence (« réf. … »), lues en base, l'état ne lui envoyant que celles en cours.
  const cited = isAdmin ? notifRows.flatMap((n) => (n.link ? [] : [/\(réf\. ([^)]+)\)\.$/.exec(n.text)?.[1] ?? ""])).filter(Boolean) : [];
  const linkCtx: LinkContext = { campaigns: campaignRows, publications: pubRows, transactions: cited.length ? [...txRows, ...await db.select().from(T).where(inArray(T.ref, cited))] : txRows };

  return {
    me: {
      ...fullUser(user), favorites: mine.filter((m) => m.favorite).map((m) => m.campaignId), joinedCampaigns: mine.filter((m) => m.joined).map((m) => m.campaignId),
      ...(balanceOf.get(user.id) ?? {}), hasPassword: user.passwordHash !== "", providers: OAUTH_PROVIDERS.filter((p) => providers.includes(p)),
      // Équipe : ses droits (null : accès complet), qui décident des pages affichées (web/src/admin).
      ...(isAdmin ? { teamRights: user.teamRights } : {}),
      // Clipper : historique de l'examen de son profil par l'équipe (décisions, ses réponses, justificatifs), sans les noms de
      // l'équipe ; ses retraits versés et en cours (withdrawn, withdrawing : portefeuille).
      ...(isClipper ? { socialAccounts: socialOf(user.id), verificationHistory: await clipperReviewHistory(db, user.id), ...(await withdrawalTotals(db, user.id)) } : {}),
      // Conditions d'utilisation (clipper, agence) : à accepter avant tout (écran des conditions), ou date de l'acceptation.
      ...(consent ? { consent } : {}),
      // Suppression demandée (Paramètres) : ce qui l'empêche encore, pour que le titulaire sache quoi faire, et si elle est
      // devenue définitive (deletionFinal : retrait de clôture demandé, elle ne peut plus être annulée).
      ...(user.deletionRequestedAt && !isAdmin ? {
        deletionBlockers: await deletionBlockers(db, user, settings), deletionFinal: await closingRequested(db, user.id, user.deletionRequestedAt),
      } : {}),
    },
    settings: { maintenance: settings.maintenance, signupsOpen: settings.signupsOpen, announcement: settings.announcement, minAge: settings.minAge, minWithdraw: settings.minWithdraw, commissionRate: settings.commissionRate, minBudget: settings.minBudget, holdDays: settings.holdDays, earningDays: settings.earningDays, instantFeePercent: settings.instantFeePercent, instantMinFee: settings.instantMinFee, weeklyPrizes: settings.weeklyPrizes, referralBonus: settings.referralBonus },
    users: isAdmin ? adminUsers : userRows.map((u) => ({
      ...(u.id === user.id ? fullUser(u) : publicUser(u)), ...(balanceOf.get(u.id) ?? {}),
      ...(u.role === "clipper" && u.id === user.id ? { socialAccounts: socialOf(u.id) } : {}),
    })),
    // Équipe : nombre de comptes par rôle et de clippers suspendus (vue d'ensemble, liste des utilisateurs).
    ...(can("comptes") ? { userCounts: await userCounts(db) } : {}),
    // clipStats (équipe, agence) : clips reçus de la campagne, par statut, et vues des clips validés (ses clips arrivent page
    // par page).
    campaigns: campaignRows.map((c) => (isClipper ? clipperCampaign(c, clippersOf.get(c.id) ?? 0)
      : { ...c, createdAt: day(c.createdAt), updatedAt: c.updatedAt.toISOString(), startedAt: c.startedAt?.toISOString() ?? null, clippers: clippersOf.get(c.id) ?? 0,
        ...(clipStats ? { clipStats: clipStats.get(c.id) ?? NO_CLIP_STATS } : {}) })),
    agencies: agencyRows.map(publicAgency).sort((a, b) => a.name.localeCompare(b.name, "fr") || a.id.localeCompare(b.id)),
    // Score de risque, signaux et propriété de la vidéo : pour l'admin seulement (publicationView) ; son historique jour
    // par jour à part (clipHistory). Agence : aucun (ses clips reçus arrivent page par page).
    publications: (isAdmin ? adminClips : pubRows).map((p) => publicationView(p, isAdmin)),
    // Équipe : nombre de clips par statut, vues des clips validés, clips en attente sous le seuil de paiement (vue d'ensemble,
    // modération, badge de la navigation).
    ...(can("clips") ? { clipCounts: { ...(await clipCounts(db)), under: await pendingUnderThreshold(db) } } : {}),
    appeals: appealRows.map((a) => ({
      id: a.id, publicationId: a.publicationId, userId: a.userId, message: a.message, proof: a.proof, status: a.status, decisionNote: a.decisionNote,
      decidedAt: a.decidedAt?.toISOString() ?? null, createdAt: a.createdAt.toISOString(), ...(isAdmin ? { decidedBy: a.decidedBy } : {}),
    })),
    // Conversations (messages dans l'ordre, non lus, réponse attendue), de la plus récente à la plus ancienne.
    threads: messageThreads(msgRows.map((m) => ({ ...m, createdAt: m.createdAt.getTime(), readAt: m.readAt?.getTime() ?? null })), isClipper),
    // Opérations (transactionViews) : document, compte d'un retrait ; équipe : identifiant Chargily, premier retrait.
    transactions: await transactionViews(db, txRows, isAdmin),
    notifications: notifRows.map((n) => ({ id: n.id, icon: n.icon, text: n.text, link: n.link ?? inferLink(user.role, n.text, linkCtx), unread: !n.read, at: n.createdAt.toISOString() })),
    activity: activityRows.map((a) => ({ icon: a.icon, text: a.text, at: a.createdAt.toISOString() })),
    series,
    // Paiement en ligne des recharges (agence, admin) : simulated, sans clé Chargily en développement (page de paiement
    // simulée de l'app) ; hors développement, sans clé, le paiement en ligne est refusé (services/payments.ts).
    ...(can("argent") || isAgency ? { payments: { simulated: !chargilyConfigured() && simulationAllowed() } } : {}),
    // Relevé automatique des vues (admin) : dernière exécution, son bilan, plateformes en mode simulé (développement) et
    // plateformes sans clés d'API hors développement (ni vérification des comptes ni relevé des vues).
    ...(leaderboard ? { leaderboard } : {}),
    // Parrainage (clipper) : son code, ses filleuls (nom, inscription, premier retrait) et les primes reçues.
    ...(isClipper ? { referral: await referralState(user) } : {}),
    // Académie : leçons publiées pour un clipper ; toutes (brouillons et corps brut pour l'éditeur) pour l'admin.
    ...(isClipper || can("academie") ? { lessons: await academyState(user) } : {}),
    ...(can("clips") ? { tracking: { everyHours: TRACK_EVERY_HOURS, lastRunAt: viewsRun?.lastRunAt.toISOString() ?? null, summary: viewsRun?.summary ?? null, simulated: simulatedPlatforms(), unconfigured: unconfiguredPlatforms(), unavailable: unavailablePlatforms(), manualViews: manualViewsPlatforms() } } : {}),
    // Erreurs du serveur des dernières 24 heures (admin, vue d'ensemble ; lib/server/monitoring.ts) : nombre de sortes
    // d'erreur, les plus récentes, et si les alertes par email sont actives (ALERT_EMAIL).
    ...(full ? { serverErrors: { ...(await recentServerErrors()), alerts: alertRecipients().length > 0 } } : {}),
    // Comptabilité de LOOP (admin, vue d'ensemble) : commissions, primes, parrainages et campagnes de l'équipe.
    ...(full ? { accounting: await accountingState(db, campaignRows, await ownerRoles(db, campaignRows)) } : {}),
  };
}

/**
 * Historique jour par jour d'un clip pour l'équipe (fiche d'examen, fiche d'un recours ; GET /api/clips/[id]/history) :
 * les RISK_WINDOW_DAYS derniers jours, avec le gain de chaque jour (dailyGains) ; les relevés plus anciens (45 jours au
 * plus) servent au gain du premier jour de la fenêtre. Envoyé à part : joint à chaque clip de l'état de l'équipe, il en
 * faisait plus de la moitié au volume de lancement.
 */
export async function clipHistory(id: string) {
  const db = await getDb();
  const P = schema.publications, V = schema.viewSnapshots, snapSince = Date.now() - 45 * 86_400_000;
  const [p] = await db.select({ createdAt: P.createdAt }).from(P).where(eq(P.id, id));
  if (!p) throw notFound("Clip introuvable");
  const rows = await db.select({ day: V.day, views: V.views, likes: V.likes }).from(V).where(and(eq(V.publicationId, id), gte(V.day, utcDay(snapSince)))).orderBy(V.day);
  const windowStart = utcDay(Date.now() - (RISK_WINDOW_DAYS - 1) * 86_400_000);
  return dailyGains(rows, p.createdAt.getTime() >= snapSince ? utcDay(p.createdAt) : undefined)
    .filter((h) => h.day >= windowStart).map(({ day, views, likes, gain }) => ({ day, views, likes, gain }));
}

/**
 * Rôle des propriétaires des campagnes (comptabilité : une campagne d'un administrateur est une campagne de l'équipe),
 * lu en base : l'état de l'équipe n'envoie pas tous les comptes (services/user-pages.ts).
 */
async function ownerRoles(db: Db, campaigns: Pick<CampaignRow, "ownerId">[]) {
  const ids = [...new Set(campaigns.flatMap((c) => (c.ownerId ? [c.ownerId] : [])))], U = schema.users;
  return ids.length ? await db.select({ id: U.id, role: U.role }).from(U).where(inArray(U.id, ids)) : [];
}

/**
 * Comptabilité de LOOP pour l'admin (platformAccounting) : commissions des campagnes d'agences, primes du
 * classement et de parrainage versées (les gains référencés par weekly_awards et referral_rewards), gains versés sur les
 * campagnes de l'équipe (isTeamCampaign). Comparée au registre par le tableau de bord financier (services/finance.ts).
 */
export async function accountingState(db: Db, campaigns: Pick<CampaignRow, "ownerId" | "spent" | "commissionRate">[], users: Pick<UserRow, "id" | "role">[]) {
  const T = schema.transactions, W = schema.weeklyAwards, R = schema.referralRewards;
  const sums = { amount: sql<string>`coalesce(sum(${T.amount}), 0)`, count: sql<string>`count(*)` };
  const tally = (r: { amount: string; count: string } | undefined) => ({ amount: Number(r?.amount ?? 0), count: Number(r?.count ?? 0) });
  const [prizes] = await db.select(sums).from(T).innerJoin(W, eq(W.transactionId, T.id)).where(ne(T.status, "Refusé"));
  const [referrals] = await db.select(sums).from(T).innerJoin(R, eq(R.transactionId, T.id)).where(ne(T.status, "Refusé"));
  const roleOf = new Map(users.map((u) => [u.id, u.role]));
  const rows = campaigns.map((c) => ({ team: isTeamCampaign(c.ownerId, c.ownerId ? roleOf.get(c.ownerId) : null), spent: c.spent, commissionRate: c.commissionRate }));
  return platformAccounting(rows, tally(prizes), tally(referrals));
}

/** Données publiques de la page d'accueil (aucune connexion requise). */
export async function publicState() {
  const db = await getDb();
  const settings = await getSettings();
  const C = schema.campaigns;
  const campaigns = await db.select({ id: C.id, title: C.title, brand: C.brand, category: C.category, rate: C.rate, budget: C.budget, spent: C.spent, minPayout: C.minPayout, maxPayout: C.maxPayout, emoji: C.emoji, gradient: C.gradient, image: C.image, top: C.top, platforms: C.platforms, createdAt: C.createdAt })
    .from(C).where(eq(C.status, "Active")).orderBy(desc(C.top), desc(C.createdAt)).limit(12);
  return {
    settings: { maintenance: settings.maintenance, signupsOpen: settings.signupsOpen, announcement: settings.announcement, minAge: settings.minAge },
    campaigns: campaigns.map((c) => ({ ...c, createdAt: day(c.createdAt) })),
    // Boutons « Continuer avec … » des écrans de connexion et d'inscription : fournisseurs configurés sur ce serveur.
    oauth: configuredProviders(),
  };
}
