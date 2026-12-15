import { requireTeam } from "@/lib/server/auth";
import { body, json, route } from "@/lib/server/http";
import { anonymizeAccount, deletionCheck } from "@/lib/server/services/deletion";
import { accountDeletionSchema } from "@/lib/server/validation";

export const dynamic = "force-dynamic";

// L'équipe supprime (anonymise) un compte quand plus rien ne lui est dû ni n'est en cours (services/deletion.ts) ; motif
// exigé si le titulaire ne l'a pas demandé dans l'app. Inscrit au journal d'audit. GET : ce qui l'empêche encore
// ({ blockers }), affiché sur la fiche du compte avant toute tentative.
export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, { params }) => {
  await requireTeam("comptes");
  return json({ blockers: await deletionCheck((await params).id) });
});

export const POST = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const admin = await requireTeam("comptes");
  const { reason } = await body(req, accountDeletionSchema);
  await anonymizeAccount(admin, (await params).id, reason);
  return json({ ok: true });
});
