import { notFound } from "next/navigation";

// Adresse à plusieurs segments (/en/inconnue, /a/b) : page 404 du site (app/[lang]/not-found.tsx).
export default function Rest() {
  notFound();
}
