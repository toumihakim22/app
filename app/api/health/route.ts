import { json, route } from "@/lib/server/http";
import { health } from "@/lib/server/services/health";

export const dynamic = "force-dynamic";

/**
 * État du service pour une surveillance extérieure (lib/server/services/health.ts) : 200 si tout va bien, 503 sinon
 * (base injoignable, relevé des vues en retard, envoi des emails en échec). Public, jamais mis en cache.
 */
export const GET = route(async () => {
  const state = await health();
  return json(state, { status: state.ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
});

export const HEAD = GET;
