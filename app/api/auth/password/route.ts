import { route, json, body } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rate-limit";
import { requireUser } from "@/lib/server/auth";
import { changePassword } from "@/lib/server/services/accounts";
import { changePasswordSchema } from "@/lib/server/validation";

export const POST = route(async (req) => {
  const user = await requireUser();
  // Le mot de passe actuel ne se devine pas depuis une session ouverte : essais limités par compte.
  await rateLimit("password", user.id);
  const { current, next } = await body(req, changePasswordSchema);
  await changePassword(user.id, current, next);
  return json({ ok: true });
});
