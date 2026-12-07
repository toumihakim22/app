import { route, json, body, clientIp } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rate-limit";
import { resetPassword } from "@/lib/server/services/accounts";
import { twoFactorStep } from "@/lib/server/services/two-factor";
import { resetSchema } from "@/lib/server/validation";

export const POST = route(async (req) => {
  await rateLimit("reset", clientIp(req));
  const { email, code, password } = await body(req, resetSchema);
  const user = await resetPassword(email, code, password);
  // Compte de l'équipe : le nouveau mot de passe ne suffit pas, le code de la double authentification reste demandé.
  return json({ ok: true, ...(await twoFactorStep(user)) });
});
