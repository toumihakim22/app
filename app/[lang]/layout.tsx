import type { Metadata } from "next";
import "../globals.css";
import { themeInitScript } from "../theme-init";
import { langMemoryScript } from "../lang-memory";
import { LANDING, LANG_META, LANGS, isLang, type Lang } from "@/data/landing";

// Accueil public en trois langues, généré au build : / (français, réécrit vers /fr par next.config.ts), /en et /ar.
// Toute autre adresse répond 404 avec la page app/[lang]/not-found.tsx : un seul segment inconnu passe par la page
// (notFound() dans page.tsx), plusieurs segments par app/[lang]/[...rest]/page.tsx. dynamicParams reste vrai pour que
// ces adresses passent par cette mise en page (avec false, Next.js montrerait sa page 404 anglaise par défaut).
export const dynamicParams = true;
export const generateStaticParams = () => LANGS.map((lang) => ({ lang }));

type Props = { params: Promise<{ lang: string }> };
const langOf = async (params: Props["params"]): Promise<Lang> => {
  const { lang } = await params;
  return isLang(lang) ? lang : "fr";
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const lang = await langOf(params);
  const { meta } = LANDING[lang];
  return {
    // APP_URL (adresse publique du site, lib/server/config.ts) : adresses absolues des versions de la page.
    ...(process.env.APP_URL ? { metadataBase: new URL(process.env.APP_URL) } : {}),
    title: meta.title,
    description: meta.description,
    icons: { icon: "/favicon.svg", apple: "/brand/apple-touch-icon.png" },
    manifest: "/manifest.webmanifest",
    alternates: {
      canonical: LANG_META[lang].home,
      languages: { ...Object.fromEntries(LANGS.map((l) => [l, LANG_META[l].home])), "x-default": "/" },
    },
  };
}

export default async function RootLayout({ children, params }: { children: React.ReactNode } & Props) {
  const lang = await langOf(params);
  return (
    <html lang={lang} dir={LANG_META[lang].dir} suppressHydrationWarning>
      <head>
        <meta name="theme-color" content="#f5f0eb" />
        <meta name="color-scheme" content="light dark" />
        {/* Polices latines du texte et des titres (app/theme.css) : demandées dès l'en-tête, avant la feuille de style. */}
        <link rel="preload" href="/fonts/geist-latin-wght-normal.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/plus-jakarta-sans-latin-wght-normal.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        <script dangerouslySetInnerHTML={{ __html: langMemoryScript(lang) }} />
      </head>
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
