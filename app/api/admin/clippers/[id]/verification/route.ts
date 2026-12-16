import { route, json, body } from "@/lib/server/http";
import { requireTeam } from "@/lib/server/auth";
import { clipperReviewFor, decideClipperReview } from "@/lib/server/services/clipper-review";
import { clipperDecisionSchema } from "@/lib/server/validation";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Vérification des clippers : statut de l'examen d'un clipper, note en cours et historique (avec ses auteurs). */
export const GET = route<Ctx>(async (_req, { params }) => {
  await requireTeam("comptes");
  return json(await clipperReviewFor((await params).id));
});

/**
 * Décision de l'équipe sur le profil d'un clipper : en cours d'examen, vérifié, refusé (motif obligatoire) ou
 * informations complémentaires demandées (ce qui est demandé, obligatoire). Rien d'autre ne change pour le clipper.
 */
export const POST = route<Ctx>(async (req, { params }) => {
  const admin = await requireTeam("comptes");
  const { status, message } = await body(req, clipperDecisionSchema);
  await decideClipperReview(admin, (await params).id, status, message);
  return json({ ok: true });
});
