import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "../db";
import type { User } from "../auth";
import { audit, logActivity, notify, notifyTeam, type Tx } from "../events";
import { badRequest, conflict, notFound } from "../http";
import { newId, newRef } from "../ids";
import { link } from "../links";
import {
  amountChangedText, feeExceedsAmount, sentence, hasWithdrawalRisk, instantFee, instantFeeTooHighText, WITHDRAWAL_ACCOUNT_MISSING, WITHDRAWAL_FEE_TOO_HIGH, WITHDRAWAL_RISK_UNCONFIRMED,
  withdrawalRiskAcceptedText, withdrawalRiskDetail, withdrawalRisks,
} from "../rules";
import { getSettings } from "../settings";
import { AUDIT_REASON_MIN } from "../audit";
import { rechargeMove, withdrawalMoves } from "../ledger";
import { issueDocument } from "./documents";
import { recordMoves } from "./ledger";
import { balances } from "./money";
import { rewardReferral } from "./referrals";
import { CLOSING_LAST_STEP, closingWithdrawalLabel, closingWithdrawalText } from "../deletion";
import { deletionBlockers } from "./deletion";

const fmt = (n: number) => `${n.toLocaleString("fr-FR").replace(/ | /g, " ")} DA`;

/**
 * Demande de retrait d'un clipper vers son moyen de paiement enregistré ; refusée si ses frais atteignent le montant. Le
 * moyen et le compte sont enregistrés avec la demande (method, payoutAccount) : l'équipe vire sur ce compte, même si le
 * clipper change de compte dans son profil ensuite. Sous le retrait minimum : seulement le retrait de clôture, de tout le
 * solde retirable, une fois la suppression du compte demandée et tout le reste terminé (deletionBlockers ne cite plus que
 * le solde) ; il rend la demande définitive (lib/server/deletion.ts ; vérifié sous le verrou).
 */
export async function requestWithdrawal(user: User, amount: number, instant: boolean) {
  const settings = await getSettings();
  if (!user.payoutMethod || !user.payoutAccount) throw badRequest("Ajoutez d'abord un moyen de retrait (BaridiMob, CCP ou RIB) dans votre profil");
  const belowMin = amount < settings.minWithdraw, minText = `Le retrait minimum est de ${fmt(settings.minWithdraw)}`;
  if (belowMin && !user.deletionRequestedAt) throw badRequest(minText);
  const fee = instant ? instantFee(amount, settings.instantFeePercent, settings.instantMinFee) : 0;
  if (feeExceedsAmount(amount, fee)) throw badRequest(instantFeeTooHighText(amount, fee));
  const db = await getDb();
  await db.transaction(async (tx) => {
    // Verrou sur l'utilisateur pour éviter deux retraits simultanés du même solde ; moyen et compte relus sous ce verrou
    // (un changement de profil en même temps passe avant ou après, jamais à moitié), comme la demande de suppression.
    const U = schema.users;
    const [me] = await tx.select({ payoutMethod: U.payoutMethod, payoutAccount: U.payoutAccount, deletionRequestedAt: U.deletionRequestedAt }).from(U).where(eq(U.id, user.id)).for("update");
    if (!me?.payoutMethod || !me.payoutAccount) throw badRequest("Ajoutez d'abord un moyen de retrait (BaridiMob, CCP ou RIB) dans votre profil");
    const { available } = await balances(tx, user.id);
    if (amount > available) throw badRequest(`Solde disponible insuffisant (${fmt(available)})`);
    if (belowMin && !me.deletionRequestedAt) throw badRequest(minText);
    if (belowMin && (await deletionBlockers(tx, user, settings)).some((b) => b.code !== "solde")) throw badRequest(CLOSING_LAST_STEP);
    if (belowMin && amount !== available) throw badRequest(closingWithdrawalText(fmt(available)));
    const id = newId();
    await tx.insert(schema.transactions).values({
      id, ref: newRef(), userId: user.id, type: "retrait", amount: -amount, fee, status: "En cours",
      method: me.payoutMethod, payoutAccount: me.payoutAccount, label: belowMin ? closingWithdrawalLabel(me.payoutMethod, instant) : `Retrait ${instant ? "instantané " : ""}vers ${me.payoutMethod}`,
    });
    await notifyTeam(tx, "argent", "💸", `${user.name} demande un retrait de ${fmt(amount)}${instant ? " (instantané)" : ""}.`, link.adminPayment(id));
    await logActivity(tx, "💸", `${user.name} a demandé un retrait de ${fmt(amount)}.`);
  });
}

