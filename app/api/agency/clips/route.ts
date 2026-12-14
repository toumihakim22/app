import { route, json } from "@/lib/server/http";
import { requireUser } from "@/lib/server/auth";
import { agencyClipPage } from "@/lib/server/services/clip-pages";
import { agencyClipListSchema } from "@/lib/server/validation";

export const dynamic = "force-dynamic";

/**
 * Clips reçus par l'agence sur ses campagnes, page par page (page Clips reçus, derniers clips de l'accueil et d'une
 * campagne) : filtres status, campaign, page, ou ids → { items, related, users, total, page, pageSize, counts }
 * (services/clip-pages.ts). /api/state n'envoie à l'agence que leurs compteurs par campagne (clipStats).
 */
export const GET = route(async (req) => {
  const user = await requireUser("agence");
  const q = req.nextUrl.searchParams;
  return json(await agencyClipPage(user.id, agencyClipListSchema.parse({ status: q.get("status"), campaign: q.get("campaign"), ids: q.get("ids"), page: q.get("page") })));
});
