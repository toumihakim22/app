import type { ReactNode } from "react";
import type { LandingText } from "@/data/landing";

// Chaînes équivalentes à btn() de web/src/ui.js (§7).
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
const BTN = `inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap font-medium transition-colors duration-150 ease-standard ${FOCUS}`;
const LG = "h-12 rounded-control px-5 text-[15px] [&_svg]:size-5";
const PRIMARY = "bg-brand text-on-accent shadow-control hover:bg-brand-hover active:bg-brand-active";
const ON_COLOR = "bg-on-brand text-brand-700 shadow-control hover:bg-brand-50";
// Sur le panneau noir de la marque, l'anneau orange foncé se verrait mal : anneau blanc (on-brand).
const BTN_ON_COLOR = "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap font-medium transition-colors duration-150 ease-standard focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-brand";

// Icônes au trait (mêmes tracés que icons de web/src/ui.js), trait 1,75.
function Icon({ className, children }: { className: string; children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

function Bullets({ items, bullet, text }: { items: string[]; bullet: string; text: string }) {
  return (
    <ul className="mt-7 grid gap-3.5">
      {items.map((item) => (
        <li key={item} className={`flex gap-3 text-[15px] leading-6 text-pretty ${text}`}>
          <span className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full ${bullet}`} aria-hidden="true">
            <Icon className="size-3.5">
              <path d="M5 12l5 5L20 7" />
            </Icon>
          </span>
          {item}
        </li>
      ))}
    </ul>
  );
}

// En-tête de section aligné en début de ligne (créateurs, annonceurs) : surtitre, h2, chapô.
function SideTitle({ eyebrow, title, text, tone }: { eyebrow: string; title: string; text: string; tone: "page" | "panel" }) {
  const panel = tone === "panel";
  return (
    <div>
      <p className={`text-small font-semibold uppercase tracking-[0.08em] ${panel ? "text-brand-400" : "text-brand-fg"}`}>{eyebrow}</p>
      <h2 className={`mt-3 text-h2 [word-spacing:0.05em] lg:text-h1 ${panel ? "text-on-brand" : "text-fg"}`}>{title}</h2>
      <p className={`mt-4 max-w-xl text-lg leading-8 ${panel ? "text-on-brand/80" : "text-fg-muted"}`}>{text}</p>
    </div>
  );
}

// Créateurs (#createurs) puis annonceurs (#annonceurs) : deux sections, chacune avec son bouton d'inscription.
export default function Audiences({ t }: { t: LandingText }) {
  const { creators, advertisers } = t;
  return (
    <>
      <section id="createurs" className="scroll-mt-20 bg-canvas py-20 lg:py-28">
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-2 lg:gap-16 lg:px-8">
          <div>
            <SideTitle eyebrow={creators.eyebrow} title={creators.title} text={creators.text} tone="page" />
            <div className="mt-8">
              <a href="/espace#/inscription" className={`${BTN} ${LG} ${PRIMARY} w-full sm:w-auto`}>
                {t.hero.clipper}
              </a>
            </div>
          </div>
          <div className="rounded-card border border-line bg-surface p-8 shadow-card sm:p-10">
            <span className="grid size-11 place-items-center rounded-tile bg-brand-soft text-brand-fg">
              <Icon className="size-[22px]">
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" />
              </Icon>
            </span>
            <Bullets items={creators.items} bullet="bg-brand-soft text-brand-fg" text="text-fg" />
          </div>
        </div>
      </section>

      <section id="annonceurs" className="scroll-mt-20 bg-surface py-20 lg:py-28">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          {/* Grande surface brand-panel (noir LOOP en clair, gris relevé en sombre), bouton blanc fixe. */}
          <div className="grid items-center gap-10 rounded-panel bg-brand-panel p-8 shadow-card sm:p-12 lg:grid-cols-2 lg:gap-16">
            <div>
              <SideTitle eyebrow={advertisers.eyebrow} title={advertisers.title} text={advertisers.text} tone="panel" />
              <div className="mt-8">
                <a href="/espace#/inscription-agence" className={`${BTN_ON_COLOR} ${LG} ${ON_COLOR} w-full sm:w-auto`}>
                  {t.hero.brand}
                </a>
              </div>
            </div>
            <div className="rounded-card border border-on-brand/10 bg-on-brand/5 p-8 sm:p-10">
              <span className="grid size-11 place-items-center rounded-tile bg-brand text-on-accent">
                <Icon className="size-[22px]">
                  <path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M3 21h18M8 7h4M8 11h4M8 15h4" />
                </Icon>
              </span>
              <Bullets items={advertisers.items} bullet="bg-brand text-on-accent" text="text-on-brand/90" />
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
