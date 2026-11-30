import { route, json, body, clientIp } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rate-limit";
import { login } from "@/lib/server/services/accounts";
import { loginSchema } from "@/lib/server/validation";

export const POST = route(async (req) => {
  const { email, password } = await body(req, loginSchema);
  // Un appareil qui essaie beaucoup de comptes, un compte essayé depuis un appareil, un compte essayé depuis beaucoup
  // d'adresses IP. L'email est déjà en minuscules, sans espaces (loginSchema) : « A@x.dz » et « a@x.dz » comptent ensemble.
  const ip = clientIp(req);
  await rateLimit("loginIp", ip);
  await rateLimit("login", `${ip} ${email}`);
  await rateLimit("loginEmail", email);
  const user = await login(email, password);
  return json({ ok: true, role: user.role });
});
