"use client";

import "./globals.css";
import ErrorScreen, { SERVER_ERROR } from "@/components/errors/ErrorScreen";

// Erreur dans la mise en page elle-même (app/[lang]/layout.tsx) : Next.js remplace alors tout le document, d'où <html>.
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="fr">
      <body className="font-sans antialiased">
        <ErrorScreen texts={SERVER_ERROR} retry={reset} />
      </body>
    </html>
  );
}
