import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { getDb, isUniqueViolation, schema } from "../db";
import { PLATFORM_HOSTS } from "../gradients";
import type { User } from "../auth";
import { audit, logActivity, notify } from "../events";
import { badRequest, conflict, notFound } from "../http";
import { newId, newRef } from "../ids";
import { link } from "../links";
import { gainMoves } from "../ledger";
import { belowMin, clipRisk, isHighRisk, isTeamCampaign, OWNERSHIP_UNCONFIRMED, ownershipConfirmedNote, ownershipConfirmedText, payoutDelta, RISK_UNCONFIRMED, RISK_WINDOW_DAYS, riskAcceptedText, sentence, socialLinkError, utcDay, videoKeyOf, viewsFor, weekStart } from "../rules";
import { getSettings, type Settings } from "../settings";
import { checkOwnership, isOwnershipPayable } from "./ownership";
import { recordMoves } from "./ledger";
import { DELETION_NO_NEW_CLIPS } from "../deletion";
import { closingRequested } from "./deletion";

const fmt = (n: number) => `${n.toLocaleString("fr-FR").replace(/ | /g, " ")} DA`;

/**
 * Un clip publié sur une ou plusieurs plateformes de la campagne : une publication par lien, toutes du même lot (`batch`).
 * Tous les liens sont contrôlés avant le moindre enregistrement : plateforme acceptée par la campagne,
 * lien https vers cette plateforme (PLATFORM_HOSTS), publié depuis le compte vérifié du clipper sur cette plateforme
 * (socialLinkError : compte vérifié, et même compte quand le lien le nomme), lien contenant l'identifiant de la vidéo
 * (videoKeyOf : un lien court, de partage ou de profil est refusé), lien et vidéo jamais soumis (la même vidéo sous une
 * autre forme de lien est refusée ; l'index unique sur publications.video_key couvre deux envois simultanés).
 * Enfin, la propriété de chaque vidéo est contrôlée par l'API de sa plateforme (checkOwnership, services/ownership.ts) :
 * vidéo d'un autre compte, ou publiée avant la mise en ligne de la campagne, refusée ; sans réponse complète de l'API,
 * vérification manuelle par l'équipe (publications.ownership et sa note gardent la trace du contrôle).
 * Le score de risque part de l'âge des comptes (« Compte récent ») ; les relevés de vues le complètent ensuite.
 * Refusé une fois le retrait de clôture demandé (closingRequested, services/deletion.ts) : le compte va être supprimé, et
 * un nouveau clip rouvrirait des gains à retirer sous le minimum. Contrôlé d'abord, puis sous le verrou du compte (comme
 * le retrait de clôture, qui vérifie qu'aucun clip n'est en attente).
 */
