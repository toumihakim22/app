import { route, json } from "@/lib/server/http";
import { requireTeam } from "@/lib/server/auth";
import { financeReport } from "@/lib/server/services/finance";
import { financeSchema } from "@/lib/server/validation";

export const dynamic = "force-dynamic";

/** Tableau de bord financier de l'équipe : indicateurs, anomalies et détail des mouvements ; filtres from, to, group, page. */
export const GET = route(async (req) => {
  await requireTeam("argent");
  const q = req.nextUrl.searchParams;
  return json(await financeReport(financeSchema.parse({ from: q.get("from"), to: q.get("to"), group: q.get("group"), page: q.get("page") })));
});
