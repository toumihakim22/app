import type { LandingText } from "@/data/landing";
import SectionTitle from "./SectionTitle";

// Plateformes (#plateformes) : comment les vues de chaque plateforme sont relevées, sans rien enjoliver.
// « Relevé automatique » (API officielle) en vert, « Relevé par l'équipe » (à la main) en neutre.
export default function Platforms({ t }: { t: LandingText }) {
  const { platforms } = t;
  return (
    <section id="plateformes" className="scroll-mt-20 bg-canvas py-20 lg:py-28">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionTitle eyebrow={platforms.eyebrow} title={platforms.title} text={platforms.text} />
        <ul className="mt-12 grid gap-4 sm:grid-cols-2 lg:mt-14 lg:grid-cols-4">
          {platforms.items.map((p) => (
            <li key={p.name} className="flex flex-col rounded-card border border-line bg-surface p-6 shadow-card">
              <p dir="ltr" className="text-heading text-fg [unicode-bidi:plaintext]">
                {p.name}
              </p>
              <span
                className={`mt-3 inline-flex h-6 w-fit items-center gap-1.5 rounded-badge border px-2 text-xs font-medium ${
                  p.auto ? "border-success-border bg-success-bg text-success-fg" : "border-idle-border bg-idle-bg text-idle-fg"
                }`}
              >
                <span className={`size-1.5 rounded-full ${p.auto ? "bg-success-solid" : "bg-idle-solid"}`} aria-hidden="true" />
                {p.auto ? platforms.autoLabel : platforms.manualLabel}
              </span>
              <p className="mt-4 text-[15px] leading-7 text-fg-muted">{p.text}</p>
            </li>
          ))}
        </ul>
        <p className="mx-auto mt-8 max-w-3xl text-center text-small text-fg-subtle">{platforms.note}</p>
      </div>
    </section>
  );
}