/**
 * Une agence annonce une recharge de son crédit par virement (Edahabia et CIB se paient en ligne, services/payments.ts).
 * Le crédit est ajouté quand l'équipe confirme la réception. Les anciennes recharges par carte Visa / Mastercard (moyen
 * retiré) gardent leur libellé « … · Visa •••• 4242 ».
 */
export async function requestCredit(user: User, amount: number, method: string) {
  const db = await getDb();
  const id = newId(), ref = newRef();
  const label = `Recharge par ${method}`;
  await db.transaction(async (tx) => {
    await tx.insert(schema.transactions).values({ id, ref, userId: user.id, type: "recharge", amount, status: "En cours", method, label });
    await notifyTeam(tx, "argent", "🏦", `${user.name} annonce une recharge de ${fmt(amount)} par ${method} (réf. ${ref}).`, link.adminPayment(id));
  });
  return ref;
}

type Transaction = typeof schema.transactions.$inferSelect;

/**
 * Validation d'une recharge, dans la transaction de l'appelant (ligne déjà verrouillée, encore « En cours ») : seul endroit
 * où une recharge devient « Validé » et où le crédit de l'agence augmente, avec son mouvement au registre (recharge), que la
 * confirmation vienne de l'équipe (reviewTransaction, actorId : le membre de l'équipe) ou de Chargily Pay
 * (settleOnlinePayment, services/payments.ts ; actorId null). La facture de la recharge est créée ici
 * (services/documents.ts). Les notifications restent à l'appelant.
 */
export async function validateRecharge(tx: Tx, t: Transaction, actorId: string | null) {
  await tx.update(schema.transactions).set({ status: "Validé" }).where(eq(schema.transactions.id, t.id));
  await tx.update(schema.users).set({ credit: sql`${schema.users.credit} + ${t.amount}` }).where(eq(schema.users.id, t.userId));
  await recordMoves(tx, [rechargeMove(t, actorId)]);
  await issueDocument(tx, t);
}

/** Décision de l'équipe sur une opération (reviewTransactionSchema) : validation avec le montant affiché, ou refus motivé. */
export type TransactionDecision = { approve: true; expectedAmount: number; confirmRisk?: boolean } | { approve: false; reason: string };

/**
 * L'équipe traite un retrait (validé : reçu créé, et prime de parrainage au premier retrait d'un filleul) ou confirme une
 * recharge annoncée (virement ; ancienne recharge par carte Visa / Mastercard). Une recharge payée en ligne ne se traite pas à la main : Chargily
 * la confirme (webhook), ce qui évite de créditer deux fois le même paiement.
 * Validation contrôlée par le serveur, au moment de la décision : le montant confirmé (`expectedAmount`) doit être celui
 * de l'opération, et un retrait à risque (withdrawalRisks : clipper suspendu, clips validés à risque élevé) n'est payé
 * qu'avec `confirmRisk` (409 sinon : l'état a changé depuis l'affichage) ; le risque accepté est inscrit au journal.
 * Refus : motif obligatoire (3 caractères au moins), transmis au clipper ou à l'agence. Chaque décision est inscrite au
 * journal d'audit avec son auteur, le montant et le motif.
 */
