import type { LandingText } from "@/data/landing";
import SectionTitle from "./SectionTitle";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
const BTN = `inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap font-medium transition-colors duration-150 ease-standard ${FOCUS}`;
const LG = "h-12 rounded-control px-5 text-[15px] [&_svg]:size-5";
const PRIMARY = "bg-brand text-on-accent shadow-control hover:bg-brand-hover active:bg-brand-active";
const SECONDARY = "border border-line-strong bg-surface text-fg shadow-control hover:border-line-control hover:bg-subtle";

// Tarifs (#tarifs) : les offres existantes seulement (data/landing.ts PRICING = DEFAULT_SETTINGS, vérifié par les tests).
// Créateurs (inscription) puis annonceurs (compte agence).
export default function Pricing({ t }: { t: LandingText }) {
  const { pricing } = t;
  const actions = [
    { href: "/espace#/inscription", label: t.hero.clipper, cls: PRIMARY },
    { href: "/espace#/inscription-agence", label: t.hero.brand, cls: SECONDARY },
  ];
  return (
    <section id="tarifs" className="scroll-mt-20 bg-surface py-20 lg:py-28">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionTitle eyebrow={pricing.eyebrow} title={pricing.title} text={pricing.text} />
        <div className="mx-auto mt-12 grid max-w-4xl gap-4 lg:mt-14 lg:grid-cols-2">
          {pricing.plans.map((plan, i) => (
            <div key={plan.title} className="flex flex-col rounded-card border border-line bg-surface p-8 shadow-card sm:p-10">
              <h3 className="text-heading text-fg">{plan.title}</h3>
              <p className="mt-4 flex flex-wrap items-baseline gap-x-2">
                <span className="whitespace-nowrap font-display text-[2.5rem] font-extrabold leading-none tracking-[-0.03em] text-fg">{plan.price}</span>
                <span className="text-sm text-fg-muted">{plan.priceNote}</span>
              </p>
              <ul className="mt-7 grid gap-3.5 border-t border-line pt-7">
                {plan.items.map((item) => (
                  <li key={item} className="flex gap-3 text-[15px] leading-6 text-fg">
                    <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-brand-soft text-brand-fg" aria-hidden="true">
                      <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M5 12l5 5L20 7" />
                      </svg>
                    </span>
                    {item}
                  </li>
                ))}
              </ul>
              {actions[i] && (
                <div className="mt-auto pt-9">
                  <a href={actions[i].href} className={`${BTN} ${LG} ${actions[i].cls} w-full`}>
                    {actions[i].label}
                  </a>
                </div>
              )}
            </div>
          ))}
        </div>
        <p className="mt-8 text-center text-small text-fg-subtle">{pricing.asOf}</p>
      </div>
    </section>
  );
}
