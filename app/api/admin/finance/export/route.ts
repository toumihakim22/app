import { route } from "@/lib/server/http";
import { requireTeam } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { audit } from "@/lib/server/events";
import { ledgerCsvFilename } from "@/lib/server/ledger";
import { exportLedger } from "@/lib/server/services/finance";
import { financeSchema } from "@/lib/server/validation";

export const dynamic = "force-dynamic";

/**
 * Export CSV du registre des mouvements d'argent (Excel en français) ; filtres facultatifs : from, to, group. Inscrit au
 * journal d'audit avec son auteur et ses filtres.
 */
export const GET = route(async (req) => {
  const admin = await requireTeam("argent");
  const q = req.nextUrl.searchParams;
  const filters = financeSchema.parse({ from: q.get("from"), to: q.get("to"), group: q.get("group") });
  const csv = await exportLedger(filters);
  await audit(await getDb(), admin, "export.registre", { type: "export", id: "registre" }, { details: { filters } });
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${ledgerCsvFilename()}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
