import { route, json, body, clientIp } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rate-limit";
import { requestSignup } from "@/lib/server/services/accounts";
import { signupSchema } from "@/lib/server/validation";

export const POST = route(async (req) => {
  await rateLimit("signup", clientIp(req));
  const data = await body(req, signupSchema);
  const { email, devCode } = await requestSignup(data);
  return json({ ok: true, email, devCode });
});
