import Header from "@/components/landing/Header";
import Hero from "@/components/landing/Hero";
import StatsStrip from "@/components/landing/StatsStrip";
import HowItWorks from "@/components/landing/HowItWorks";
import Audiences from "@/components/landing/Audiences";
import Platforms from "@/components/landing/Platforms";
import Pricing from "@/components/landing/Pricing";
import Testimonials from "@/components/landing/Testimonials";
import Faq from "@/components/landing/Faq";
import FinalCta from "@/components/landing/FinalCta";
import Footer from "@/components/landing/Footer";
import LangSwitch from "@/components/landing/LangSwitch";
import { notFound } from "next/navigation";
import { LANDING, LANG_META, isLang } from "@/data/landing";

export default async function Home({ params }: { params: Promise<{ lang: string }> }) {
  const { lang: raw } = await params;
  if (!isLang(raw)) notFound();
  const lang = raw;
  const t = LANDING[lang];
  return (
    <>
      {/* Lien d'évitement : premier élément focalisable. -translate-y-24 (et non -20) : l'ombre ne dépasse plus en haut de page. */}
      <a
        href="#contenu"
        className="fixed start-4 top-3 z-[60] -translate-y-24 rounded-control bg-surface-raised px-4 py-2 text-sm font-medium text-fg shadow-popover transition-transform focus:translate-y-0"
      >
        {t.skip}
      </a>
      {/* Le sélecteur de langue est rendu ici (composant serveur) et passé au Header (client) : les textes des trois
          langues (data/landing.ts) restent hors du JavaScript envoyé au navigateur. */}
      <Header
        home={LANG_META[lang].home}
        nav={t.nav}
        theme={t.theme}
        logo={t.logo}
        langSwitch={<LangSwitch lang={lang} label={t.nav.lang} />}
        langSwitchMobile={<LangSwitch lang={lang} label={t.nav.lang} full className="w-full" />}
      />
      <main id="contenu" className="scroll-mt-20">
        <Hero lang={lang} t={t} />
        <StatsStrip t={t} />
        <HowItWorks t={t} />
        <Audiences t={t} />
        <Platforms t={t} />
        <Pricing t={t} />
        <Testimonials t={t} />
        <Faq t={t} />
        <FinalCta t={t} />
      </main>
      <Footer lang={lang} t={t} />
    </>
  );
}
