import { route, json } from "@/lib/server/http";
import { requireTeam } from "@/lib/server/auth";
import { adminTransactionPage } from "@/lib/server/services/transaction-pages";
import { txListSchema } from "@/lib/server/validation";

export const dynamic = "force-dynamic";

/**
 * Opérations pour l'équipe, page par page (Paiements, fiche d'un compte, opération visée par un lien, modale ouverte) :
 * filtres type, user, page ou at, ou ids → { items, users, total, page, pageSize, type, at }
 * (services/transaction-pages.ts). /api/state n'envoie à l'équipe que les opérations en cours.
 */
export const GET = route(async (req) => {
  await requireTeam("argent", "comptes");
  const q = req.nextUrl.searchParams;
  return json(await adminTransactionPage(txListSchema.parse({
    type: q.get("type"), user: q.get("user"), at: q.get("at"), ids: q.get("ids"), page: q.get("page"),
  })));
});
