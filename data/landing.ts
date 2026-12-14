// Accueil public en trois langues (français à /, anglais à /en, arabe à /ar) : textes et données d'exemple de la
// démonstration. Typographie (§3.3) : espace insécable U+00A0 dans les nombres, les dates et avant « ? », « : » et « % »
// en français. Montants en « DA » dans les trois langues, comme dans l'application. L'accueil reste neutre : aucune
// mention de pays, de ville, de moyen de paiement local ni de drapeau, dans aucune langue.
import { BRAND_NAME } from "../lib/brand";

export const LANGS = ["fr", "en", "ar"] as const;
export type Lang = (typeof LANGS)[number];
export const isLang = (v: unknown): v is Lang => typeof v === "string" && (LANGS as readonly string[]).includes(v);

/** Adresse de l'accueil dans chaque langue (le français reste à la racine), nom de la langue, sens d'écriture. */
export const LANG_META: Record<Lang, { home: string; label: string; short: string; dir: "ltr" | "rtl" }> = {
  fr: { home: "/", label: "Français", short: "FR", dir: "ltr" },
  en: { home: "/en", label: "English", short: "EN", dir: "ltr" },
  ar: { home: "/ar", label: "العربية", short: "ع", dir: "rtl" },
};

const NB = " ", MINUS = "−";

/**
 * Montant en DA (§3.3) : entier, milliers séparés par U+00A0, U+00A0 avant « DA », vrai signe moins (U+2212).
 * `signed` : « + » collé devant un montant positif (historiques, gains générés). Même rendu dans les trois langues.
 */
export function formatDA(value: number, { signed = false }: { signed?: boolean } = {}) {
  // Formatage manuel (même rendu serveur et navigateur) : espace insécable, vrai signe moins.
  const abs = String(Math.round(Math.abs(value))).replace(/\B(?=(\d{3})+(?!\d))/g, NB);
  return `${value < 0 ? MINUS : signed && value > 0 ? "+" : ""}${abs}${NB}DA`;
}

export type TxStatus = "pending" | "done";
export type Transaction = { id: string; time: string; amount: number; status: TxStatus };

// Maquette de l'espace clipper (marquée « Exemple ») : les dates sont dans les textes de chaque langue (txDates).
export const transactions: Transaction[] = [
  { id: "t1", time: "17:01", amount: 2850, status: "pending" },
  { id: "t2", time: "16:33", amount: 8755, status: "done" },
  { id: "t3", time: "13:04", amount: 18755, status: "done" },
];

export const incomeCurve = [8, 9, 12, 18, 24, 27, 27, 26, 29, 33, 35, 33, 27];

type Item = { title: string; text: string };
type Testimonial = { name: string; role: string; quote: string; initials: string };
type Faq = { q: string; a: string };
type LinkItem = { label: string; href: string };

/** Textes de l'accueil dans une langue. `h1` : début, mot en couleur, ponctuation finale. */
export type LandingText = {
  meta: { title: string; description: string };
  skip: string;
  nav: {
    product: string; creators: string; advertisers: string; pricing: string; resources: string;
    main: string; mobile: string; open: string; close: string; login: string; start: string; lang: string;
  };
  theme: { label: string; title: string };
  logo: string;
  hero: {
    h1: [string, string, string];
    /** Sous-titre de l'accroche (« L'économie des créateurs, accessible à tous. »). */
    tagline: string;
    lead: string;
    /** Bouton principal (inscription) et bouton « Voir la démo » (descend à la section Produit, aucune vidéo). */
    start: string;
    demo: string;
    clipper: string;
    brand: string;
    free: string;
    /** {amount} : montant minimum de retrait (formatDA), affiché d'un bloc. */
    withdraw: string;
    mock: string;
    example: string;
    weekViews: string;
    weekValue: string;
  };
  income: { balance: string; trend: string; trendNote: string; chart: string };
  tx: { label: string; status: Record<TxStatus, string>; dates: string[] };
  stats: { aria: string; items: { value: string; label: string }[]; asOf: string };
  how: { eyebrow: string; title: string; text: string; step: string; steps: Item[] };
  creators: { eyebrow: string; title: string; text: string; items: string[] };
  advertisers: { eyebrow: string; title: string; text: string; items: string[] };
  /** Plateformes : `auto` vrai = vues lues par l'API officielle, faux = relevées à la main par l'équipe. */
  platforms: { eyebrow: string; title: string; text: string; autoLabel: string; manualLabel: string; items: { name: string; auto: boolean; text: string }[]; note: string };
  pricing: {
    eyebrow: string;
    title: string;
    text: string;
    plans: { title: string; price: string; priceNote: string; items: string[] }[];
    asOf: string;
  };
  testimonials: { eyebrow: string; title: string; items: Testimonial[]; note: string };
  faq: { eyebrow: string; title: string; items: Faq[] };
  cta: { title: string; text: string };
  footer: {
    tagline: string;
    cols: { title: string; links: LinkItem[] }[];
    legal: { id: string; title: string; text: string }[];
    copyright: string;
  };
};

