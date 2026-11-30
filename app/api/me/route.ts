import { route, json, body } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rate-limit";
import { requireUser } from "@/lib/server/auth";
import { updateProfile } from "@/lib/server/services/profile";
import { profileSchema } from "@/lib/server/validation";

export const PATCH = route(async (req) => {
  const user = await requireUser();
  // Profil et moyen de retrait (compte vers lequel les gains sont payés).
  await rateLimit("profile", user.id);
  await updateProfile(user, await body(req, profileSchema));
  return json({ ok: true });
});
