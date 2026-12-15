import { route, json, body } from "@/lib/server/http";
import { requireTeam } from "@/lib/server/auth";
import { setUserStatus } from "@/lib/server/services/profile";
import { userStatusSchema } from "@/lib/server/validation";

export const PATCH = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const admin = await requireTeam("comptes");
  const { status, reason } = await body(req, userStatusSchema);
  await setUserStatus(admin, (await params).id, status, reason);
  return json({ ok: true });
});
