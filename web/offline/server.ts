// API de la version autonome (fichier HTML unique, `node web/build.mjs --offline`) : chaque route de
// app/api/**/route.ts est rejouée dans le navigateur, avec les mêmes schémas (lib/server/validation.ts),
// les mêmes contrôles d'accès et les mêmes réponses. web/src/data.js l'appelle à la place de fetch().
import { z, ZodError, type ZodType } from "zod";
import {
  amountSchema, appealSchema, campaignSchema, campaignStatusSchema, changePasswordSchema, checkoutSchema, clipSchema, creditSchema, forgotSchema,
  loginSchema, membershipSchema, oauthDemoSchema, ownershipSchema, profileSchema, resetSchema, reviewAppealSchema, reviewClipSchema, reviewTransactionSchema, settingsSchema, signupSchema, simulatePaymentSchema,
  socialAccountSchema, userStatusSchema, verificationRequestSchema, verificationReviewSchema, verifySchema, viewsSchema, withdrawSchema, exportSchema, messageSchema, readThreadSchema, lessonSchema, lessonMoveSchema,
  financeSchema, ledgerEntrySchema, clipListSchema, agencyClipListSchema, userListSchema, txListSchema, auditListSchema, clipperDecisionSchema, clipperAnswerSchema,
} from "../../lib/server/validation";
import { AUDIT_PAGE_SIZE } from "../../lib/server/audit";
import { csvFilename } from "../../lib/server/documents";
import { ledgerCsvFilename } from "../../lib/server/ledger";
import { addManualEntry, exportLedger, financeReport } from "./finance";
import { exportTransactions, transactionDocument } from "./documents";
import { ApiError, badRequest, clear, forbidden, load, logActivity, save } from "./db";
import * as svc from "./services";
import { reviewAppeal, submitAppeal } from "./appeals";
import { markThreadRead, sendMessage } from "./messages";
import { lookupReferral } from "./referrals";
import { createLesson, deleteLesson, moveLesson, updateLesson } from "./academy";
import { resumeOnlineTopUp, simulatePayment, startOnlineTopUp } from "./payments";
import { DEMO_ACCOUNTS } from "./seed";
import { publicState, stateFor } from "./state";
import { adminClipPage, agencyClipPage } from "./clip-pages";
import { adminUserPage } from "./user-pages";
import { adminTransactionPage } from "./transaction-pages";
import { runDueJobs, trackViews } from "./tracking";
import { viewsTrackedText } from "../../lib/server/rules";

type Req = svc.Ctx & { body: string | undefined; params: Record<string, string>; query: URLSearchParams };
/** Réponse JSON (data), ou fichier (body : octets d'un PDF, texte d'un CSV) avec ses en-têtes. */
type Res = { status?: number; data: unknown } | { status?: number; body: Uint8Array<ArrayBuffer> | string; headers: Record<string, string> };
type Handler = (req: Req) => Res | Promise<Res>;

function body<T>(req: Req, schema: ZodType<T>): T {
  let data: unknown;
  try {
    data = JSON.parse(req.body ?? "");
  } catch {
    throw badRequest("Corps de requête JSON attendu");
  }
  return schema.parse(data);
}

const ok = (data: object = {}, status = 200): Res => ({ status, data: { ok: true, ...data } });