export async function submitClip(user: User, input: { campaignId: string; title: string; links: { platform: string; url: string }[] }) {
  const db = await getDb();
  if (await closingRequested(db, user.id, user.deletionRequestedAt)) throw badRequest(DELETION_NO_NEW_CLIPS);
  const [c] = await db.select().from(schema.campaigns).where(eq(schema.campaigns.id, input.campaignId));
  if (!c) throw notFound("Campagne introuvable");
  if (c.status !== "Active") throw badRequest("Cette campagne n'accepte plus de clips");
  const [member] = await db.select().from(schema.campaignMembers)
    .where(and(eq(schema.campaignMembers.campaignId, c.id), eq(schema.campaignMembers.userId, user.id), eq(schema.campaignMembers.joined, true)));
  if (!member) throw badRequest("Rejoignez la campagne avant de soumettre un clip");
  // Comptes sociaux vérifiés du clipper (Profil → Comptes sociaux), par plateforme.
  const S = schema.socialAccounts;
  const accounts = await db.select({ id: S.id, platform: S.platform, handle: S.handle, externalId: S.externalId, verifiedAt: S.verifiedAt }).from(S).where(and(eq(S.userId, user.id), eq(S.status, "verified")));
  const verified = new Map(accounts.map((a) => [a.platform, a.handle]));
  const links = input.links.map(({ platform, url: raw }) => {
    if (!c.platforms.includes(platform)) throw badRequest(`Cette campagne n'accepte pas ${platform}`);
    let url: URL | null = null;
    try {
      url = new URL(raw.trim());
    } catch {
      // Lien illisible : même message qu'un lien vers un autre site.
    }
    if (!url || url.protocol !== "https:" || !PLATFORM_HOSTS[platform]?.test(url.hostname)) throw badRequest(`Le lien doit être un lien ${platform} (https://…)`);
    const accountError = socialLinkError(platform, url.toString(), verified.get(platform));
    if (accountError) throw badRequest(accountError);
    const videoKey = videoKeyOf(platform, url.toString());
    if (!videoKey) throw badRequest(`Lien ${platform} incomplet : collez le lien complet de la vidéo (pas un lien court, de partage ou de profil)`);
    return { platform, url: url.toString(), videoKey };
  });
  const urls = links.map((l) => l.url), keys = links.map((l) => l.videoKey);
  if (new Set(urls).size !== urls.length) throw badRequest("Le même lien est indiqué deux fois");
  if (new Set(keys).size !== keys.length) throw badRequest("La même vidéo est indiquée deux fois");
  // Lien ou vidéo déjà soumis (par ce clipper ou un autre, sous n'importe quelle forme de lien) : le premier lien de
  // l'envoi concerné est cité.
  const P = schema.publications;
  const taken = await db.select({ url: P.url, videoKey: P.videoKey }).from(P).where(or(inArray(P.url, urls), inArray(P.videoKey, keys)));
  const takenUrls = new Set(taken.map((r) => r.url)), takenKeys = new Set(taken.map((r) => r.videoKey));
  const dup = urls.find((u) => takenUrls.has(u));
  if (dup) throw badRequest(`Ce lien a déjà été soumis : ${dup}`);
  const dupVideo = links.find((l) => takenKeys.has(l.videoKey));
  if (dupVideo) throw badRequest(`Cette vidéo a déjà été soumise : ${dupVideo.url}`);
  // Propriété de chaque vidéo, par l'API de sa plateforme (en parallèle) : le premier refus, dans l'ordre des liens, est renvoyé.
  const startedAt = c.startedAt ?? c.createdAt, checkedAt = new Date();
  const checks = await Promise.all(links.map((l) => checkOwnership(accounts.find((a) => a.platform === l.platform)!, l.url, startedAt)));
  const refused = checks.find((x) => "refuse" in x);
  if (refused) throw badRequest(refused.refuse);
  const title = input.title.trim(), batch = newId();
  const ids = links.map(() => newId()), now = Date.now();
  const risk = (platform: string) => clipRisk({ createdAt: now, views: 0, likes: null }, [], {
    userCreatedAt: user.createdAt.getTime(), socialVerifiedAt: accounts.find((a) => a.platform === platform)?.verifiedAt?.getTime() ?? null,
  });
  try {
    await db.transaction(async (tx) => {
      const [me] = await tx.select({ requestedAt: schema.users.deletionRequestedAt }).from(schema.users).where(eq(schema.users.id, user.id)).for("update");
      if (await closingRequested(tx, user.id, me?.requestedAt ?? null)) throw badRequest(DELETION_NO_NEW_CLIPS);
      await tx.insert(schema.publications).values(links.map((l, i) => {
        const { score, flags } = risk(l.platform), check = checks[i];
        const ownership = "ownership" in check ? { ownership: check.ownership, ownershipNote: check.note, ownershipCheckedAt: checkedAt } : {};
        return { id: ids[i], userId: user.id, campaignId: c.id, title, platform: l.platform, url: l.url, videoKey: l.videoKey, batch, riskScore: score, riskFlags: flags, ...ownership, createdAt: new Date(now) };
      }));
      await logActivity(tx, "🎬", `${user.name} a soumis le clip « ${title} » (${c.title}).`);
    });
  } catch (err) {
    // Le même lien ou la même vidéo soumis au même instant par une autre requête (index uniques sur le lien et la vidéo).
    if (isUniqueViolation(err)) throw badRequest("Cette vidéo a déjà été soumise");
    throw err;
  }
  return { id: ids[0], ids };
}

