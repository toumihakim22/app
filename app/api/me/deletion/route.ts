import { requireUserBeforeConsent } from "@/lib/server/auth";
import { body, json, route } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rate-limit";
import { cancelDeletion, requestDeletion } from "@/lib/server/services/deletion";
import { deletionRequestSchema } from "@/lib/server/validation";

// Suppression de son compte (clipper ou agence ; mission globale, phase 3 F) : demande, avec le mot de passe actuel si le
// compte en a un (limite « password » : essais de mot de passe), ou annulation. L'équipe supprime ensuite le compte quand
// plus rien ne lui est dû (services/deletion.ts). Possible avant d'accepter de nouvelles conditions : refuser les
// conditions ne doit pas empêcher de quitter le service.
export const POST = route(async (req) => {
  const user = await requireUserBeforeConsent("clipper", "agence");
  await rateLimit("password", user.id);
  const data = await body(req, deletionRequestSchema);
  return json({ ok: true, requestedAt: await requestDeletion(user, data.password) });
});

export const DELETE = route(async () => {
  const user = await requireUserBeforeConsent("clipper", "agence");
  await rateLimit("profile", user.id);
  await cancelDeletion(user);
  return json({ ok: true });
});
