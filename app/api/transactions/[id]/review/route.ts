import { route, json, body } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rate-limit";
import { requireTeam } from "@/lib/server/auth";
import { reviewTransaction } from "@/lib/server/services/wallet";
import { reviewTransactionSchema } from "@/lib/server/validation";

/** L'équipe paie un retrait ou confirme une recharge annoncée (montant confirmé, contrôlé par le serveur), ou la rejette. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const admin = await requireTeam("argent");
  await rateLimit("review", admin.id);
  await reviewTransaction(admin, (await params).id, await body(req, reviewTransactionSchema));
  return json({ ok: true });
});
