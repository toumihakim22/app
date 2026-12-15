import { route, json } from "@/lib/server/http";
import { requireTeam } from "@/lib/server/auth";
import { auditPage } from "@/lib/server/services/audit-pages";
import { auditListSchema } from "@/lib/server/validation";

export const dynamic = "force-dynamic";

/**
 * Journal d'audit pour l'équipe, page par page : filtres group (famille d'opérations), actor (auteur), target (élément
 * visé), page → { items, total, page, pageSize } (services/audit-pages.ts). Lecture seule : rien ne s'y modifie.
 */
export const GET = route(async (req) => {
  await requireTeam("complet");
  const q = req.nextUrl.searchParams;
  return json(await auditPage(auditListSchema.parse({ group: q.get("group"), actor: q.get("actor"), target: q.get("target"), page: q.get("page") })));
});