/**
 * Une campagne ne paie que tant qu'elle est financée : active ou en pause. Terminée, son budget non consommé
 * (et la commission correspondante) a déjà été rendu à l'agence, ou il est entièrement dépensé.
 */
const paying = (c: { status: string }) => c.status === "Active" || c.status === "En pause";

/**
 * Relevé des vues d'un clip : saisi par l'équipe, ou par le relevé automatique (services/tracking.ts, `auto` : un
 * nombre inférieur au dernier relevé, que la plateforme a pu corriger, garde le dernier relevé au lieu d'être refusé).
 * `likes` : undefined ou null garde les likes connus. Chaque relevé remplace celui du jour dans l'historique
 * (view_snapshots), sauf celui fait avant le début de la semaine du classement, date le dernier relevé et recalcule le
 * score de risque du clip.
 * Pendant la fenêtre de gains, un clip validé est payé pour ses vues supplémentaires, si sa campagne est encore financée,
 * dans la limite du plafond choisi pour la campagne (par clip, partagé par les liens de son envoi : clipPaid ; ou par
 * plateforme : voir payoutDelta). Un doublon (duplicateOf, migration
 * 0012) n'est jamais payé, ni un clip dont la propriété n'est ni vérifiée par l'API ni confirmée par l'équipe
 * (ownership, migration 0013 : clip validé avant ce contrôle, en attente de confirmation).
 */
export async function recordViews(id: string, views: number, likes?: number | null, { auto = false, actor }: { auto?: boolean; actor?: User } = {}) {
  const db = await getDb();
  const settings = await getSettings();
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(schema.publications).where(eq(schema.publications.id, id)).for("update");
    if (!p) throw notFound("Clip introuvable");
    if (views < p.views) {
      if (!auto) throw badRequest("Le nombre de vues ne peut pas diminuer");
      views = p.views;
    }
    const now = new Date(), nextLikes = likes ?? p.likes, V = schema.viewSnapshots;
    // Le relevé du jour fait avant le début de la semaine (dimanche après 23:00 UTC) est gardé : classement (keepsWeekReading).
    await tx.insert(V).values({ publicationId: id, day: utcDay(now), views, likes: nextLikes, recordedAt: now })
      .onConflictDoUpdate({ target: [V.publicationId, V.day], set: { views, likes: nextLikes, recordedAt: now }, setWhere: sql`${V.recordedAt} >= ${new Date(weekStart(now.getTime())).toISOString()}::timestamptz` });
    const { score, flags } = await riskOf(tx, p, views, nextLikes);
    // Premier relevé du clip : ses vues deviennent la référence du classement (firstViews), jamais modifiée ensuite.
    await tx.update(schema.publications).set({ views, likes: nextLikes, checkedAt: now, riskScore: score, riskFlags: flags, firstViews: p.firstViews ?? views }).where(eq(schema.publications.id, id));
    const amount = await payNewViews(tx, p, views, settings);
    // Relevé saisi par l'équipe : au journal d'audit, avec l'éventuel gain qu'il a déclenché.
    if (actor) await audit(tx, actor, "clip.vues", { type: "clip", id }, { details: { title: p.title, before: p.views, after: views, likesBefore: p.likes, likesAfter: nextLikes, amount } });
  });
}

