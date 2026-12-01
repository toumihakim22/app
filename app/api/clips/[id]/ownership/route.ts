import { route, json, body } from "@/lib/server/http";
import { requireUser } from "@/lib/server/auth";
import { confirmClipOwnership } from "@/lib/server/services/clips";
import { ownershipSchema } from "@/lib/server/validation";

/** Propriété de la vidéo d'un clip confirmée à la main par l'équipe (vérification que l'API n'a pas pu faire). */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const admin = await requireUser("admin");
  await body(req, ownershipSchema);
  await confirmClipOwnership(admin, (await params).id);
  return json({ ok: true });
});