const B = BRAND_NAME;

/**
 * Tarifs affichés sur l'accueil : mêmes valeurs que DEFAULT_SETTINGS (lib/server/settings.ts), vérifié par
 * tests/landing.test.ts. L'accueil est statique : si l'équipe change un réglage, il faut aussi changer ces valeurs.
 */
export const PRICING = { minWithdraw: 2000, commissionRate: 15, minBudget: 50000, holdDays: 3, instantFeePercent: 2, instantMinFee: 100 };
const P = PRICING;

const fr: LandingText = {
  meta: {
    title: `${B} — Créez. Connectez. Grandissez.`,
    description: `${B} connecte les créateurs de vidéos courtes et les marques. Choisissez une campagne, publiez vos clips et suivez vos gains.`,
  },
  skip: "Aller au contenu",
  nav: {
    product: "Produit", creators: "Créateurs", advertisers: "Annonceurs", pricing: "Tarifs", resources: "Ressources",
    main: "Navigation principale", mobile: "Navigation mobile", open: "Ouvrir le menu", close: "Fermer le menu",
    login: "Se connecter", start: "Commencer", lang: "Langue",
  },
  theme: { label: "Changer de thème (clair ou sombre)", title: "Mode clair / sombre" },
  logo: `${B}, accueil`,
  hero: {
    h1: ["Créez. Connectez. ", "Grandissez", "."],
    tagline: "L'économie des créateurs, accessible à tous.",
    lead: `${B} met en relation les marques et les créateurs de vidéos courtes. Choisissez une campagne, publiez vos clips et suivez vos gains depuis un seul tableau de bord.`,
    start: "Commencer gratuitement",
    demo: "Voir la démo",
    clipper: "Devenir clipper",
    brand: "Lancer une campagne",
    free: "Inscription gratuite",
    withdraw: "retrait dès {amount}",
    mock: "Espace clipper",
    example: "Exemple",
    weekViews: "Vues cette semaine",
    weekValue: `+248${NB}300`,
  },
  income: {
    balance: "Solde disponible",
    trend: `+12,4${NB}%`,
    trendNote: "par rapport au mois dernier",
    chart: "Courbe des gains cumulés, en hausse sur les dernières semaines",
  },
  tx: {
    label: "Gains de campagne",
    status: { pending: "En cours", done: "Validé" },
    dates: [`09${NB}oct.${NB}2026`, `07${NB}oct.${NB}2026`, `05${NB}oct.${NB}2026`],
  },
  stats: {
    aria: `${B} en bref`,
    items: [
      { value: "4", label: "plateformes : TikTok, Instagram, YouTube, Facebook" },
      { value: "3", label: "langues : français, anglais, arabe" },
      { value: formatDA(0), label: "pour s'inscrire comme créateur" },
      { value: `${P.holdDays}${NB}jours`, label: "de contrôle avant qu'un gain soit retirable" },
    ],
    asOf: `Règles de la plateforme au 14${NB}décembre 2026`,
  },
  how: {
    eyebrow: "Produit",
    title: "Une plateforme, trois étapes",
    text: `Pas de négociation, pas d'attente${NB}: les règles de chaque campagne sont visibles dès le départ.`,
    step: "Étape",
    steps: [
      {
        title: "Choisissez une campagne",
        text: `Parcourez les campagnes des marques, comparez la rémunération pour 1${NB}000${NB}vues et sélectionnez celles qui collent à votre style.`,
      },
      {
        title: "Publiez vos clips",
        text: "Découpez, montez et publiez vos clips sur TikTok, Instagram, YouTube Shorts ou Facebook avec votre lien de suivi.",
      },
      {
        title: "Encaissez vos gains",
        text: "Vos vues sont comptabilisées et vos gains s'affichent dans votre portefeuille, campagne par campagne.",
      },
    ],
  },
  creators: {
    eyebrow: "Créateurs",
    title: "Transformez votre contenu en vraies opportunités.",
    text: "Des campagnes de marques prêtes à l'emploi, payées à la vue, avec des règles visibles dès le départ.",
    items: [
      "Inscription gratuite, sans minimum d'abonnés",
      "Campagnes dans le sport, la food, la tech, la mode et la musique",
      "Un clip publié sur plusieurs plateformes, envoyé en une fois",
      "Tableau de bord de vos vues et de vos gains",
      "Académie, classement de la semaine et parrainage",
    ],
  },
  advertisers: {
    eyebrow: "Annonceurs",
    title: "Faites parler de votre marque, vue après vue.",
    text: `Fixez un budget et un tarif pour 1${NB}000${NB}vues${NB}: des créateurs diffusent votre message, et seules les vues validées sont décomptées.`,
    items: [
      `Budget maîtrisé${NB}: vous ne payez que les vues validées`,
      "Vos consignes dans chaque campagne, chaque clip vérifié avant d'être payé",
      "Seuil de vues et plafond par clip réglables",
      "Statistiques détaillées par clip et par créateur",
    ],
  },
  platforms: {
    eyebrow: "Plateformes",
    title: "Quatre plateformes, un suivi honnête",
    text: "Voici comment les vues de chaque plateforme sont relevées. Aucune vue n'est inventée.",
    autoLabel: "Relevé automatique",
    manualLabel: "Relevé par l'équipe",
    items: [
      { name: "TikTok", auto: false, text: "Pas d'accès officiel aux statistiques pour l'instant : l'équipe relève les vues de chaque clip et les vérifie." },
      { name: "Instagram", auto: true, text: "Reels des comptes professionnels, lus par l'API officielle de Meta." },
      { name: "YouTube Shorts", auto: true, text: "Vues lues par l'API officielle de YouTube." },
      { name: "Facebook", auto: false, text: "L'API ne donne pas les vues des vidéos d'un autre compte : l'équipe les relève et les vérifie." },
    ],
    note: "Le relevé automatique demande les accès officiels de chaque plateforme ; tant qu'ils ne sont pas actifs, l'équipe relève les vues à la main.",
  },
  pricing: {
    eyebrow: "Tarifs",
    title: "Des tarifs simples, affichés d'avance",
    text: "Pas d'abonnement. Voici les montants appliqués aujourd'hui par la plateforme.",
    plans: [
      {
        title: "Créateurs",
        price: "Gratuit",
        priceNote: "aucun abonnement",
        items: [
          `Retrait standard gratuit, dès ${formatDA(P.minWithdraw)}`,
          `Retrait instantané${NB}: ${P.instantFeePercent}${NB}% du montant, minimum ${formatDA(P.instantMinFee)}`,
          `Gains retirables après ${P.holdDays}${NB}jours de contrôle`,
        ],
      },
      {
        title: "Annonceurs",
        price: `${P.commissionRate}${NB}%`,
        priceNote: "de commission, ajoutée au budget de la campagne",
        items: [
          `Budget minimum${NB}: ${formatDA(P.minBudget)} par campagne`,
          `Vous fixez le tarif pour 1${NB}000${NB}vues`,
          "Le budget n'est consommé que par les vues validées",
        ],
      },
    ],
    asOf: `Tarifs en vigueur au 14${NB}décembre 2026`,
  },
  testimonials: {
    eyebrow: "Témoignages",
    title: `Ce que ${B} peut vous apporter`,
    items: [
      {
        name: "Yacine B.",
        role: "Clipper gaming",
        quote: "J'ai commencé avec deux clips par jour. Aujourd'hui je suis mes gains campagne par campagne et je sais exactement ce qui marche.",
        initials: "YB",
      },
      {
        name: "Amira K.",
        role: "Créatrice lifestyle",
        quote: `Les campagnes sont claires${NB}: on voit le tarif, les règles et les vues. Plus besoin de négocier chaque collaboration.`,
        initials: "AK",
      },
      {
        name: "Studio Nova",
        role: "Marque partenaire",
        quote: "On a touché un public jeune dans tout le pays en quelques jours, avec des dizaines de clippers qui parlent comme notre audience.",
        initials: "SN",
      },
    ],
    note: "Témoignages illustratifs",
  },
  faq: {
    eyebrow: "Ressources",
    title: "Questions fréquentes",
    items: [
      {
        q: `Qui peut devenir clipper sur ${B}${NB}?`,
        a: "Toute personne majeure qui publie des vidéos courtes sur TikTok, Instagram, YouTube Shorts ou Facebook. Aucun nombre minimum d'abonnés n'est demandé pour commencer.",
      },
      {
        q: `Comment sont calculés mes gains${NB}?`,
        a: `Chaque campagne affiche un tarif pour 1${NB}000${NB}vues. Vos gains correspondent aux vues validées de vos clips multipliées par ce tarif.`,
      },
      {
        q: `Quand vais-je recevoir mon argent${NB}?`,
        a: `Vos gains validés sont libérés après 3${NB}jours de contrôle. Vous pouvez les retirer dès ${formatDA(2000)} vers le moyen de retrait enregistré dans votre portefeuille.`,
      },
      {
        q: `Je suis une marque, comment lancer une campagne${NB}?`,
        a: `Vous définissez votre budget, le tarif pour 1${NB}000${NB}vues et vos consignes. Les clippers s'inscrivent et vous suivez les résultats à chaque relevé des vues.`,
      },
    ],
  },
  cta: {
    title: `Prêt à faire décoller vos clips${NB}?`,
    text: "Inscription gratuite, premiers gains dès le premier clip validé.",
  },
  footer: {
    tagline: "La plateforme qui connecte les créateurs et les marques.",
    cols: [
      {
        title: "Plateforme",
        links: [
          { label: "Devenir clipper", href: "/espace#/inscription" },
          { label: "Se connecter", href: "/espace#/connexion" },
          { label: "Pour les annonceurs", href: "#annonceurs" },
          { label: "Créer un compte agence", href: "/espace#/inscription-agence" },
        ],
      },
      {
        title: "Ressources",
        links: [
          { label: "Produit", href: "#produit" },
          { label: "Plateformes", href: "#plateformes" },
          { label: "Tarifs", href: "#tarifs" },
          { label: "FAQ", href: "#ressources" },
        ],
      },
      {
        title: "Légal",
        links: [
          { label: "Conditions d'utilisation", href: "#conditions" },
          { label: "Confidentialité", href: "#confidentialite" },
          { label: "Mentions légales", href: "#mentions-legales" },
        ],
      },
    ],
    legal: [
      {
        id: "conditions",
        title: "Conditions d'utilisation",
        text: `${B} met en relation des clippers et des marques. Les gains sont calculés sur les vues des clips validés, selon le tarif, le seuil et le plafond de chaque campagne, puis restent quelques jours en rétention avant d'être retirables. Un clip qui ne respecte pas les règles de sa campagne ou dont les vues sont gonflées artificiellement est refusé, et le compte peut être suspendu.`,
      },
      {
        id: "confidentialite",
        title: "Confidentialité",
        text: "Nous ne collectons que les données utiles au service : nom, email, pays, liens des clips publiés et coordonnées de paiement. Elles servent à vérifier les clips et à verser les gains, ne sont jamais revendues et sont supprimées sur simple demande avec le compte.",
      },
      {
        id: "mentions-legales",
        title: "Mentions légales",
        text: `${B} est une plateforme de mise en relation entre créateurs de clips et marques. Les marques citées sur cette page appartiennent à leurs propriétaires respectifs.`,
      },
    ],
    copyright: `© 2026 ${B}`,
  },
};

