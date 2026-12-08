import { route, json, body } from "@/lib/server/http";
import { requireUser } from "@/lib/server/auth";
import { recordViews } from "@/lib/server/services/clips";
import { viewsSchema } from "@/lib/server/validation";

/** Vues (et likes, facultatifs) relevées à la main par l'équipe : inscrites au journal d'audit avec leur auteur. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const admin = await requireUser("admin");
  const { views, likes } = await body(req, viewsSchema);
  await recordViews((await params).id, views, likes, { actor: admin });
  return json({ ok: true });
});
