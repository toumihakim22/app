import { route, json } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rate-limit";
import { requireUser } from "@/lib/server/auth";
import { verifySocialAccount } from "@/lib/server/services/social";

/** Vérification du code dans la bio du compte (API de la plateforme) ; `simulated` : plateforme sans identifiants (développement seulement). */
export const POST = route<{ params: Promise<{ id: string }> }>(async (_req, { params }) => {
  const user = await requireUser("clipper");
  // Chaque tentative interroge l'API de la plateforme (quotas) : 10 essais par quart d'heure.
  await rateLimit("socialVerify", user.id);
  const { simulated } = await verifySocialAccount(user, (await params).id);
  return json({ ok: true, simulated });
});
