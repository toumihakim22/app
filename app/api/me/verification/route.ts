import { route, json, body } from "@/lib/server/http";
import { requireUser } from "@/lib/server/auth";
import { answerClipperReview } from "@/lib/server/services/clipper-review";
import { clipperAnswerSchema } from "@/lib/server/validation";

/**
 * Réponse du clipper à une demande d'informations de l'équipe sur son profil : texte et 3 justificatifs au plus (images
 * JPEG, PNG ou WebP, visibles par lui et par l'équipe seulement). Son profil repasse « en attente d'examen ».
 */
export const POST = route(async (req) => {
  const user = await requireUser("clipper");
  const { message, files } = await body(req, clipperAnswerSchema);
  await answerClipperReview(user, message, files);
  return json({ ok: true });
});
