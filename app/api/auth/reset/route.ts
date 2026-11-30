import { route, json, body, clientIp } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rate-limit";
import { resetPassword } from "@/lib/server/services/accounts";
import { resetSchema } from "@/lib/server/validation";

export const POST = route(async (req) => {
  await rateLimit("reset", clientIp(req));
  const { email, code, password } = await body(req, resetSchema);
  await resetPassword(email, code, password);
  return json({ ok: true });
});
