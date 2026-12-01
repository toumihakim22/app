import { route, json, clientIp } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rate-limit";
import { lookupReferral } from "@/lib/server/services/referrals";

type Ctx = { params: Promise<{ code: string }> };

/**
 * Code d'un lien de parrainage (public, sans connexion) : le prénom du parrain pour « Invité par … » sur l'écran
 * d'inscription ; 404 pour un code inconnu (l'inscription reste possible, le code est alors ignoré).
 */
export const GET = route<Ctx>(async (req, { params }) => {
  await rateLimit("referral", clientIp(req));
  const { code } = await params;
  return json(await lookupReferral(code));
});