const routes: Record<string, Record<string, Handler>> = {
  "/api/state": {
    GET: (req) => {
      const { db } = req;
      // Pas de tâche planifiée dans un fichier HTML : le relevé des vues dû (plus de 6 heures) est lancé ici, puis enregistré.
      if (runDueJobs(req)) {
        try {
          req.commit();
        } catch {
          // Stockage plein : la base enregistrée reste celle d'avant ; le relevé sera refait au prochain chargement.
        }
      }
      const user = svc.currentUser(db);
      if (!user || (user.status === "Suspendu" && user.role !== "admin")) return { data: { user: null, public: publicState(db) } };
      return { data: { user: user.id, ...stateFor(db, user) } };
    },
  },
  "/api/auth/signup": {
    POST: async (req) => {
      const { email, devCode } = await svc.requestSignup(req, body(req, signupSchema));
      return ok({ email, devCode });
    },
  },
  "/api/auth/verify": {
    POST: async (req) => {
      const { email, code } = body(req, verifySchema);
      await svc.verifySignup(req, email, code);
      return ok();
    },
  },
  // Lien de parrainage : prénom du parrain pour « Invité par … » (public).
  "/api/referral/:code": {
    GET: (req) => ({ data: lookupReferral(req.db, req.params.code) }),
  },
  "/api/auth/login": {
    POST: async (req) => {
      const { email, password } = body(req, loginSchema);
      const user = await svc.login(req, email, password);
      return ok({ role: user.role });
    },
  },
  // Connexion Google, Apple ou Discord simulée (le serveur passe par /api/auth/oauth/<fournisseur> et son callback).
  "/api/auth/oauth/demo": {
    POST: (req) => {
      const user = svc.oauthDemo(req, body(req, oauthDemoSchema));
      return ok({ role: user.role });
    },
  },
  "/api/auth/logout": {
    POST: ({ db }) => {
      svc.destroySession(db);
      return ok();
    },
  },
  "/api/auth/forgot": {
    POST: async (req) => {
      const { email } = body(req, forgotSchema);
      const { devCode } = await svc.requestPasswordReset(req, email);
      return ok({ devCode });
    },
  },
  "/api/auth/reset": {
    POST: async (req) => {
      const { email, code, password } = body(req, resetSchema);
      await svc.resetPassword(req, email, code, password);
      return ok();
    },
  },
  "/api/auth/password": {
    POST: async (req) => {
      const user = svc.requireUser(req.db);
      const { current, next } = body(req, changePasswordSchema);
      await svc.changePassword(req, user.id, current, next);
      return ok();
    },
  },
  "/api/me": {
    PATCH: (req) => {
      const user = svc.requireUser(req.db);
      svc.updateProfile(req, user, body(req, profileSchema));
      return ok();
    },
  },
  "/api/notifications/read": {
    POST: (req) => {
      const user = svc.requireUser(req.db);
      const { ids } = body(req, z.object({ ids: z.array(z.string()).optional() }));
      svc.markNotificationsRead(req, user.id, ids);
      return ok();
    },
  },
  "/api/campaigns": {
    POST: (req) => {
      const user = svc.requireUser(req.db, "agence", "admin");
      return ok({ id: svc.createCampaign(req, user, body(req, campaignSchema)) }, 201);
    },
  },
  "/api/campaigns/:id": {
    // Modification (en attente) ou correction et relance (refusée), par l'agence propriétaire.
    PUT: (req) => {
      const user = svc.requireUser(req.db, "agence");
      svc.updateCampaign(req, user, req.params.id, body(req, campaignSchema));
      return ok();
    },
    PATCH: (req) => {
      const user = svc.requireUser(req.db, "agence", "admin");
      const { status, top, reason, expectedCost } = body(req, campaignStatusSchema);
      if (top !== undefined) {
        if (user.role !== "admin") throw forbidden();
        svc.setTop(req, req.params.id, top);
      }
      if (status) svc.setCampaignStatus(req, user, req.params.id, status, { reason, expectedCost });
      return ok();
    },
    // Annulation avant la vérification ou suppression après un refus, par l'agence propriétaire.
    DELETE: (req) => {
      const user = svc.requireUser(req.db, "agence");
      svc.deleteCampaign(req, user, req.params.id);
      return ok();
    },
  },
  "/api/campaigns/:id/budget": {
    POST: (req) => {
      const user = svc.requireUser(req.db, "agence");
      const { amount } = body(req, amountSchema);
      svc.addBudget(req, user, req.params.id, amount);
      return ok();
    },
  },
  "/api/campaigns/:id/membership": {
    POST: (req) => {
      const user = svc.requireUser(req.db, "clipper");
      svc.setMembership(req, user.id, req.params.id, body(req, membershipSchema));
      return ok();
    },
  },
  // Messagerie par campagne : question du clipper, réponse de l'agence ou de l'équipe ; conversation lue.
  "/api/campaigns/:id/messages": {
    POST: (req) => {
      const user = svc.requireUser(req.db, "clipper", "agence", "admin");
      return ok({ id: sendMessage(req, user, req.params.id, body(req, messageSchema)) }, 201);
    },
  },
  "/api/messages/read": {
    POST: (req) => {
      const user = svc.requireUser(req.db, "clipper", "agence", "admin");
      markThreadRead(req, user, body(req, readThreadSchema));
      return ok();
    },
  },
  "/api/clips": {
    POST: (req) => {
      const user = svc.requireUser(req.db, "clipper");
      const ids = svc.submitClip(req, user, body(req, clipSchema));
      return ok({ id: ids[0], ids }, 201);
    },
  },
  "/api/clips/:id/review": {
    POST: (req) => {
      const admin = svc.requireUser(req.db, "admin");
      svc.reviewClip(req, admin, req.params.id, body(req, reviewClipSchema));
      return ok();
    },
  },
  // Propriété de la vidéo d'un clip confirmée à la main par l'équipe (clip validé avant le contrôle de propriété).
  "/api/clips/:id/ownership": {
    POST: (req) => {
      const admin = svc.requireUser(req.db, "admin");
      body(req, ownershipSchema);
      svc.confirmClipOwnership(req, admin, req.params.id);
      return ok();
    },
  },
  "/api/clips/:id/views": {
    POST: (req) => {
      svc.requireUser(req.db, "admin");
      const { views, likes } = body(req, viewsSchema);
      svc.recordViews(req, req.params.id, views, likes);
      return ok();
    },
  },
  // Recours du clipper contre le refus de son clip (une seule fois), puis décision de l'équipe (motif obligatoire).
  "/api/clips/:id/appeal": {
    POST: (req) => {
      const user = svc.requireUser(req.db, "clipper");
      return ok({ id: submitAppeal(req, user, req.params.id, body(req, appealSchema)) }, 201);
    },
  },
  "/api/appeals/:id/review": {
    POST: (req) => {
      const admin = svc.requireUser(req.db, "admin");
      reviewAppeal(req, admin, req.params.id, body(req, reviewAppealSchema));
      return ok();
    },
  },
  // Relevé des vues (toujours simulé hors ligne) : bouton de l'admin, et l'adresse de la tâche planifiée du serveur.
  "/api/admin/track-views": {
    POST: (req) => {
      const admin = svc.requireUser(req.db, "admin");
      const summary = trackViews(req, "admin");
      logActivity(req.db, "📈", viewsTrackedText(admin.name, summary.updated, summary.failed));
      return ok(summary);
    },
  },
  "/api/cron/views": {
    // Sans CRON_SECRET (comme en développement) ; une requête GET n'est pas enregistrée d'office.
    GET: (req) => {
      const summary = trackViews(req, "cron");
      req.commit();
      return ok(summary);
    },
  },
  // Comptes sociaux du clipper : ajout (code « CB-XXXX »), vérification (toujours simulée hors ligne), retrait.
  "/api/social": {
    POST: (req) => {
      const user = svc.requireUser(req.db, "clipper");
      return ok(svc.addSocialAccount(req, user, body(req, socialAccountSchema)), 201);
    },
  },
  "/api/social/:id/verify": {
    POST: (req) => {
      const user = svc.requireUser(req.db, "clipper");
      return ok(svc.verifySocialAccount(req, user, req.params.id));
    },
  },
  "/api/social/:id": {
    DELETE: (req) => {
      const user = svc.requireUser(req.db, "clipper");
      svc.removeSocialAccount(req, user, req.params.id);
      return ok();
    },
  },
  "/api/withdrawals": {
    POST: (req) => {
      const user = svc.requireUser(req.db, "clipper");
      const { amount, instant } = body(req, withdrawSchema);
      svc.requestWithdrawal(req, user, amount, instant);
      return ok({}, 201);
    },
  },
  "/api/credit": {
    POST: (req) => {
      const user = svc.requireUser(req.db, "agence");
      const { amount, method } = body(req, creditSchema);
      return ok({ ref: svc.requestCredit(req, user, amount, method) }, 201);
    },
  },
  // Paiement en ligne des recharges (Edahabia, CIB) : toujours simulé hors ligne, la page de paiement simulée de l'app.
  "/api/credit/checkout": {
    POST: (req) => {
      const user = svc.requireUser(req.db, "agence");
      const { amount, method } = body(req, checkoutSchema);
      return ok(startOnlineTopUp(req, user, amount, method), 201);
    },
  },
  "/api/credit/checkout/:id": {
    POST: (req) => {
      const user = svc.requireUser(req.db, "agence");
      return ok(resumeOnlineTopUp(req, user, req.params.id));
    },
  },
  "/api/payments/simulate/:id": {
    POST: (req) => {
      const user = svc.requireUser(req.db, "agence");
      const { paid } = body(req, simulatePaymentSchema);
      simulatePayment(req, user, req.params.id, paid);
      return ok();
    },
  },
  // Webhook de Chargily : sans clé (comme ici, toujours), le serveur le refuse de la même façon.
  "/api/payments/chargily/webhook": {
    POST: () => {
      throw new ApiError(503, "Paiement en ligne non configuré");
    },
  },
  "/api/verification": {
    POST: (req) => {
      const user = svc.requireUser(req.db, "agence");
      const { message } = body(req, verificationRequestSchema);
      svc.requestVerification(req, user, message);
      return ok();
    },
  },
  "/api/transactions/:id/review": {
    POST: (req) => {
      const admin = svc.requireUser(req.db, "admin");
      svc.reviewTransaction(req, admin, req.params.id, body(req, reviewTransactionSchema));
      return ok();
    },
  },
  // Facture (recharge) ou reçu (retrait) en PDF, et export CSV des transactions : mêmes en-têtes que le serveur.
  "/api/transactions/:id/document": {
    GET: (req) => {
      const user = svc.requireUser(req.db);
      const { bytes, filename } = transactionDocument(req.db, user, req.params.id);
      return { body: bytes, headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${filename}"`, "Content-Length": String(bytes.byteLength) } };
    },
  },
  "/api/admin/transactions/export": {
    GET: (req) => {
      svc.requireUser(req.db, "admin");
      const q = req.query;
      const filters = exportSchema.parse({ type: q.get("type"), status: q.get("status"), from: q.get("from"), to: q.get("to") });
      return { body: exportTransactions(req.db, filters), headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${csvFilename()}"` } };
    },
  },
  // Clips de l'équipe page par page (modération, fiches d'un clipper, d'une campagne ou d'un clip) : mêmes filtres.
  "/api/admin/clips": {
    GET: (req) => {
      svc.requireUser(req.db, "admin");
      const q = req.query;
      return { data: adminClipPage(req.db, clipListSchema.parse({ status: q.get("status"), sort: q.get("sort"), user: q.get("user"), campaign: q.get("campaign"), ids: q.get("ids"), page: q.get("page") })) };
    },
  },
  // Clips reçus par une agence page par page (Clips reçus, accueil, fiche d'une campagne) : mêmes filtres.
  "/api/agency/clips": {
    GET: (req) => {
      const user = svc.requireUser(req.db, "agence");
      const q = req.query;
      return { data: agencyClipPage(req.db, user.id, agencyClipListSchema.parse({ status: q.get("status"), campaign: q.get("campaign"), ids: q.get("ids"), page: q.get("page") })) };
    },
  },
  // Comptes de l'équipe page par page (liste des utilisateurs, fiche d'un compte) : mêmes filtres.
  "/api/admin/users": {
    GET: (req) => {
      svc.requireUser(req.db, "admin");
      const q = req.query;
      return { data: adminUserPage(req.db, userListSchema.parse({ role: q.get("role"), status: q.get("status"), verification: q.get("verification"), q: q.get("q"), countries: q.get("countries"), ids: q.get("ids"), page: q.get("page") })) };
    },
  },
  // Opérations de l'équipe page par page (Paiements, fiche d'un compte, opération visée par un lien) : mêmes filtres.
  // Journal d'audit : tenu par le serveur seulement (table audit_log, déclencheur de PostgreSQL) ; la version autonome
  // valide les mêmes filtres et répond par un journal vide marqué offline, que la page explique.
  "/api/admin/audit": {
    GET: (req) => {
      svc.requireUser(req.db, "admin");
      const q = req.query;
      auditListSchema.parse({ group: q.get("group"), actor: q.get("actor"), target: q.get("target"), page: q.get("page") });
      return { data: { items: [], total: 0, page: 0, pageSize: AUDIT_PAGE_SIZE, offline: true } };
    },
  },
  // Équipe (écran Équipe) : comptes et invitations tenus par le serveur seulement (emails, codes) ; la version autonome
  // répond par une équipe vide marquée offline, que la page explique.
  "/api/admin/team": {
    GET: (req) => {
      svc.requireUser(req.db, "admin");
      return { data: { items: [], twoFactorRequired: false, emailRedirected: false, offline: true } };
    },
  },
  "/api/admin/transactions": {
    GET: (req) => {
      svc.requireUser(req.db, "admin");
      const q = req.query;
      return { data: adminTransactionPage(req.db, txListSchema.parse({ type: q.get("type"), user: q.get("user"), at: q.get("at"), ids: q.get("ids"), page: q.get("page") })) };
    },
  },
  // Tableau de bord financier (registre des mouvements d'argent) : mêmes filtres, mêmes réponses que le serveur.
  "/api/admin/finance": {
    GET: (req) => {
      svc.requireUser(req.db, "admin");
      const q = req.query;
      return { data: financeReport(req.db, financeSchema.parse({ from: q.get("from"), to: q.get("to"), group: q.get("group"), page: q.get("page") })) };
    },
  },
  "/api/admin/finance/export": {
    GET: (req) => {
      svc.requireUser(req.db, "admin");
      const q = req.query;
      const filters = financeSchema.parse({ from: q.get("from"), to: q.get("to"), group: q.get("group") });
      return { body: exportLedger(req.db, filters), headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${ledgerCsvFilename()}"` } };
    },
  },
  "/api/admin/finance/entries": {
    POST: (req) => {
      const admin = svc.requireUser(req.db, "admin");
      addManualEntry(req, admin, body(req, ledgerEntrySchema));
      return ok({}, 201);
    },
  },
  "/api/admin/users/:id": {
    PATCH: (req) => {
      const admin = svc.requireUser(req.db, "admin");
      const { status } = body(req, userStatusSchema);
      svc.setUserStatus(req, admin, req.params.id, status);
      return ok();
    },
  },
  "/api/admin/users/:id/verification": {
    POST: (req) => {
      const admin = svc.requireUser(req.db, "admin");
      svc.reviewVerification(req, admin, req.params.id, body(req, verificationReviewSchema));
      return ok();
    },
  },
  // Vérification des clippers : fiche d'examen et décision de l'équipe, réponse du clipper à une demande d'informations.
  "/api/admin/clippers/:id/verification": {
    GET: (req) => {
      svc.requireUser(req.db, "admin");
      return { data: svc.clipperReviewFor(req, req.params.id) };
    },
    POST: (req) => {
      const admin = svc.requireUser(req.db, "admin");
      svc.decideClipperReview(req, admin, req.params.id, body(req, clipperDecisionSchema));
      return ok();
    },
  },
  "/api/me/verification": {
    POST: (req) => {
      const user = svc.requireUser(req.db, "clipper");
      svc.answerClipperReview(req, user, body(req, clipperAnswerSchema));
      return ok();
    },
  },
  // Académie : leçons écrites, modifiées, rangées et supprimées par l'équipe.
  "/api/lessons": {
    POST: (req) => {
      const admin = svc.requireUser(req.db, "admin");
      return ok({ id: createLesson(req.db, admin, body(req, lessonSchema)) }, 201);
    },
  },
  "/api/lessons/:id": {
    PUT: (req) => {
      const admin = svc.requireUser(req.db, "admin");
      updateLesson(req.db, admin, req.params.id, body(req, lessonSchema));
      return ok();
    },
    DELETE: (req) => {
      const admin = svc.requireUser(req.db, "admin");
      deleteLesson(req.db, admin, req.params.id);
      return ok();
    },
  },
  "/api/lessons/:id/move": {
    POST: (req) => {
      svc.requireUser(req.db, "admin");
      moveLesson(req.db, req.params.id, body(req, lessonMoveSchema).direction);
      return ok();
    },
  },
  "/api/admin/settings": {
    PATCH: (req) => {
      const admin = svc.requireUser(req.db, "admin");
      const patch = body(req, settingsSchema);
      Object.assign(req.db.settings, patch);
      logActivity(req.db, "⚙️", `Réglages modifiés par ${admin.name} : ${Object.keys(patch).join(", ")}.`);
      return ok();
    },
  },
};

function match(pathname: string) {
  const parts = pathname.split("/");
  for (const [pattern, methods] of Object.entries(routes)) {
    const p = pattern.split("/");
    if (p.length !== parts.length) continue;
    const params: Record<string, string> = {};
    if (p.every((seg, i) => (seg.startsWith(":") ? (params[seg.slice(1)] = decodeURIComponent(parts[i])) !== "" : seg === parts[i]))) return { methods, params };
  }
  return null;
}

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

async function handle(path: string, init: { method?: string; body?: BodyInit | null } = {}): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const url = new URL(path, "http://clipboost.local");
  const route = match(url.pathname);
  if (!route) return json({}, 404);
  const handler = route.methods[method];
  if (!handler) return json({}, 405);
  const db = await load();
  const commit = () => save(db);
  try {
    const res = await handler({ db, commit, body: typeof init.body === "string" ? init.body : undefined, params: route.params, query: url.searchParams });
    if (method !== "GET") commit();
    if ("body" in res) return new Response(res.body, { status: res.status ?? 200, headers: res.headers });
    return json(res.data, res.status);
  } catch (err) {
    if (err instanceof ApiError) return json({ error: err.message }, err.status);
    if (err instanceof ZodError) return json({ error: err.issues[0]?.message ?? "Données invalides" }, 400);
    console.error(err);
    return json({ error: "Erreur interne du serveur" }, 500);
  }
}

// Les requêtes sont traitées l'une après l'autre, comme des transactions successives.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
}

export const offlineApi = {
  /** Même signature que fetch() pour les chemins /api/*. */
  fetch: (path: string, init?: { method?: string; body?: BodyInit | null }) => serial(() => handle(path, init)),
  /** Efface les données enregistrées dans ce navigateur : les données d'exemple seront recréées. */
  reset: () => serial(async () => clear()),
  /** Comptes d'exemple de l'écran de connexion, avec leurs mots de passe (web/offline/seed.ts). */
  demoAccounts: DEMO_ACCOUNTS,
};

(globalThis as { __CLIPBOOST_OFFLINE__?: typeof offlineApi }).__CLIPBOOST_OFFLINE__ = offlineApi;
