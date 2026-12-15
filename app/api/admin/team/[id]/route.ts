import { body, json, route } from "@/lib/server/http";
import { requireTeam } from "@/lib/server/auth";
import { setMemberRights, setMemberStatus } from "@/lib/server/services/team";
import { teamMemberSchema } from "@/lib/server/validation";

/**
 * Un autre membre de l'équipe : ses droits ({ rights } : null pour l'accès complet, sinon ses domaines) ou son statut
 * ({ status, reason } : suspension avec motif, réactivation). Accès complet seulement ; inscrit au journal d'audit.
 */
export const PATCH = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const me = await requireTeam("complet");
  const input = await body(req, teamMemberSchema);
  const { id } = await params;
  if (input.rights !== undefined) await setMemberRights(me, id, input.rights);
  else if (input.status) await setMemberStatus(me, id, input.status, input.reason);
  return json({ ok: true });
});
