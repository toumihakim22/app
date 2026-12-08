// Suppression d'un compte (mission globale, phase 3 F), règles pures partagées par le serveur (services/deletion.ts) et
// ses tests. Le titulaire demande la suppression (POST /api/me/deletion) ; l'équipe supprime le compte quand plus rien
// n'est dû ni en cours (deletionBlockers). Supprimer, c'est anonymiser : une suppression complète effacerait aussi les
// opérations, les factures et les reçus (cascade sur users), que la comptabilité doit garder. Les données personnelles
// du compte sont donc effacées ou remplacées, et la connexion devient impossible ; ses opérations restent, rattachées à
// un compte nommé « Compte supprimé ».

/** Nom d'un compte supprimé, à la place du sien (traduit à l'affichage). */
export const DELETED_ACCOUNT_NAME = "Compte supprimé";

/**
 * Adresse d'un compte supprimé, unique (users_email_idx) et impossible à joindre : le domaine de premier niveau
 * « .invalid » est réservé à cet usage (RFC 2606). Personne ne peut s'y connecter ni recevoir de code.
 */
export const deletedEmail = (id: string) => `${id.toLowerCase()}@supprime.invalid`;

/**
 * Ce qui empêche encore la suppression d'un compte. Clipper : solde retirable (solde), gains en rétention jusqu'à une date
 * (retention), retrait en cours de traitement (retrait), clips en attente de validation (clips), recours en attente
 * (recours), clips validés qui peuvent encore rapporter jusqu'à une date (gains : fenêtre de gains, campagne en cours).
 * Agence : crédit restant (credit, rendu par l'équipe puis retiré par une correction du registre), recharge annoncée en
 * attente (recharge), campagnes pas encore terminées (campagnes). Montants en DA, dates ISO.
 */
export type DeletionBlocker =
  | { code: "solde"; amount: number }
  | { code: "retention"; amount: number; until: string }
  | { code: "retrait"; amount: number }
  | { code: "clips"; count: number }
  | { code: "recours"; count: number }
  | { code: "gains"; count: number; until: string }
  | { code: "credit"; amount: number }
  | { code: "recharge"; amount: number }
  | { code: "campagnes"; count: number };

export const DELETION_ALREADY_REQUESTED = "La suppression de votre compte est déjà demandée";
export const DELETION_NOT_REQUESTED = "Aucune demande de suppression en cours";
export const DELETION_PASSWORD_WRONG = "Mot de passe incorrect";
export const DELETION_CONFIRM_REQUIRED = "Confirmez la demande de suppression";
export const DELETION_BLOCKED = "Ce compte ne peut pas encore être supprimé : de l'argent lui est dû ou des opérations sont en cours.";
export const DELETION_ADMIN = "Un compte de l'équipe ne peut pas être supprimé";
export const DELETION_DONE = "Ce compte a déjà été supprimé";
export const DELETED_ACCOUNT_LOCKED = "Ce compte a été supprimé : il ne peut plus être réactivé";

/** Motif exigé de l'équipe pour supprimer un compte dont le titulaire n'a rien demandé dans l'app (demande par email…). */
export const deletionReasonRequiredText = (min: number) => `Indiquez le motif de la suppression (${min} caractères minimum) : le titulaire ne l'a pas demandée dans l'application`;

/** Journal d'activité de l'équipe. */
export const deletionRequestedText = (name: string) => `${name} a demandé la suppression de son compte.`;
export const deletionCancelledText = (name: string) => `${name} a annulé sa demande de suppression.`;
export const accountDeletedText = (role: string, adminName: string) => `Un compte ${role === "agence" ? "agence" : "clipper"} a été supprimé par ${adminName}.`;
/** Notifications : au titulaire (demande enregistrée), à l'équipe (demande à traiter). */
export const DELETION_REQUESTED_NOTICE = "Votre demande de suppression est enregistrée. L'équipe supprimera votre compte quand plus rien ne vous sera dû. Vous pouvez l'annuler dans Paramètres.";
export const deletionRequestNotice = (name: string) => `${name} demande la suppression de son compte.`;

/**
 * Retrait de clôture : une fois la suppression de son compte demandée, un clipper peut retirer tout son solde retirable
 * même s'il est sous le retrait minimum (sinon ce solde resterait bloqué et le compte ne pourrait jamais être supprimé).
 * C'est la dernière étape : seulement quand plus rien d'autre n'est en cours (deletionBlockers ne cite plus que le
 * solde : ni gains en rétention, ni clips qui peuvent encore rapporter, ni clips, contestations ou retrait en attente).
 * Il rend la demande définitive : le titulaire ne peut plus l'annuler ni soumettre de clips, sauf si l'équipe le refuse.
 * Sans cela, demander la suppression, retirer sous le minimum puis annuler contournerait le retrait minimum.
 * Son libellé le signale à l'équipe ; il ne donne pas de prime de parrainage (referralDecision, « closing »).
 */
export const CLOSING_PREFIX = "Retrait de clôture";
export const closingWithdrawalLabel = (method: string, instant: boolean) => `${CLOSING_PREFIX}${instant ? " instantané" : ""} vers ${method}`;
export const isClosingWithdrawal = (label: string) => label.startsWith(CLOSING_PREFIX);
export const closingWithdrawalText = (available: string) => `Sous le retrait minimum, retirez tout votre solde disponible (${available}) avant la suppression de votre compte`;
export const CLOSING_LAST_STEP = "Sous le retrait minimum, votre solde se retire en entier une fois tout le reste terminé (gains en rétention, clips et contestations en cours)";
export const DELETION_FINAL = "Votre retrait de clôture est demandé : la suppression de votre compte ne peut plus être annulée";
export const DELETION_NO_NEW_CLIPS = "Votre retrait de clôture est demandé : votre compte va être supprimé et n'accepte plus de nouveaux clips";

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Remplace le nom d'un compte supprimé dans un texte libre (journal d'activité, notifications des autres comptes) : le
 * nom entier seulement, pas à l'intérieur d'un autre mot (« Ali » ne touche pas « Alice »), en tenant compte des lettres
 * accentuées et arabes. Un nom vide ne remplace rien.
 */
export function replaceName(text: string, name: string, by = DELETED_ACCOUNT_NAME) {
  const n = name.trim();
  if (!n) return text;
  return text.replace(new RegExp(`(?<![\\p{L}\\p{N}\\p{M}])${escapeRegExp(n)}(?![\\p{L}\\p{N}\\p{M}])`, "gu"), by);
}
