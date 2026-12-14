import Link from "next/link";
import { BRAND_NAME } from "../../lib/brand";
import ThemeSync from "./ThemeSync";

// Écran d'erreur du site public (404 et 500) : une page sans la langue de l'adresse (Next.js ne passe pas les paramètres
// aux pages d'erreur), donc le message est donné en français, en anglais et en arabe. Les liens ramènent à l'accueil et
// à l'espace. Utilisé par app/[lang]/not-found.tsx, app/[lang]/error.tsx et app/global-error.tsx.
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
const BTN = `inline-flex h-12 items-center justify-center gap-2 whitespace-nowrap rounded-control px-5 text-[15px] font-medium transition-colors duration-150 ${FOCUS}`;
const PRIMARY = "bg-brand text-on-accent shadow-control hover:bg-brand-hover active:bg-brand-active";
const SECONDARY = "border border-line-strong bg-surface text-fg shadow-control hover:border-line-control hover:bg-subtle";

export type ErrorTexts = { code: string; lines: { lang: "fr" | "en" | "ar"; title: string; text: string }[] };

export const NOT_FOUND: ErrorTexts = {
  code: "404",
  lines: [
    { lang: "fr", title: "Page introuvable", text: "Cette adresse ne mène à aucune page. Elle a peut-être changé." },
    { lang: "en", title: "Page not found", text: "This address doesn't lead to any page. It may have changed." },
    { lang: "ar", title: "الصفحة غير موجودة", text: "هذا العنوان لا يؤدي إلى أي صفحة. ربما تغيّر." },
  ],
};

export const SERVER_ERROR: ErrorTexts = {
  code: "500",
  lines: [
    { lang: "fr", title: "Une erreur est survenue", text: "La page n'a pas pu s'afficher. Réessayez dans un instant." },
    { lang: "en", title: "Something went wrong", text: "The page couldn't be displayed. Please try again in a moment." },
    { lang: "ar", title: "حدث خطأ", text: "تعذّر عرض الصفحة. حاول مرة أخرى بعد لحظة." },
  ],
};

export default function ErrorScreen({ texts, retry }: { texts: ErrorTexts; retry?: () => void }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-canvas px-4 py-16">
      <ThemeSync />
      <div className="w-full max-w-xl rounded-panel border border-line bg-surface p-8 text-center shadow-card sm:p-10">
        <Link href="/" className={`inline-flex items-center gap-2.5 rounded-control ${FOCUS}`}>
          <span className="grid size-9 place-items-center rounded-tile bg-brand text-on-accent" aria-hidden="true">
            <svg viewBox="0 0 24 24" className="size-[18px] translate-x-px" fill="currentColor">
              <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" />
            </svg>
          </span>
          <span dir="ltr" className="inline-block -skew-x-6 font-display text-[1.375rem] font-extrabold leading-none tracking-[-0.03em] text-fg">
            {BRAND_NAME}
          </span>
        </Link>
        <p className="mt-8 font-display text-[4rem] font-extrabold leading-none tracking-[-0.04em] text-brand-fg">{texts.code}</p>
        <div className="mt-6 grid gap-5">
          {texts.lines.map((l, i) => (
            <div key={l.lang} lang={l.lang} dir={l.lang === "ar" ? "rtl" : "ltr"}>
              {i === 0 ? <h1 className="text-title-sm text-fg">{l.title}</h1> : <p className="text-heading text-fg">{l.title}</p>}
              <p className="mt-1 text-sm text-fg-muted">{l.text}</p>
            </div>
          ))}
        </div>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:justify-center">
          {retry && (
            <button type="button" onClick={retry} className={`${BTN} ${PRIMARY}`}>
              Réessayer · Try again · أعد المحاولة
            </button>
          )}
          <Link href="/" className={`${BTN} ${retry ? SECONDARY : PRIMARY}`}>
            Accueil · Home · الرئيسية
          </Link>
          <a href="/espace#/connexion" className={`${BTN} ${SECONDARY}`}>
            Espace · App
          </a>
        </div>
      </div>
    </main>
  );
}
