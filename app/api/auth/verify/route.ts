import { route, json, body, clientIp } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rate-limit";
import { verifySignup } from "@/lib/server/services/accounts";
import { verifySchema } from "@/lib/server/validation";

export const POST = route(async (req) => {
  await rateLimit("verify", clientIp(req));
  const { email, code } = await body(req, verifySchema);
  await verifySignup(email, code);
  return json({ ok: true });
});