const en: LandingText = {
  meta: {
    title: `${B} — Create. Connect. Grow.`,
    description: `${B} connects short-form video creators and brands. Pick a campaign, post your clips and track your earnings.`,
  },
  skip: "Skip to content",
  nav: {
    product: "Product", creators: "Creators", advertisers: "Advertisers", pricing: "Pricing", resources: "Resources",
    main: "Main navigation", mobile: "Mobile navigation", open: "Open menu", close: "Close menu",
    login: "Log in", start: "Get started", lang: "Language",
  },
  theme: { label: "Switch theme (light or dark)", title: "Light / dark mode" },
  logo: `${B}, home`,
  hero: {
    h1: ["Create. Connect. ", "Grow", "."],
    tagline: "The creator economy, made for everyone.",
    lead: `${B} connects brands with short-form video creators. Pick a campaign, post your clips and track your earnings from a single dashboard.`,
    start: "Start for free",
    demo: "Watch demo",
    clipper: "Become a clipper",
    brand: "Launch a campaign",
    free: "Free sign-up",
    withdraw: "withdraw from {amount}",
    mock: "Clipper space",
    example: "Example",
    weekViews: "Views this week",
    weekValue: `+248${NB}300`,
  },
  income: {
    balance: "Available balance",
    trend: "+12.4%",
    trendNote: "vs. last month",
    chart: "Cumulative earnings curve, rising over the last few weeks",
  },
  tx: {
    label: "Campaign earnings",
    status: { pending: "Processing", done: "Completed" },
    dates: [`9${NB}Oct${NB}2026`, `7${NB}Oct${NB}2026`, `5${NB}Oct${NB}2026`],
  },
  stats: {
    aria: `${B} at a glance`,
    items: [
      { value: "4", label: "platforms: TikTok, Instagram, YouTube, Facebook" },
      { value: "3", label: "languages: French, English, Arabic" },
      { value: formatDA(0), label: "to sign up as a creator" },
      { value: `${P.holdDays}${NB}days`, label: "of checks before earnings can be withdrawn" },
    ],
    asOf: `Platform rules as of 14${NB}December 2026`,
  },
  how: {
    eyebrow: "Product",
    title: "One platform, three steps",
    text: "No negotiating, no waiting: every campaign's rules are visible from the start.",
    step: "Step",
    steps: [
      {
        title: "Pick a campaign",
        text: `Browse brand campaigns, compare the pay per 1${NB}000${NB}views and pick the ones that match your style.`,
      },
      {
        title: "Post your clips",
        text: "Cut, edit and post your clips on TikTok, Instagram, YouTube Shorts or Facebook with your tracking link.",
      },
      {
        title: "Collect your earnings",
        text: "Your views are counted and your earnings show up in your wallet, campaign by campaign.",
      },
    ],
  },
  creators: {
    eyebrow: "Creators",
    title: "Turn your content into real opportunities.",
    text: "Ready-to-go brand campaigns, paid per view, with rules you can see from the start.",
    items: [
      "Free sign-up, no minimum follower count",
      "Campaigns in sports, food, tech, fashion and music",
      "One clip posted on several platforms, submitted in one go",
      "A dashboard for your views and earnings",
      "Academy, weekly leaderboard and referrals",
    ],
  },
  advertisers: {
    eyebrow: "Advertisers",
    title: "Get your brand talked about, view after view.",
    text: `Set a budget and a rate per 1${NB}000${NB}views: creators spread your message, and only approved views are counted.`,
    items: [
      "A budget under control: you only pay for approved views",
      "Your guidelines in every campaign, every clip checked before it's paid",
      "Adjustable view threshold and cap per clip",
      "Detailed stats per clip and per creator",
    ],
  },
  platforms: {
    eyebrow: "Platforms",
    title: "Four platforms, honest tracking",
    text: "Here is how views are collected on each platform. No view is ever made up.",
    autoLabel: "Automatic tracking",
    manualLabel: "Checked by the team",
    items: [
      { name: "TikTok", auto: false, text: "No official access to the stats yet: the team reads and checks the views of every clip." },
      { name: "Instagram", auto: true, text: "Reels from professional accounts, read through Meta's official API." },
      { name: "YouTube Shorts", auto: true, text: "Views read through YouTube's official API." },
      { name: "Facebook", auto: false, text: "The API doesn't give the views of another account's videos: the team reads and checks them." },
    ],
    note: "Automatic tracking needs each platform's official access; until it is active, the team collects the views by hand.",
  },
  pricing: {
    eyebrow: "Pricing",
    title: "Simple pricing, shown up front",
    text: "No subscription. These are the amounts the platform applies today.",
    plans: [
      {
        title: "Creators",
        price: "Free",
        priceNote: "no subscription",
        items: [
          `Free standard withdrawal, from ${formatDA(P.minWithdraw)}`,
          `Instant withdrawal: ${P.instantFeePercent}% of the amount, minimum ${formatDA(P.instantMinFee)}`,
          `Earnings can be withdrawn after a ${P.holdDays}-day check`,
        ],
      },
      {
        title: "Advertisers",
        price: `${P.commissionRate}%`,
        priceNote: "commission, added to the campaign budget",
        items: [
          `Minimum budget: ${formatDA(P.minBudget)} per campaign`,
          `You set the rate per 1${NB}000${NB}views`,
          "The budget is only used by approved views",
        ],
      },
    ],
    asOf: `Pricing as of 14${NB}December 2026`,
  },
  testimonials: {
    eyebrow: "Testimonials",
    title: `What ${B} can do for you`,
    items: [
      {
        name: "Yacine B.",
        role: "Gaming clipper",
        quote: "I started with two clips a day. Now I track my earnings campaign by campaign and I know exactly what works.",
        initials: "YB",
      },
      {
        name: "Amira K.",
        role: "Lifestyle creator",
        quote: "The campaigns are clear: you see the rate, the rules and the views. No more negotiating every collaboration.",
        initials: "AK",
      },
      {
        name: "Studio Nova",
        role: "Partner brand",
        quote: "We reached a young audience nationwide in just a few days, with dozens of clippers who speak our audience's language.",
        initials: "SN",
      },
    ],
    note: "Illustrative testimonials",
  },
  faq: {
    eyebrow: "Resources",
    title: "Frequently asked questions",
    items: [
      {
        q: `Who can become a clipper on ${B}?`,
        a: "Anyone of legal age who posts short videos on TikTok, Instagram, YouTube Shorts or Facebook. No minimum follower count is needed to get started.",
      },
      {
        q: "How are my earnings calculated?",
        a: `Every campaign shows a rate per 1${NB}000${NB}views. Your earnings are the approved views of your clips multiplied by that rate.`,
      },
      {
        q: "When will I get my money?",
        a: `Your approved earnings are released after a 3-day check. You can withdraw them from ${formatDA(2000)} to the payout method saved in your wallet.`,
      },
      {
        q: "I'm a brand. How do I launch a campaign?",
        a: `You set your budget, the rate per 1${NB}000${NB}views and your guidelines. Clippers sign up and you follow the results every time views are collected.`,
      },
    ],
  },
  cta: {
    title: "Ready to take your clips further?",
    text: "Free sign-up, and your first earnings as soon as your first clip is approved.",
  },
  footer: {
    tagline: "The platform that connects creators and brands.",
    cols: [
      {
        title: "Platform",
        links: [
          { label: "Become a clipper", href: "/espace#/inscription" },
          { label: "Log in", href: "/espace#/connexion" },
          { label: "For advertisers", href: "#annonceurs" },
          { label: "Create an agency account", href: "/espace#/inscription-agence" },
        ],
      },
      {
        title: "Resources",
        links: [
          { label: "Product", href: "#produit" },
          { label: "Platforms", href: "#plateformes" },
          { label: "Pricing", href: "#tarifs" },
          { label: "FAQ", href: "#ressources" },
        ],
      },
      {
        title: "Legal",
        links: [
          { label: "Terms of use", href: "#conditions" },
          { label: "Privacy", href: "#confidentialite" },
          { label: "Legal notice", href: "#mentions-legales" },
        ],
      },
    ],
    legal: [
      {
        id: "conditions",
        title: "Terms of use",
        text: `${B} connects clippers and brands. Earnings are calculated on the views of approved clips, according to each campaign's rate, threshold and cap, then held for a few days before they can be withdrawn. A clip that breaks its campaign's rules, or whose views are artificially inflated, is rejected, and the account may be suspended.`,
      },
      {
        id: "confidentialite",
        title: "Privacy",
        text: "We only collect the data the service needs: name, email, country, links to published clips and payment details. They are used to check clips and pay out earnings, are never sold, and are deleted along with the account on request.",
      },
      {
        id: "mentions-legales",
        title: "Legal notice",
        text: `${B} is a platform that connects clip creators and brands. The brands mentioned on this page belong to their respective owners.`,
      },
    ],
    copyright: `© 2026 ${B}`,
  },
};