export async function reviewTransaction(admin: User, id: string, decision: TransactionDecision) {
  const { approve } = decision;
  const db = await getDb();
  const settings = await getSettings();
  await db.transaction(async (tx) => {
    const [t] = await tx.select().from(schema.transactions).where(eq(schema.transactions.id, id)).for("update");
    if (!t) throw notFound("Transaction introuvable");
    if (t.status !== "En cours" || t.type === "gain") throw badRequest("Cette transaction a déjà été traitée");
    if (t.provider === "chargily") throw badRequest("Paiement en ligne : confirmé automatiquement par Chargily");
    const reason = decision.approve ? "" : decision.reason.trim();
    if (!decision.approve && reason.length < AUDIT_REASON_MIN) throw badRequest(`Indiquez le motif du refus (${AUDIT_REASON_MIN} caractères minimum)`);
    let riskAccepted = "", risk: ReturnType<typeof withdrawalRisks> | null = null;
    if (decision.approve) {
      const amount = Math.abs(t.amount);
      if (decision.expectedAmount !== amount) throw conflict(amountChangedText(amount, decision.expectedAmount));
      if (t.type === "retrait") {
        // Demande d'avant le contrôle des frais (requestWithdrawal) : rien ne serait versé, elle ne peut qu'être rejetée.
        if (feeExceedsAmount(amount, t.fee)) throw badRequest(WITHDRAWAL_FEE_TOO_HIGH);
        // Virement sur le compte enregistré avec la demande, jamais sur celui du profil (qui a pu changer depuis).
        if (!t.payoutAccount?.trim()) throw badRequest(WITHDRAWAL_ACCOUNT_MISSING);
        const P = schema.publications;
        const [u] = await tx.select({ name: schema.users.name, status: schema.users.status }).from(schema.users).where(eq(schema.users.id, t.userId));
        const clips = await tx.select({ status: P.status, riskScore: P.riskScore }).from(P).where(and(eq(P.userId, t.userId), eq(P.status, "Validée")));
        risk = withdrawalRisks(u ?? { status: "Actif" }, clips);
        if (hasWithdrawalRisk(risk) && !decision.confirmRisk) throw conflict(WITHDRAWAL_RISK_UNCONFIRMED);
        if (hasWithdrawalRisk(risk)) riskAccepted = withdrawalRiskAcceptedText(amount, u?.name ?? "", withdrawalRiskDetail(risk), admin.name);
      }
    }
    if (t.type === "recharge" && approve) await validateRecharge(tx, t, admin.id);
    else {
      await tx.update(schema.transactions).set({ status: approve ? "Validé" : "Refusé" }).where(eq(schema.transactions.id, id));
      // Retrait versé : ses mouvements au registre (montant versé, frais), son reçu, puis la prime du parrain s'il s'agit du
      // premier retrait d'un filleul (services/referrals.ts). Refusé : aucun mouvement, le montant reste dans ses gains.
      if (approve) {
        await recordMoves(tx, withdrawalMoves(t, admin.id));
        await issueDocument(tx, t);
        await rewardReferral(tx, t, settings);
      }
    }
    const what = t.type === "retrait" ? `retrait de ${fmt(-t.amount)}` : `recharge de ${fmt(t.amount)}`;
    // Accord du participe : « le retrait » est validé, « la recharge » est validée.
    const done = `${approve ? "validé" : "refusé"}${t.type === "recharge" ? "e" : ""}`;
    const net = t.type === "retrait" && approve && t.fee ? ` (${fmt(-t.amount - t.fee)} versés après ${fmt(t.fee)} de frais)` : "";
    await notify(tx, t.userId, approve ? "✅" : "⚠️", approve ? `Votre ${what} a été ${done}${net}.` : `Votre ${what} a été ${done} : ${sentence(reason)}`, link.userTx(t.type, t.id));
    await logActivity(tx, approve ? "✅" : "🚫", `${what[0].toUpperCase()}${what.slice(1)} ${done} par ${admin.name}.`);
    if (riskAccepted) await logActivity(tx, "⚠️", riskAccepted);
    const action = t.type === "retrait" ? (approve ? "retrait.verse" : "retrait.refuse") : approve ? "recharge.confirmee" : "recharge.refusee";
    const amount = Math.abs(t.amount);
    await audit(tx, admin, action, { type: "transaction", id }, {
      reason: approve ? null : reason,
      details: {
        ref: t.ref, userId: t.userId, amount, method: t.method,
        ...(t.type === "retrait" ? { fee: t.fee, ...(approve ? { paid: amount - t.fee } : {}) } : {}),
        ...(riskAccepted && risk ? { riskAccepted: risk } : {}),
      },
    });
  });
}
