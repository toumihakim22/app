import { and, eq, sql } from "drizzle-orm";
import { currentUser } from "@/lib/server/auth";
import { teamCan } from "@/lib/server/team";
import { getDb, schema } from "@/lib/server/db";
import { notFound, route } from "@/lib/server/http";

// Image envoyée par un utilisateur. Photo de profil, couverture, photo de campagne : publiques comme les pages qui les
// affichent ; une image n'est jamais modifiée (une nouvelle image a une nouvelle adresse) : elle peut rester en cache
// indéfiniment. Images privées, jamais gardées en cache, réservées au clipper qui les a envoyées et à l'équipe
// (lib/server/team.ts) : preuve d'un recours (capture d'écran d'un clip refusé ; domaines Modération des clips ou
// Utilisateurs) et justificatif d'une réponse à une demande d'informations sur son profil (domaine Utilisateurs). Pour
// tout autre visiteur, elles n'existent pas (404, comme une adresse inconnue).
export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, { params }) => {
  const { id } = await params;
  if (!/^[a-z0-9]{16}$/.test(id)) throw notFound("Image introuvable");
  const db = await getDb();
  const [m] = await db.select({ ownerId: schema.media.ownerId, mime: schema.media.mime, data: schema.media.data }).from(schema.media).where(eq(schema.media.id, id));
  if (!m) throw notFound("Image introuvable");
  const url = `/api/media/${id}`;
  const [proof] = await db.select({ id: schema.appeals.id }).from(schema.appeals).where(eq(schema.appeals.proof, url)).limit(1);
  // Justificatif : rangé au nom du clipper qui l'a envoyé (index de clipper_reviews sur user_id).
  const [justification] = proof || !m.ownerId ? [] : await db.select({ id: schema.clipperReviews.id }).from(schema.clipperReviews)
    .where(and(eq(schema.clipperReviews.userId, m.ownerId), sql`${schema.clipperReviews.files} @> array[${url}]::text[]`)).limit(1);
  const restricted = proof || justification;
  if (restricted) {
    const user = await currentUser();
    const team = user?.role === "admin" && (proof ? teamCan(user.teamRights, "clips", "comptes") : teamCan(user.teamRights, "comptes"));
    if (!user || (!team && user.id !== m.ownerId)) throw notFound("Image introuvable");
  }
  const bytes = new Uint8Array(Buffer.from(m.data, "base64"));
  return new Response(bytes, {
    headers: {
      "Content-Type": m.mime,
      "Content-Length": String(bytes.byteLength),
      "Cache-Control": restricted ? "private, no-store" : "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
});
