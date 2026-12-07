import { route, json, body, clientIp, ApiError } from "@/lib/server/http";
import { pendingSecondFactor } from "@/lib/server/auth";
import { forgive, rateLimit } from "@/lib/server/rate-limit";
import { SECOND_FACTOR_EXPIRED, verifySecondFactor } from "@/lib/server/services/two-factor";
import { twoFactorSchema } from "@/lib/server/validation";

/**
 * Double authentification de l'équipe : code à 6 chiffres de l'application d'authentification, après le mot de passe
 * (POST /api/auth/login ou /api/auth/reset, moins de 10 minutes avant). À la première connexion, `secret` (clé proposée)
 * accompagne le premier code. Juste : session complète ouverte. Essais limités par adresse IP et par compte ; seuls
 * les échecs comptent, comme pour la connexion.
 */
export const POST = route(async (req) => {
  const ip = clientIp(req);
  await rateLimit("twoFactorIp", ip);
  const { code, secret } = await body(req, twoFactorSchema);
  const user = await pendingSecondFactor();
  if (!user) throw new ApiError(401, SECOND_FACTOR_EXPIRED);
  await rateLimit("twoFactor", user.id);
  await verifySecondFactor(user, code, secret);
  await forgive("twoFactorIp", ip);
  await forgive("twoFactor", user.id);
  return json({ ok: true, role: user.role });
});
