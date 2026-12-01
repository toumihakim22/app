import { LANG_META, type Lang, type LandingText } from "@/data/landing";
import Logo from "./Logo";
import LangSwitch from "./LangSwitch";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

// Pied de page (§7.11). Les liens absolus restent /espace#/… : la version hors ligne les convertit en ancres.
// Textes légaux courts (t.footer.legal), ciblés par les liens « Légal » et par la case des conditions de l'inscription
// (/#conditions, /en#conditions, /ar#conditions : mêmes ancres dans les trois langues).
export default function Footer({ lang, t }: { lang: Lang; t: LandingText }) {
  const { footer } = t;
  return (
    <footer className="border-t border-line bg-surface">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-2 gap-10 py-14 md:grid-cols-[1.5fr_repeat(3,1fr)]">
          <div className="col-span-2 md:col-span-1">
            <Logo href={LANG_META[lang].home} label={t.logo} />
            <p className="mt-4 max-w-xs text-small text-fg-muted">{footer.tagline}</p>
          </div>
          {footer.cols.map((c) => (
            <nav key={c.title} aria-label={c.title}>
              <p className="text-small font-semibold text-fg">{c.title}</p>
              <ul className="mt-3 grid gap-1 md:mt-4 md:gap-3">
                {c.links.map((l) => (
                  <li key={l.label}>
                    <a href={l.href} className={`inline-flex min-h-10 items-center rounded-sm text-small md:min-h-0 text-fg-muted transition-colors duration-150 hover:text-fg ${FOCUS}`}>
                      {l.label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="grid gap-6 border-t border-line py-10 md:grid-cols-3 md:gap-10">
          {footer.legal.map((l) => (
            <section key={l.id} id={l.id} aria-labelledby={`${l.id}-titre`} className="scroll-mt-20">
              <h2 id={`${l.id}-titre`} className="font-sans text-small font-semibold text-fg">
                {l.title}
              </h2>
              <p className="mt-2 text-xs leading-5 text-fg-muted">{l.text}</p>
            </section>
          ))}
        </div>
        <div className="flex flex-col gap-3 border-t border-line py-6 text-xs text-fg-subtle sm:flex-row sm:items-center sm:justify-between">
          <p>{footer.copyright}</p>
          <LangSwitch lang={lang} label={t.nav.lang} className="self-start sm:self-auto" />
        </div>
      </div>
    </footer>
  );
}
