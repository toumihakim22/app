import { route, json, body, clientIp } from "@/lib/server/http";
import { knownDevice } from "@/lib/server/auth";
import { forgive, rateLimit, type LimitName } from "@/lib/server/rate-limit";
import { login } from "@/lib/server/services/accounts";
import { twoFactorStep } from "@/lib/server/services/two-factor";
import { loginSchema } from "@/lib/server/validation";

export const POST = route(async (req) => {
  const { email, password } = await body(req, loginSchema);
  // Un appareil qui essaie beaucoup de comptes, un compte essayé depuis un appareil, un compte essayé depuis beaucoup
  // d'adresses IP. L'email est déjà en minuscules, sans espaces (loginSchema) : « A@x.dz » et « a@x.dz » comptent ensemble.
  // Depuis un appareil qui s'est déjà connecté à ce compte, la limite par appareil remplace celle par email : un tiers qui
  // essaie des mots de passe sur ce compte ne bloque pas son titulaire. Chaque essai est compté avant la vérification du
  // mot de passe (des essais simultanés ne dépassent jamais une limite), puis rendu s'il réussit : seuls les échecs comptent.
  const ip = clientIp(req);
  const device = await knownDevice(email);
  const limits: [LimitName, string][] = [["loginIp", ip], ["login", `${ip} ${email}`], device ? ["loginDevice", device] : ["loginEmail", email]];
  for (const [name, subject] of limits) await rateLimit(name, subject);
  const user = await login(email, password);
  for (const [name, subject] of limits) await forgive(name, subject);
  // Compte de l'équipe : session en attente du code de la double authentification (POST /api/auth/2fa).
  return json({ ok: true, role: user.role, ...(await twoFactorStep(user)) });
});
