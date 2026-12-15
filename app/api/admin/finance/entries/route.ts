import { route, json, body } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rate-limit";
import { requireTeam } from "@/lib/server/auth";
import { addManualEntry } from "@/lib/server/services/finance";
import { ledgerEntrySchema } from "@/lib/server/validation";

/** Écriture de l'équipe au registre : correction du crédit d'une agence ou frais d'un prestataire de paiement, motivée. */
export const POST = route(async (req) => {
  const admin = await requireTeam("argent");
  await rateLimit("review", admin.id);
  await addManualEntry(admin, await body(req, ledgerEntrySchema));
  return json({ ok: true }, { status: 201 });
});
