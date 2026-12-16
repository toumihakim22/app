import { route, json } from "@/lib/server/http";
import { requireTeam } from "@/lib/server/auth";
import { adminUserPage } from "@/lib/server/services/user-pages";
import { userListSchema } from "@/lib/server/validation";

export const dynamic = "force-dynamic";

/**
 * Comptes pour l'équipe, page par page (liste des utilisateurs, fiche d'un compte ouverte par un lien, page « Vérification
 * des clippers ») : filtres role, status, verification (statut d'examen des clippers), q, countries, page, ou ids → { items, related, total, page, pageSize } (services/user-pages.ts). /api/state
 * n'envoie à l'équipe que leurs compteurs et les comptes que ses autres données nomment.
 */
export const GET = route(async (req) => {
  await requireTeam("comptes");
  const q = req.nextUrl.searchParams;
  return json(await adminUserPage(userListSchema.parse({
    role: q.get("role"), status: q.get("status"), verification: q.get("verification"), q: q.get("q"), countries: q.get("countries"), ids: q.get("ids"), page: q.get("page"),
  })));
});
