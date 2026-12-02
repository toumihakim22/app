import { route } from "@/lib/server/http";
import { requireUser } from "@/lib/server/auth";
import { ledgerCsvFilename } from "@/lib/server/ledger";
import { exportLedger } from "@/lib/server/services/finance";
import { financeSchema } from "@/lib/server/validation";

export const dynamic = "force-dynamic";

/** Export CSV du registre des mouvements d'argent (Excel en français) ; filtres facultatifs : from, to, group. */
export const GET = route(async (req) => {
  await requireUser("admin");
  const q = req.nextUrl.searchParams;
  const filters = financeSchema.parse({ from: q.get("from"), to: q.get("to"), group: q.get("group") });
  return new Response(await exportLedger(filters), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${ledgerCsvFilename()}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
