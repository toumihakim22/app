import { LANG_META, LANGS, type Lang } from "@/data/landing";

// Sélecteur de langue de l'accueil : liens vers /, /en et /ar, présentés comme langSwitch() de web/src/ui.js
// (FR / EN / ع, ou les noms complets avec `full`). hreflang : app/lang-memory.ts enregistre le choix pour l'application.
// data-lang-set : dans la version autonome, l'application (web/src/i18n.js) change de langue au clic, accueil compris.
const WRAP = "inline-flex max-w-full items-center gap-0.5 rounded-control border border-line bg-subtle p-0.5";
const ITEM =
  "inline-flex h-10 shrink-0 items-center justify-center rounded-lg px-3 text-small font-medium text-fg-muted transition-colors duration-150 hover:text-fg aria-[current=true]:bg-surface-raised aria-[current=true]:text-fg aria-[current=true]:shadow-control focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus lg:h-8";

export default function LangSwitch({ lang, label, full = false, className = "" }: { lang: Lang; label: string; full?: boolean; className?: string }) {
  return (
    <nav aria-label={label} className={`${WRAP} ${className}`}>
      {LANGS.map((l) => {
        const m = LANG_META[l];
        return (
          <a
            key={l}
            href={m.home}
            hrefLang={l}
            lang={l}
            data-lang-set={l}
            aria-current={l === lang ? "true" : undefined}
            title={m.label}
            className={`${ITEM} ${full ? "flex-1" : ""}`}
          >
            {full ? (
              m.label
            ) : (
              <>
                <span aria-hidden="true">{m.short}</span>
                <span className="sr-only">{m.label}</span>
              </>
            )}
          </a>
        );
      })}
    </nav>
  );
}
