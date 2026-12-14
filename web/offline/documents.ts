// Factures, reçus et export CSV, version autonome : la copie de lib/server/services/documents.ts sur la base locale,
// avec le même module de mise en page (lib/server/documents.ts) et le même générateur de PDF (lib/server/pdf.ts).
// Pas de variables d'environnement hors ligne : les mentions COMPANY_* de l'émetteur sont omises.
import {
  companyFrom, csvCategory, documentCustomer, documentFilename, documentKindOf, documentNumber, documentPdf, documentSeq, exportRange, gainSource, transactionsCsv,
  type ExportFilters,
} from "../../lib/server/documents";
import { isTeamCampaign } from "../../lib/server/rules";
import { newId, notFound, type Store, type TxRow, type UserRow } from "./db";

/**
 * Facture (recharge) ou reçu (retrait) d'une transaction qui devient « Validé » : numéro suivant de la suite du type et de
 * l'année, client figé sur le document. Les requêtes hors ligne passent l'une après l'autre (server.ts) : pas de numéro
 * pris deux fois.
 */
export function issueDocument(db: Store, t: TxRow) {
  const kind = documentKindOf(t.type);
  if (!kind) return null;
  const existing = db.documents.find((d) => d.transactionId === t.id);
  if (existing) return existing.number;
  const owner = db.users.find((u) => u.id === t.userId);
  if (!owner) throw notFound("Compte introuvable");
  const now = Date.now(), year = new Date(now).getUTCFullYear(), prefix = documentNumber(kind, year, 0).slice(0, -5);
  const last = db.documents.filter((d) => d.number.startsWith(prefix)).reduce((m, d) => Math.max(m, documentSeq(d.number)), 0);
  const number = documentNumber(kind, year, last + 1);
  db.documents.push({ id: newId(), number, kind, transactionId: t.id, userId: t.userId, amount: Math.abs(t.amount), customer: documentCustomer(owner), createdAt: now });
  return number;
}

/** PDF du document d'une transaction, pour son titulaire ou l'équipe (sinon 404), avec le client figé à l'émission. */
export function transactionDocument(db: Store, user: UserRow, txId: string) {
  const t = db.transactions.find((x) => x.id === txId);
  if (!t || (user.role !== "admin" && t.userId !== user.id)) throw notFound("Transaction introuvable");
  const doc = db.documents.find((d) => d.transactionId === txId);
  const owner = db.users.find((u) => u.id === t.userId);
  if (!doc || !owner) throw notFound("Aucun document pour cette transaction");
  const bytes = documentPdf({
    kind: doc.kind, number: doc.number, locale: owner.locale, issuedAt: new Date(doc.createdAt), company: companyFrom({}), customer: doc.customer,
    transaction: { ref: t.ref, label: t.label, amount: t.amount, fee: t.fee, method: t.method, provider: t.provider, createdAt: new Date(t.createdAt) },
  });
  return { bytes, filename: documentFilename(doc.number) };
}

/**
 * Export CSV de toutes les transactions (gains compris) selon les filtres, de la plus ancienne à la plus récente. La
 * colonne « Catégorie » dit d'où vient un gain (gainSource) : prime du classement ou de parrainage, sinon la campagne
 * de son clip, d'une agence ou de l'équipe.
 */
export function exportTransactions(db: Store, filters: ExportFilters) {
  const { from, to } = exportRange(filters);
  const rows = db.transactions
    .filter((t) => (!filters.type || t.type === filters.type) && (!filters.status || t.status === filters.status) && (from === null || t.createdAt >= from) && (to === null || t.createdAt < to))
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const prizes = new Set(db.weeklyAwards.map((a) => a.transactionId)), referrals = new Set(db.referralRewards.map((r) => r.transactionId));
  const teamOf = (publicationId: string | null) => {
    const p = publicationId ? db.publications.find((x) => x.id === publicationId) : undefined, c = p && db.campaigns.find((x) => x.id === p.campaignId);
    return c ? isTeamCampaign(c.ownerId, c.ownerId ? db.users.find((u) => u.id === c.ownerId)?.role : null) : null;
  };
  return transactionsCsv(rows.flatMap((t) => {
    const u = db.users.find((x) => x.id === t.userId);
    if (!u) return [];
    return [{
      ref: t.ref, createdAt: new Date(t.createdAt), type: t.type, userName: u.name, email: u.email, role: u.role, label: t.label, amount: t.amount, fee: t.fee,
      status: t.status, method: t.method, document: db.documents.find((d) => d.transactionId === t.id)?.number ?? null,
      category: csvCategory(t.type, gainSource(prizes.has(t.id), referrals.has(t.id), teamOf(t.publicationId))),
    }];
  }));
}