const ar: LandingText = {
  meta: {
    title: `${B} — اصنع. تواصل. انمُ.`,
    description: `يربط ${B} صنّاع الفيديوهات القصيرة بالعلامات التجارية. اختر حملة، وانشر مقاطعك، وتابع أرباحك.`,
  },
  skip: "الانتقال إلى المحتوى",
  nav: {
    product: "المنتج", creators: "صنّاع المحتوى", advertisers: "المعلنون", pricing: "الأسعار", resources: "الموارد",
    main: "التنقل الرئيسي", mobile: "قائمة التنقل", open: "فتح القائمة", close: "إغلاق القائمة",
    login: "تسجيل الدخول", start: "ابدأ الآن", lang: "اللغة",
  },
  theme: { label: "تغيير المظهر (فاتح أو داكن)", title: "الوضع الفاتح / الداكن" },
  logo: `${B}، الصفحة الرئيسية`,
  hero: {
    h1: ["اصنع. تواصل. ", "انمُ", "."],
    tagline: "اقتصاد صنّاع المحتوى، في متناول الجميع.",
    lead: `يجمع ${B} بين العلامات التجارية وصنّاع الفيديوهات القصيرة. اختر حملة، وانشر مقاطعك، وتابع أرباحك من لوحة تحكم واحدة.`,
    start: "ابدأ مجانًا",
    demo: "شاهد العرض",
    clipper: "كن صانع مقاطع",
    brand: "أطلق حملة",
    free: "تسجيل مجاني",
    withdraw: "السحب ابتداءً من {amount}",
    mock: "فضاء صانع المقاطع",
    example: "مثال",
    weekViews: "المشاهدات هذا الأسبوع",
    weekValue: `+248${NB}300`,
  },
  income: {
    balance: "الرصيد المتاح",
    trend: `+12,4${NB}%`,
    trendNote: "مقارنة بالشهر الماضي",
    chart: "منحنى الأرباح التراكمية، في ارتفاع خلال الأسابيع الأخيرة",
  },
  tx: {
    label: "أرباح الحملة",
    status: { pending: "قيد المعالجة", done: "مكتملة" },
    dates: [`9${NB}أكتوبر${NB}2026`, `7${NB}أكتوبر${NB}2026`, `5${NB}أكتوبر${NB}2026`],
  },
  stats: {
    aria: `${B} باختصار`,
    items: [
      { value: "4", label: "منصات: TikTok وInstagram وYouTube وFacebook" },
      { value: "3", label: "لغات: الفرنسية والإنجليزية والعربية" },
      { value: formatDA(0), label: "للتسجيل كصانع محتوى" },
      { value: `${P.holdDays}${NB}أيام`, label: "من المراجعة قبل أن يصبح الربح قابلًا للسحب" },
    ],
    asOf: `قواعد المنصة بتاريخ 14${NB}ديسمبر 2026`,
  },
  how: {
    eyebrow: "المنتج",
    title: "منصة واحدة، ثلاث خطوات",
    text: "لا تفاوض ولا انتظار: قواعد كل حملة واضحة منذ البداية.",
    step: "الخطوة",
    steps: [
      {
        title: "اختر حملة",
        text: `تصفّح حملات العلامات التجارية، وقارن الأجر مقابل كل 1${NB}000 مشاهدة، واختر ما يناسب أسلوبك.`,
      },
      {
        title: "انشر مقاطعك",
        text: "قصّ مقاطعك وحرّرها وانشرها على TikTok أو Instagram أو YouTube Shorts أو Facebook مع رابط التتبع الخاص بك.",
      },
      {
        title: "اقبض أرباحك",
        text: "تُحتسب مشاهداتك وتظهر أرباحك في محفظتك، حملةً بحملة.",
      },
    ],
  },
  creators: {
    eyebrow: "صنّاع المحتوى",
    title: "حوّل محتواك إلى فرص حقيقية.",
    text: "حملات جاهزة من العلامات التجارية، مدفوعة حسب المشاهدات، بقواعد واضحة منذ البداية.",
    items: [
      "تسجيل مجاني، دون حد أدنى من المتابعين",
      "حملات في الرياضة والطعام والتقنية والموضة والموسيقى",
      "مقطع واحد منشور على عدة منصات، يُرسل دفعة واحدة",
      "لوحة تحكم لمشاهداتك وأرباحك",
      "الأكاديمية وترتيب الأسبوع والإحالة",
    ],
  },
  advertisers: {
    eyebrow: "المعلنون",
    title: "اجعل الناس يتحدثون عن علامتك، مشاهدةً بعد مشاهدة.",
    text: `حدّد ميزانية وسعرًا مقابل كل 1${NB}000 مشاهدة: ينشر صنّاع المحتوى رسالتك، ولا تُحتسب إلا المشاهدات المعتمدة.`,
    items: [
      "ميزانية تحت السيطرة: تدفع فقط مقابل المشاهدات المعتمدة",
      "توجيهاتك في كل حملة، وكل مقطع يُراجَع قبل الدفع",
      "حدّ أدنى للمشاهدات وسقف لكل مقطع قابلان للتعديل",
      "إحصاءات مفصّلة لكل مقطع ولكل صانع",
    ],
  },
  platforms: {
    eyebrow: "المنصات",
    title: "أربع منصات، ومتابعة صادقة",
    text: "هكذا تُجمع مشاهدات كل منصة. لا نخترع أي مشاهدة.",
    autoLabel: "متابعة تلقائية",
    manualLabel: "يتحقق منها الفريق",
    items: [
      { name: "TikTok", auto: false, text: "لا يوجد وصول رسمي إلى الإحصاءات حاليًا: يقرأ الفريق مشاهدات كل مقطع ويتحقق منها." },
      { name: "Instagram", auto: true, text: "مقاطع Reels للحسابات الاحترافية، تُقرأ عبر واجهة Meta الرسمية." },
      { name: "YouTube Shorts", auto: true, text: "تُقرأ المشاهدات عبر واجهة YouTube الرسمية." },
      { name: "Facebook", auto: false, text: "لا تعطي الواجهة مشاهدات فيديوهات حساب آخر: يقرأها الفريق ويتحقق منها." },
    ],
    note: "تحتاج المتابعة التلقائية إلى الوصول الرسمي لكل منصة؛ وإلى أن يُفعَّل، يجمع الفريق المشاهدات يدويًا.",
  },
  pricing: {
    eyebrow: "الأسعار",
    title: "أسعار بسيطة، معروضة مسبقًا",
    text: "بلا اشتراك. هذه هي المبالغ التي تطبّقها المنصة اليوم.",
    plans: [
      {
        title: "صنّاع المحتوى",
        price: "مجاني",
        priceNote: "بلا اشتراك",
        items: [
          `سحب عادي مجاني، ابتداءً من ${formatDA(P.minWithdraw)}`,
          `سحب فوري: ${P.instantFeePercent}${NB}% من المبلغ، بحد أدنى ${formatDA(P.instantMinFee)}`,
          `الأرباح قابلة للسحب بعد ${P.holdDays}${NB}أيام من المراجعة`,
        ],
      },
      {
        title: "المعلنون",
        price: `${P.commissionRate}${NB}%`,
        priceNote: "عمولة تُضاف إلى ميزانية الحملة",
        items: [
          `الحد الأدنى للميزانية: ${formatDA(P.minBudget)} لكل حملة`,
          `أنت تحدّد السعر مقابل كل 1${NB}000 مشاهدة`,
          "لا تُستهلك الميزانية إلا بالمشاهدات المعتمدة",
        ],
      },
    ],
    asOf: `الأسعار المعمول بها بتاريخ 14${NB}ديسمبر 2026`,
  },
  testimonials: {
    eyebrow: "شهادات",
    title: `ما يمكن أن يقدّمه لك ${B}`,
    items: [
      {
        name: "Yacine B.",
        role: "صانع مقاطع ألعاب",
        quote: "بدأت بمقطعين في اليوم. اليوم أتابع أرباحي حملةً بحملة وأعرف بالضبط ما الذي ينجح.",
        initials: "YB",
      },
      {
        name: "Amira K.",
        role: "صانعة محتوى عن أسلوب الحياة",
        quote: "الحملات واضحة: نرى السعر والقواعد والمشاهدات. لا حاجة بعد الآن إلى التفاوض على كل تعاون.",
        initials: "AK",
      },
      {
        name: "Studio Nova",
        role: "علامة تجارية شريكة",
        quote: "وصلنا إلى جمهور شاب في كل أنحاء البلاد خلال أيام قليلة، بفضل عشرات صنّاع المقاطع الذين يتحدثون بلغة جمهورنا.",
        initials: "SN",
      },
    ],
    note: "شهادات توضيحية",
  },
  faq: {
    eyebrow: "الموارد",
    title: "الأسئلة الشائعة",
    items: [
      {
        q: `من يمكنه أن يصبح صانع مقاطع على ${B}؟`,
        a: "كل شخص بالغ ينشر فيديوهات قصيرة على TikTok أو Instagram أو YouTube Shorts أو Facebook. لا يُشترط حد أدنى من المتابعين للبدء.",
      },
      {
        q: "كيف تُحتسب أرباحي؟",
        a: `تعرض كل حملة سعرًا مقابل كل 1${NB}000 مشاهدة. أرباحك هي المشاهدات المعتمدة لمقاطعك مضروبةً في هذا السعر.`,
      },
      {
        q: "متى أحصل على أموالي؟",
        a: `تُحرَّر أرباحك المعتمدة بعد 3 أيام من المراجعة. يمكنك سحبها ابتداءً من ${formatDA(2000)} إلى وسيلة السحب المسجّلة في محفظتك.`,
      },
      {
        q: "أنا علامة تجارية، كيف أطلق حملة؟",
        a: `تحدّد ميزانيتك والسعر مقابل كل 1${NB}000 مشاهدة وتوجيهاتك. ينضم صنّاع المقاطع وتتابع النتائج مع كل قراءة للمشاهدات.`,
      },
    ],
  },
  cta: {
    title: "هل أنت مستعد لتنطلق مقاطعك؟",
    text: "تسجيل مجاني، وأولى أرباحك بمجرد اعتماد أول مقطع لك.",
  },
  footer: {
    tagline: "المنصة التي تربط صنّاع المحتوى بالعلامات التجارية.",
    cols: [
      {
        title: "المنصة",
        links: [
          { label: "كن صانع مقاطع", href: "/espace#/inscription" },
          { label: "تسجيل الدخول", href: "/espace#/connexion" },
          { label: "للمعلنين", href: "#annonceurs" },
          { label: "إنشاء حساب وكالة", href: "/espace#/inscription-agence" },
        ],
      },
      {
        title: "موارد",
        links: [
          { label: "المنتج", href: "#produit" },
          { label: "المنصات", href: "#plateformes" },
          { label: "الأسعار", href: "#tarifs" },
          { label: "الأسئلة الشائعة", href: "#ressources" },
        ],
      },
      {
        title: "قانوني",
        links: [
          { label: "شروط الاستخدام", href: "#conditions" },
          { label: "الخصوصية", href: "#confidentialite" },
          { label: "الإشعار القانوني", href: "#mentions-legales" },
        ],
      },
    ],
    legal: [
      {
        id: "conditions",
        title: "شروط الاستخدام",
        text: `يربط ${B} بين صنّاع المقاطع والعلامات التجارية. تُحتسب الأرباح على مشاهدات المقاطع المعتمدة، وفق سعر كل حملة وحدّها الأدنى وسقفها، ثم تبقى محجوزة بضعة أيام قبل أن يصبح سحبها ممكنًا. يُرفض كل مقطع يخالف قواعد حملته أو تُضخَّم مشاهداته بشكل مصطنع، وقد يُعلَّق الحساب.`,
      },
      {
        id: "confidentialite",
        title: "الخصوصية",
        text: "لا نجمع إلا البيانات اللازمة للخدمة: الاسم والبريد الإلكتروني والبلد وروابط المقاطع المنشورة وبيانات الدفع. تُستخدم للتحقق من المقاطع ودفع الأرباح، ولا تُباع أبدًا، وتُحذف مع الحساب بمجرد الطلب.",
      },
      {
        id: "mentions-legales",
        title: "الإشعار القانوني",
        text: `${B} منصة وساطة بين صنّاع المقاطع والعلامات التجارية. العلامات التجارية المذكورة في هذه الصفحة مملوكة لأصحابها.`,
      },
    ],
    copyright: `© 2026 ${B}`,
  },
};

export const LANDING: Record<Lang, LandingText> = { fr, en, ar };
