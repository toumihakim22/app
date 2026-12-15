import { route, json, body } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rate-limit";
import { assertTeam, requireUser } from "@/lib/server/auth";
import { sendMessage } from "@/lib/server/services/messages";
import { messageSchema } from "@/lib/server/validation";

/**
 * Message d'une conversation de campagne : question du clipper (sa conversation), réponse de l'agence propriétaire ou,
 * pour une campagne de LOOP, de l'équipe ({ body, clipperId }). Le service limite à 30 messages par 10 minutes ;
 * la limite ci-dessous compte aussi les envois refusés.
 */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const user = await requireUser("clipper", "agence", "admin");
  // Équipe : domaine Messages (lib/server/team.ts).
  if (user.role === "admin") assertTeam(user, "messages");
  await rateLimit("message", user.id);
  const { id } = await sendMessage(user, (await params).id, await body(req, messageSchema));
  return json({ ok: true, id }, { status: 201 });
});
