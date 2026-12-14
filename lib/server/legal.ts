// Consentement aux textes du site (mission globale, phase 3 F) : chaque clipper et chaque agence accepte les conditions
// d'utilisation et la politique de confidentialité, et atteste avoir au moins l'âge minimum (réglage minAge du site).
// Chaque acceptation est gardée (table consents) avec la version des textes, l'âge attesté, sa date, la façon dont elle a
// été donnée et la langue de l'interface (lib/server/services/consent.ts). Les comptes de l'équipe n'en ont pas besoin.
// Module sans accès à la base : partagé avec la validation des requêtes et la version autonome.
import type { ConsentMethod } from "./db/schema";

export type { ConsentMethod };

/**
 * Version des textes en vigueur (pages « Conditions d'utilisation » et « Politique de confidentialité » du site).
 * À changer le jour où ces textes changent (après validation par un juriste) : chaque clipper et chaque agence les
 * accepte alors de nouveau à sa visite suivante, et rien d'autre ne lui est permis avant (requireUser, lib/server/auth.ts).
 */
export const CONSENT_VERSION = "2026-12-08";

/** Âge minimum pour s'inscrire (réglage minAge) : valeur par défaut et bornes acceptées. */
export const MIN_AGE_DEFAULT = 18;
export const MIN_AGE_MIN = 16;
export const MIN_AGE_MAX = 21;

/**
 * Refus d'une action tant que la dernière acceptation n'est plus valable (réponse 403). L'en-tête CONSENT_HEADER
 * l'accompagne, avec la version en vigueur : l'application recharge alors son état et affiche l'écran des conditions.
 */
export const CONSENT_REQUIRED = "Acceptez les conditions d'utilisation pour continuer";
export const CONSENT_HEADER = "X-Consent-Required";

/**
 * Dernière acceptation d'un compte encore valable : textes de la version en vigueur, et âge attesté au moins égal à l'âge
 * minimum actuel (relever le réglage redemande l'attestation à chacun).
 */
export const consentValid = (last: { version: string; minAge: number } | null | undefined, minAge: number): boolean =>
  !!last && last.version === CONSENT_VERSION && last.minAge >= minAge;
