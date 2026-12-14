"use client";

import { useEffect } from "react";
import ErrorScreen, { SERVER_ERROR } from "@/components/errors/ErrorScreen";

// Erreur pendant l'affichage d'une page du site public (500) : message sans détail technique, bouton « Réessayer ».
// Le détail reste dans la console du navigateur et dans les journaux du serveur.
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return <ErrorScreen texts={SERVER_ERROR} retry={reset} />;
}
