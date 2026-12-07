import { route, json, body } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rate-limit";
import { requireUser } from "@/lib/server/auth";
import { requestCredit } from "@/lib/server/services/wallet";
import { creditSchema } from "@/lib/server/validation";

/**
 * Recharge annoncée par une agence (virement bancaire) : en cours jusqu'à la confirmation de l'équipe. Carte Edahabia ou
 * CIB : paiement en ligne (POST /api/credit/checkout), refusé ici. Carte Visa / Mastercard : moyen retiré (validation.ts).
 */
export const POST = route(async (req) => {
  const user = await requireUser("agence");
  await rateLimit("credit", user.id);
  const { amount, method } = await body(req, creditSchema);
  const ref = await requestCredit(user, amount, method);
  return json({ ok: true, ref }, { status: 201 });
});
