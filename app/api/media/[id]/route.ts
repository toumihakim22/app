import { eq } from "drizzle-orm";
import { currentUser } from "@/lib/server/auth";
import { teamCan } from "@/lib/server/team";
import { getDb, schema } from "@/lib/server/db";
import { notFound, route } from "@/lib/server/http";

// Image envoyée par un utilisateur. Photo de profil, couverture, photo de campagne : publiques comme les pages qui les
// affichent ; une image n'est jamais modifiée (une nouvelle image a une nouvelle adresse) : elle peut rester en cache
// indéfiniment. Preuve d'un recours (capture d'écran d'un clip refusé) : réservée au clipper qui l'a envoyée et à
// l'équipe (domaines Modération des clips ou Utilisateurs, lib/server/team.ts), jamais gardée en cache ; pour tout autre
// visiteur, elle n'existe pas (404, comme une adresse inconnue).
export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, { params }) => {
  const { id } = await params;
  if (!/^[a-z0-9]{16}$/.test(id)) throw notFound("Image introuvable");
  const db = await getDb();
  const [m] = await db.select({ ownerId: schema.media.ownerId, mime: schema.media.mime, data: schema.media.data }).from(schema.media).where(eq(schema.media.id, id));
  if (!m) throw notFound("Image introuvable");
  const [proof] = await db.select({ id: schema.appeals.id }).from(schema.appeals).where(eq(schema.appeals.proof, `/api/media/${id}`)).limit(1);
  if (proof) {
    const user = await currentUser();
    const team = user?.role === "admin" && teamCan(user.teamRights, "clips", "comptes");
    if (!user || (!team && user.id !== m.ownerId)) throw notFound("Image introuvable");
  }
  const bytes = new Uint8Array(Buffer.from(m.data, "base64"));
  return new Response(bytes, {
    headers: {
      "Content-Type": m.mime,
      "Content-Length": String(bytes.byteLength),
      "Cache-Control": proof ? "private, no-store" : "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
});
