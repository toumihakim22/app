import { route } from "@/lib/server/http";
import { requireTeam } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { audit } from "@/lib/server/events";
import { csvFilename } from "@/lib/server/documents";
import { exportTransactions } from "@/lib/server/services/documents";
import { exportSchema } from "@/lib/server/validation";

export const dynamic = "force-dynamic";

/**
 * Export CSV des transactions pour l'équipe (Excel en français) ; filtres facultatifs : type, status, from, to. Le fichier
 * nomme les clippers et les agences (nom, email) : chaque export est inscrit au journal d'audit avec son auteur et ses filtres.
 */
export const GET = route(async (req) => {
  const admin = await requireTeam("argent");
  const q = req.nextUrl.searchParams;
  const filters = exportSchema.parse({ type: q.get("type"), status: q.get("status"), from: q.get("from"), to: q.get("to") });
  const csv = await exportTransactions(filters);
  await audit(await getDb(), admin, "export.transactions", { type: "export", id: "transactions" }, { details: { filters } });
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${csvFilename()}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
