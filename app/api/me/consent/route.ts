import { requireUserBeforeConsent } from "@/lib/server/auth";
import { body, json, route } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rate-limit";
import { acceptConsent } from "@/lib/server/services/consent";
import { consentSchema } from "@/lib/server/validation";

// Écran des conditions : un clipper ou une agence accepte la version en vigueur des conditions d'utilisation et de la
// politique de confidentialité, et atteste avoir l'âge minimum actuel (lib/server/legal.ts).
export const POST = route(async (req) => {
  const user = await requireUserBeforeConsent("clipper", "agence");
  await rateLimit("profile", user.id);
  const data = await body(req, consentSchema);
  return json({ ok: true, consent: await acceptConsent(user, data.locale ?? user.locale) });
});
