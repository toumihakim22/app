import { route, json } from "@/lib/server/http";
import { requireUser } from "@/lib/server/auth";
import { adminClipPage } from "@/lib/server/services/clip-pages";
import { clipListSchema } from "@/lib/server/validation";

export const dynamic = "force-dynamic";

/**
 * Clips pour l'équipe, page par page (modération, fiche d'un clipper ou d'une campagne, fiche ouverte par un lien) :
 * filtres status, sort, user, campaign, page, ou ids → { items, related, total, page, pageSize, counts }
 * (services/clip-pages.ts). /api/state n'envoie à l'équipe que leurs compteurs et les clips des recours et des retraits.
 */
export const GET = route(async (req) => {
  await requireUser("admin");
  const q = req.nextUrl.searchParams;
  return json(await adminClipPage(clipListSchema.parse({
    status: q.get("status"), sort: q.get("sort"), user: q.get("user"), campaign: q.get("campaign"), ids: q.get("ids"), page: q.get("page"),
  })));
});