/** Gain des vues supplémentaires d'un clip validé, verrouillé dans la transaction de recordViews (règles ci-dessus) : montant crédité, 0 sinon. */
async function payNewViews(tx: Tx, p: Pub, views: number, settings: Settings) {
  if (p.status !== "Validée" || !p.approvedAt || p.duplicateOf || !isOwnershipPayable(p.ownership)) return 0;
  if (Date.now() - p.approvedAt.getTime() > settings.earningDays * 86_400_000) return 0;
  const [c] = await tx.select().from(schema.campaigns).where(eq(schema.campaigns.id, p.campaignId)).for("update");
  if (!paying(c)) return 0;
  const extra = payoutDelta(views, c, p.paid, await clipPaid(tx, p));
  if (extra) await credit(tx, p, c, extra, `${c.title} · vues supplémentaires`, settings.holdDays);
  return extra;
}

type Tx = Parameters<Parameters<Awaited<ReturnType<typeof getDb>>["transaction"]>[0]>[0];
type Pub = typeof schema.publications.$inferSelect;
type Camp = typeof schema.campaigns.$inferSelect;

/**
 * Score de risque d'un clip (clipRisk, lib/server/rules.ts) : ses derniers relevés jour par jour, l'inscription du
 * clipper, la vérification de son compte social sur la plateforme du clip, et un éventuel doublon de vidéo.
 */
async function riskOf(tx: Tx, p: Pub, views: number, likes: number | null) {
  const V = schema.viewSnapshots, S = schema.socialAccounts;
  const latest = (await tx.select({ day: V.day, views: V.views, likes: V.likes, recordedAt: V.recordedAt }).from(V).where(eq(V.publicationId, p.id)).orderBy(desc(V.day)).limit(RISK_WINDOW_DAYS + 2))
    .map(({ recordedAt, ...x }) => ({ ...x, at: recordedAt.getTime() }));
  const [u] = await tx.select({ createdAt: schema.users.createdAt }).from(schema.users).where(eq(schema.users.id, p.userId));
  const [social] = await tx.select({ verifiedAt: S.verifiedAt }).from(S).where(and(eq(S.userId, p.userId), eq(S.platform, p.platform), eq(S.status, "verified")));
  return clipRisk({ createdAt: p.createdAt.getTime(), views, likes }, latest, { userCreatedAt: u?.createdAt.getTime() ?? null, socialVerifiedAt: social?.verifiedAt?.getTime() ?? null }, { duplicate: !!p.duplicateOf });
}

/**
 * Déjà versé pour le clip entier, dont le plafond par clip est partagé (payoutDelta) : tous les liens de son envoi (même lot, tous
 * dans la campagne du clip : l'index de la campagne sert la recherche), ce lien compris ; un lien sans lot est seul. Lu
 * sous le verrou de la campagne (validateClip, recordViews) : deux liens du même lot sont payés l'un après l'autre, et le
 * second voit ce que le premier a reçu.
 */
async function clipPaid(tx: Tx, p: Pub) {
  if (!p.batch) return p.paid;
  const P = schema.publications;
  const [row] = await tx.select({ total: sql<string>`coalesce(sum(${P.paid}), 0)` }).from(P).where(and(eq(P.campaignId, p.campaignId), eq(P.batch, p.batch)));
  return Number(row?.total ?? p.paid);
}

