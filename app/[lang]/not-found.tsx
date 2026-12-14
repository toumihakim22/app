import type { Metadata } from "next";
import ErrorScreen, { NOT_FOUND } from "@/components/errors/ErrorScreen";

// Page 404 du site public (adresse inconnue sous /, /en ou /ar). Le statut HTTP 404 est posé par Next.js.
// Next.js ajoute déjà « noindex » aux réponses 404.
export const metadata: Metadata = { title: "404" };

export default function NotFound() {
  return <ErrorScreen texts={NOT_FOUND} />;
}
