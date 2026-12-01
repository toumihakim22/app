import { route, json, body, clientIp } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rate-limit";
import { requestPasswordReset } from "@/lib/server/services/accounts";
import { forgotSchema } from "@/lib/server/validation";

export const POST = route(async (req) => {
  await rateLimit("forgot", clientIp(req));
  const { email } = await body(req, forgotSchema);
  const { devCode } = await requestPasswordReset(email);
  return json({ ok: true, devCode });
});
