import { route, json, body } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rate-limit";
import { requireUser } from "@/lib/server/auth";
import { addSocialAccount } from "@/lib/server/services/social";
import { socialAccountSchema } from "@/lib/server/validation";

/** Le clipper ajoute son compte d'une plateforme : `{ id, code }`, le code « CB-XXXX » à coller dans la bio du compte. */
export const POST = route(async (req) => {
  const user = await requireUser("clipper");
  await rateLimit("social", user.id);
  const { id, code } = await addSocialAccount(user, await body(req, socialAccountSchema));
  return json({ ok: true, id, code }, { status: 201 });
});
