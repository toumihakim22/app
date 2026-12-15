import { route, json, body } from "@/lib/server/http";
import { requireTeam } from "@/lib/server/auth";
import { audit, logActivity } from "@/lib/server/events";
import { getDb } from "@/lib/server/db";
import { saveSettings } from "@/lib/server/settings";
import { settingsSchema } from "@/lib/server/validation";

export const PATCH = route(async (req) => {
  const admin = await requireTeam("complet");
  const patch = await body(req, settingsSchema);
  // Réglages dont la valeur change : au journal d'audit, avant et après, dans la transaction qui les enregistre.
  await saveSettings(patch, (tx, changes) => audit(tx, admin, "reglages.modifies", { type: "reglages", id: "site" }, { details: { changes } }));
  await logActivity(await getDb(), "⚙️", `Réglages modifiés par ${admin.name} : ${Object.keys(patch).join(", ")}.`);
  return json({ ok: true });
});