async function credit(tx: Tx, p: Pub, c: Camp, amount: number, label: string, holdDays: number) {
  const spent = c.spent + amount;
  await tx.update(schema.publications).set({ paid: p.paid + amount }).where(eq(schema.publications.id, p.id));
  await tx.update(schema.campaigns).set({ spent, ...(spent >= c.budget ? { status: "Terminée" as const } : {}) }).where(eq(schema.campaigns.id, c.id));
  const txId = newId();
  await tx.insert(schema.transactions).values({
    id: txId, ref: newRef(), userId: p.userId, type: "gain", label, amount, status: "Validé",
    availableAt: new Date(Date.now() + holdDays * 86_400_000), publicationId: p.id,
  });
  // Registre : gain pris sur la réserve de la campagne avec la commission de ClipBoost sur ce montant, ou payé par
  // ClipBoost pour une campagne de l'équipe (isTeamCampaign, comme platformAccounting).
  const [owner] = c.ownerId ? await tx.select({ role: schema.users.role }).from(schema.users).where(eq(schema.users.id, c.ownerId)) : [];
  const team = isTeamCampaign(c.ownerId, owner?.role);
  await recordMoves(tx, gainMoves({ transactionId: txId, clipperId: p.userId, amount }, { id: c.id, ownerId: c.ownerId, team, commissionRate: c.commissionRate, spent: c.spent }));
  await notify(tx, p.userId, "💸", `+${fmt(amount)} pour « ${p.title} ». Retirable dans ${holdDays} jours.`, link.clipperTx(txId));
  if (spent >= c.budget) {
    await notify(tx, c.ownerId, "🏁", `Le budget de « ${c.title} » est entièrement consommé : la campagne est terminée.`, link.agencyCampaign(c.id));
    await logActivity(tx, "🏁", `Campagne « ${c.title} » terminée (budget consommé).`);
  }
}

/** Propriété confirmée par l'équipe après vérification manuelle : la note précédente (raison de cette vérification) est gardée. */
const confirmedOwnership = (admin: User, p: Pub, at: Date) => ({ ownership: "confirmed" as const, ownershipNote: ownershipConfirmedNote(admin.name, p.ownershipNote), ownershipCheckedAt: at });

/**
 * Validation d'un clip, verrouillé (for update) par l'appelant dans sa transaction : validation normale (reviewClip)
 * ou recours accepté (services/appeals.ts), mêmes règles. La campagne doit encore payer et le seuil être atteint, sinon
 * l'erreur est levée et rien n'est enregistré. Le clip est validé (début de sa fenêtre de gains) et le gain de ses vues
 * relevées (seuil du lien, plafond de la campagne : par clip, partagé par les liens de son envoi, ou par plateforme ;
 * budget restant) crédité au clipper, avec
 * sa notification (credit). Renvoie le montant crédité.
 * Un doublon de vidéo (duplicateOf) n'est jamais validé : il ne peut qu'être refusé.
 * Propriété de la vidéo ni vérifiée par l'API ni confirmée (ownership) : l'équipe doit confirmer l'avoir vérifiée
 * (`confirmOwnership`), sinon la validation est refusée ; sa confirmation est enregistrée (note, date, journal).
 * Risque élevé (score enregistré au dernier relevé, isHighRisk) : l'équipe doit confirmer avoir examiné ses signaux
 * (`confirmRisk`), sinon la validation est refusée (409 : le score a pu monter depuis l'affichage) ; trace au journal.
 */
export async function validateClip(tx: Tx, p: Pub, holdDays: number, { admin, confirmOwnership = false, confirmRisk = false }: { admin: User; confirmOwnership?: boolean; confirmRisk?: boolean }) {
  if (p.duplicateOf) throw badRequest("Ce clip est un doublon : la même vidéo a déjà été soumise sous un autre lien. Il ne peut pas être validé.");
  const [c] = await tx.select().from(schema.campaigns).where(eq(schema.campaigns.id, p.campaignId)).for("update");
  // Campagne terminée : son budget restant a été rendu à l'agence, un gain ne serait plus couvert. Le clip peut être refusé.
  if (!paying(c)) throw badRequest("Cette campagne est terminée : ce clip ne peut plus être validé");
  if (belowMin(p.views, c)) throw badRequest(`Seuil non atteint : ${viewsFor(c.minPayout, c.rate).toLocaleString("fr-FR")} vues minimum`);
  const unverified = !isOwnershipPayable(p.ownership);
  if (unverified && !confirmOwnership) throw badRequest(OWNERSHIP_UNCONFIRMED);
  const risky = isHighRisk(p.riskScore);
  if (risky && !confirmRisk) throw conflict(RISK_UNCONFIRMED);
  const now = new Date();
  await tx.update(schema.publications).set({ status: "Validée", approvedAt: now, ...(unverified ? confirmedOwnership(admin, p, now) : {}) }).where(eq(schema.publications.id, p.id));
  if (unverified) await logActivity(tx, "🛡️", ownershipConfirmedText(p.title, admin.name));
  if (risky) await logActivity(tx, "⚠️", riskAcceptedText(p.title, p.riskScore, admin.name));
  const amount = payoutDelta(p.views, c, p.paid, await clipPaid(tx, p));
  if (amount > 0) await credit(tx, { ...p, status: "Validée", approvedAt: now }, c, amount, c.title, holdDays);
  return amount;
}

