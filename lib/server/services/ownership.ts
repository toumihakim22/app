// Contrôle de propriété de la vidéo d'un clip, à son envoi (submitClip, services/clips.ts) : l'API officielle de la
// plateforme dit qui a publié la vidéo et quand (fetchVideoInfo, lib/server/platforms.ts) ; la décision est une règle pure
// (ownershipDecision, lib/server/rules.ts). Une API qui ne répond pas, n'est pas configurée ou n'est pas autorisée pour ce
// contrôle ne vaut jamais une réussite : la vidéo passe en vérification manuelle par l'équipe, qui la confirme avant de
// valider le clip (validateClip) ; d'ici là, rien n'est payé.
import { and, eq, isNull } from "drizzle-orm";
import { getDb, schema } from "../db";
import { captureError } from "../monitoring";
import { fetchAccountId, fetchVideoInfo, PlatformError, PlatformNotConfigured } from "../platforms";
import { ownershipDecision, ownershipPayable, payableOwnerships, type OwnershipCheck, type VideoFacts } from "../rules";
import { simulationAllowed } from "../simulation";

const S = schema.socialAccounts;

/** Compte social vérifié du clipper sur la plateforme du clip. */
export type VerifiedAccount = { id: string; platform: string; handle: string; externalId: string | null };

/** La propriété de la vidéo permet-elle de payer le clip, et de le valider sans confirmation de l'équipe ? */
export const isOwnershipPayable = (ownership: string) => ownershipPayable(ownership, simulationAllowed());
/** Propriétés payables (requêtes SQL : vues supplémentaires, classement). */
export const payableOwnershipValues = () => payableOwnerships(simulationAllowed());

/**
 * Identifiant stable de la chaîne YouTube ou de la page Facebook du compte : enregistré à sa vérification ; pour un compte
 * vérifié avant (migration 0013), lu une fois par l'API puis enregistré.
 */
async function externalIdOf(a: VerifiedAccount) {
  if (a.externalId || (a.platform !== "YouTube" && a.platform !== "Facebook")) return a.externalId;
  const id = await fetchAccountId(a.platform, a.handle);
  if (id) {
    const db = await getDb();
    await db.update(S).set({ externalId: id }).where(and(eq(S.id, a.id), eq(S.handle, a.handle), eq(S.status, "verified"), isNull(S.externalId)));
  }
  return id;
}

/**
 * Propriété de la vidéo `url`, publiée par le compte vérifié `account` après la mise en ligne de la campagne (`startedAt`) :
 * refus (message pour le clipper), ou propriété à enregistrer avec sa note. Une panne de l'API (réseau, délai, quota,
 * clés refusées) est notée dans les journaux du serveur et donne une vérification manuelle.
 */
export async function checkOwnership(account: VerifiedAccount, url: string, startedAt: Date): Promise<OwnershipCheck> {
  let facts: VideoFacts;
  try {
    facts = await fetchVideoInfo(account.platform, url, { handle: account.handle, externalId: await externalIdOf(account) });
  } catch (err) {
    if (!(err instanceof PlatformError)) throw err;
    // Clés absentes hors développement : déjà signalé une fois dans les journaux par platforms.ts. Une panne est suivie
    // (lib/server/monitoring.ts : journaux, vue d'ensemble de l'espace Admin, alerte).
    if (!(err instanceof PlatformNotConfigured)) await captureError(`propriété de la vidéo (${account.platform})`, err);
    facts = { status: err instanceof PlatformNotConfigured ? "unconfigured" : "failed" };
  }
  return ownershipDecision(account.platform, account.handle, facts, startedAt.getTime());
}
