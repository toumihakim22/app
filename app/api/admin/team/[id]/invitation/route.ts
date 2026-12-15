import { body, json, route } from "@/lib/server/http";
import { requireTeam } from "@/lib/server/auth";
import { appOrigin } from "@/lib/server/oauth";
import { resendInvitation } from "@/lib/server/services/team";
import { teamResendSchema } from "@/lib/server/validation";

/** Renvoie l'invitation d'un membre qui n'a pas encore choisi son mot de passe ({ locale }) → { emailSent, devCode? }. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const me = await requireTeam("complet");
  const { locale } = await body(req, teamResendSchema);
  return json({ ok: true, ...(await resendInvitation(me, (await params).id, locale, appOrigin(req))) });
});