/**
 * Valeurs d'une validation pour le journal d'audit (reviewClip, recours accepté) : clip et montant crédité, propriété de la
 * vidéo confirmée par l'équipe, score de risque accepté (lus sur le clip avant sa validation, comme validateClip).
 */
export const validationDetails = (p: Pub, amount: number) => ({
  title: p.title, amount, ...(!isOwnershipPayable(p.ownership) ? { ownershipConfirmed: true } : {}), ...(isHighRisk(p.riskScore) ? { riskScore: p.riskScore } : {}),
});

/**
 * L'équipe confirme à la main la propriété de la vidéo d'un clip que l'API n'a pas vérifiée, hors validation : surtout un
 * clip validé avant le contrôle (migration 0013), dont les vues supplémentaires peuvent ensuite de nouveau être payées.
 * Un clip en attente est confirmé à sa validation (validateClip).
 */
export async function confirmClipOwnership(admin: User, id: string) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(schema.publications).where(eq(schema.publications.id, id)).for("update");
    if (!p) throw notFound("Clip introuvable");
    if (isOwnershipPayable(p.ownership)) throw badRequest("La propriété de cette vidéo est déjà vérifiée");
    await tx.update(schema.publications).set(confirmedOwnership(admin, p, new Date())).where(eq(schema.publications.id, id));
    await logActivity(tx, "🛡️", ownershipConfirmedText(p.title, admin.name));
    await audit(tx, admin, "clip.propriete", { type: "clip", id }, { details: { title: p.title, status: p.status } });
  });
}

export async function reviewClip(admin: User, id: string, decision: { approve: true; confirmOwnership?: boolean; confirmRisk?: boolean } | { approve: false; reason: string }) {
  const db = await getDb();
  const settings = await getSettings();
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(schema.publications).where(eq(schema.publications.id, id)).for("update");
    if (!p) throw notFound("Clip introuvable");
    if (p.status !== "En attente") throw badRequest("Ce clip a déjà été traité");
    if (!decision.approve) {
      await tx.update(schema.publications).set({ status: "Refusée", reason: decision.reason }).where(eq(schema.publications.id, id));
      await notify(tx, p.userId, "⚠️", `Clip « ${p.title} » refusé : ${sentence(decision.reason)}`, link.clip(p.id));
      await logActivity(tx, "🚫", `Clip « ${p.title} » refusé par ${admin.name}.`);
      await audit(tx, admin, "clip.refuse", { type: "clip", id }, { reason: decision.reason, details: { title: p.title } });
      return;
    }
    const amount = await validateClip(tx, p, settings.holdDays, { admin, confirmOwnership: decision.confirmOwnership, confirmRisk: decision.confirmRisk });
    if (!amount) await notify(tx, p.userId, "✅", `Votre clip « ${p.title} » a été validé.`, link.clip(p.id));
    await logActivity(tx, "✅", `Clip « ${p.title} » validé (${fmt(amount)}).`);
    await audit(tx, admin, "clip.valide", { type: "clip", id }, { details: validationDetails(p, amount) });
  });
}

export async function clipsCountByCampaign() {
  const db = await getDb();
  return db.select({ campaignId: schema.publications.campaignId, n: sql<number>`count(*)` }).from(schema.publications).groupBy(schema.publications.campaignId);
}
