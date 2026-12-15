import { body, json, route } from "@/lib/server/http";
import { requireTeam } from "@/lib/server/auth";
import { adminTwoFactorOptional, emailRedirect } from "@/lib/server/config";
import { appOrigin } from "@/lib/server/oauth";
import { inviteMember, teamMembers } from "@/lib/server/services/team";
import { teamInviteSchema } from "@/lib/server/validation";

export const dynamic = "force-dynamic";

/**
 * Comptes de l'équipe, avec leurs droits (écran « Équipe ») : accès complet seulement (lib/server/team.ts). Avec, pour
 * expliquer l'invitation : la double authentification exigée ou non (facultative sur le staging seulement) et les emails
 * envoyés à la boîte unique du staging (EMAIL_REDIRECT_TO) au lieu de leurs destinataires.
 */
export const GET = route(async () => {
  const me = await requireTeam("complet");
  return json({ items: await teamMembers(me), twoFactorRequired: !adminTwoFactorOptional(), emailRedirected: emailRedirect() !== null });
});

/**
 * Invite un compte dans l'équipe ({ name, email, rights, locale }) → { id, emailSent, devCode? } (services/team.ts) :
 * l'invité reçoit par email un code pour choisir son mot de passe sur la page « Rejoindre l'équipe » de ce site.
 */
export const POST = route(async (req) => {
  const me = await requireTeam("complet");
  const input = await body(req, teamInviteSchema);
  return json({ ok: true, ...(await inviteMember(me, input, appOrigin(req))) }, { status: 201 });
});
