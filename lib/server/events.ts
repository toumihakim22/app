import { eq } from "drizzle-orm";
import type { Db } from "./db";
import { schema } from "./db";
import type { AuditAction, AuditTarget } from "./db/schema";
import { newId } from "./ids";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0] | Db;

/** `link` : la route de l'app vers l'élément concerné (voir lib/server/links.ts). */
export async function notify(db: Tx, userId: string | null | undefined, icon: string, text: string, link?: string) {
  if (!userId) return;
  await db.insert(schema.notifications).values({ id: newId(), userId, icon, text, link: link ?? null });
}

export async function notifyRole(db: Tx, role: "clipper" | "agence" | "admin", icon: string, text: string, link?: string) {
  const ids = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.role, role));
  if (ids.length) await db.insert(schema.notifications).values(ids.map(({ id }) => ({ id: newId(), userId: id, icon, text, link: link ?? null })));
}

export async function logActivity(db: Tx, icon: string, text: string) {
  await db.insert(schema.activity).values({ id: newId(), icon, text });
}

/**
 * Inscrit une opération sensible au journal d'audit (lib/server/audit.ts), dans la transaction de l'appelant. actor : son
 * auteur (null : une personne qui a accès au serveur, par un script) ; target : l'élément visé ; reason : le motif
 * (espaces retirés, null si vide) ; details : les valeurs utiles (montants en DA, avant et après…), sans donnée secrète.
 */
export async function audit(db: Tx, actor: { id: string } | null, action: AuditAction, target: { type: AuditTarget; id: string }, { reason, details }: { reason?: string | null; details?: Record<string, unknown> } = {}) {
  await db.insert(schema.auditLog).values({
    id: newId(), actorId: actor?.id ?? null, action, targetType: target.type, targetId: target.id,
    reason: reason?.trim() || null, details: details && Object.keys(details).length ? details : null,
  });
}

export type { Tx };
