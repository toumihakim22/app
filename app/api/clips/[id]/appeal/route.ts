import { route, json, body } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rate-limit";
import { requireUser } from "@/lib/server/auth";
import { submitAppeal } from "@/lib/server/services/appeals";
import { appealSchema } from "@/lib/server/validation";

/** Recours du clipper contre le refus de son clip (une seule fois par clip) : message et capture d'écran. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const user = await requireUser("clipper");
  await rateLimit("appeal", user.id);
  const { id } = await submitAppeal(user, (await params).id, await body(req, appealSchema));
  return json({ ok: true, id }, { status: 201 });
});
