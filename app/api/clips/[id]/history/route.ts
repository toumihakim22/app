import { route, json } from "@/lib/server/http";
import { requireTeam } from "@/lib/server/auth";
import { clipHistory } from "@/lib/server/services/state";

export const dynamic = "force-dynamic";

/**
 * Historique jour par jour d'un clip (14 derniers jours : vues, likes, gain du jour) pour la fiche d'examen de l'équipe,
 * chargé à son ouverture → { history } ; 404 « Clip introuvable ».
 */
export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, { params }) => {
  await requireTeam("clips", "campagnes", "comptes", "argent");
  return json({ history: await clipHistory((await params).id) });
});
