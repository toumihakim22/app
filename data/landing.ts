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
  nav: { how: string; who: string; faq: string; main: string; mobile: string; open: string; close: string; login: string; lang: string };
  theme: { label: string; title: string };
  logo: string;
  hero: {
    h1: [string, string, string];
    lead: string;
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
  who: {
    eyebrow: string;
    title: string;
    text: string;
    clipperTitle: string;
    clipperText: string;
    clipperItems: string[];
    brandTitle: string;
    brandText: string;
    brandItems: string[];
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

const fr: LandingText = {
  meta: {
    title: `${B} — Transformez vos clips en revenus`,
    description: `${B} connecte les créateurs de clips et les marques. Choisissez une campagne, publiez vos clips et suivez vos gains.`,
  },
  skip: "Aller au contenu",
  nav: {
    how: "Comment ça marche", who: "Pour qui", faq: "FAQ", main: "Navigation principale", mobile: "Navigation mobile",
    open: "Ouvrir le menu", close: "Fermer le menu", login: "Se connecter", lang: "Langue",
  },
  theme: { label: "Changer de thème (clair ou sombre)", title: "Mode clair / sombre" },
  logo: `${B}, accueil`,
  hero: {
    h1: ["Transformez vos clips en ", "revenus", "."],
    lead: `${B} met en relation les marques et les créateurs de vidéos courtes. Choisissez une campagne, publiez vos clips et suivez vos gains depuis un seul tableau de bord.`,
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
    aria: `${B} en chiffres`,
    items: [
      { value: `12${NB}400+`, label: "clippers inscrits" },
      { value: `3,2${NB}M`, label: "vues générées par mois" },
      { value: "4", label: "plateformes prises en charge" },
      { value: "180+", label: "campagnes lancées" },
    ],
    asOf: `Chiffres au 1er${NB}octobre 2026`,
  },
  how: {
    eyebrow: "Comment ça marche",
    title: "Trois étapes pour être payé à la vue",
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
  who: {
    eyebrow: "Pour qui",
    title: "Clippers et marques, gagnant-gagnant",
    text: "Les créateurs sont payés à la vue, les marques ne paient que les vues obtenues.",
    clipperTitle: "Vous êtes clipper",
    clipperText: "Monétisez votre talent de montage avec des campagnes prêtes à l'emploi.",
    clipperItems: [
      "Inscription gratuite, sans minimum d'abonnés",
      "Campagnes dans le sport, la food, la tech, la mode et la musique",
      "Liens de suivi uniques pour chaque clip",
      "Tableau de bord de vos vues et de vos gains",
    ],
    brandTitle: "Vous êtes une marque",
    brandText: "Faites parler de vous partout grâce à des créateurs authentiques.",
    brandItems: [
      `Budget maîtrisé${NB}: vous payez uniquement les vues obtenues`,
      "Des centaines de créateurs prêts à relayer votre marque",
      "Consignes et validation des clips avant diffusion",
      "Statistiques détaillées par clip et par créateur",
    ],
  },
  testimonials: {
    eyebrow: "Témoignages",
    title: `Ils utilisent déjà ${B}`,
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
    eyebrow: "FAQ",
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
        a: `Vous définissez votre budget, le tarif pour 1${NB}000${NB}vues et vos consignes. Les clippers s'inscrivent et vous suivez les résultats en temps réel.`,
      },
    ],
  },
  cta: {
    title: `Prêt à faire décoller vos clips${NB}?`,
    text: "Inscription gratuite, premiers gains dès le premier clip validé.",
  },
  footer: {
    tagline: "La plateforme de clipping qui connecte les créateurs et les marques.",
    cols: [
      {
        title: "Plateforme",
        links: [
          { label: "Devenir clipper", href: "/espace#/inscription" },
          { label: "Se connecter", href: "/espace#/connexion" },
          { label: "Pour les marques", href: "#marques" },
          { label: "Créer un compte agence", href: "/espace#/inscription-agence" },
        ],
      },
      {
        title: "Ressources",
        links: [
          { label: "Comment ça marche", href: "#comment-ca-marche" },
          { label: "FAQ", href: "#faq" },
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
    title: `${B} — Turn your clips into income`,
    description: `${B} connects clip creators and brands. Pick a campaign, post your clips and track your earnings.`,
  },
  skip: "Skip to content",
  nav: {
    how: "How it works", who: "Who it's for", faq: "FAQ", main: "Main navigation", mobile: "Mobile navigation",
    open: "Open menu", close: "Close menu", login: "Log in", lang: "Language",
  },
  theme: { label: "Switch theme (light or dark)", title: "Light / dark mode" },
  logo: `${B}, home`,
  hero: {
    h1: ["Turn your clips into ", "income", "."],
    lead: `${B} connects brands with short-form video creators. Pick a campaign, post your clips and track your earnings from a single dashboard.`,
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
    aria: `${B} in numbers`,
    items: [
      { value: `12${NB}400+`, label: "registered clippers" },
      { value: "3.2M", label: "views generated per month" },
      { value: "4", label: "supported platforms" },
      { value: "180+", label: "campaigns launched" },
    ],
    asOf: `Figures as of 1${NB}October 2026`,
  },
  how: {
    eyebrow: "How it works",
    title: "Three steps to get paid per view",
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
  who: {
    eyebrow: "Who it's for",
    title: "Clippers and brands, a win-win",
    text: "Creators are paid per view, and brands only pay for the views they get.",
    clipperTitle: "You're a clipper",
    clipperText: "Turn your editing skills into income with ready-to-go campaigns.",
    clipperItems: [
      "Free sign-up, no minimum follower count",
      "Campaigns in sports, food, tech, fashion and music",
      "A unique tracking link for every clip",
      "A dashboard for your views and earnings",
    ],
    brandTitle: "You're a brand",
    brandText: "Get people talking about you everywhere, through authentic creators.",
    brandItems: [
      "A budget under control: you only pay for the views you get",
      "Hundreds of creators ready to spread the word about your brand",
      "Guidelines, and clips approved before release",
      "Detailed stats per clip and per creator",
    ],
  },
  testimonials: {
    eyebrow: "Testimonials",
    title: `They already use ${B}`,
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
    eyebrow: "FAQ",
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
        a: `You set your budget, the rate per 1${NB}000${NB}views and your guidelines. Clippers sign up and you follow the results in real time.`,
      },
    ],
  },
  cta: {
    title: "Ready to take your clips further?",
    text: "Free sign-up, and your first earnings as soon as your first clip is approved.",
  },
  footer: {
    tagline: "The clipping platform that connects creators and brands.",
    cols: [
      {
        title: "Platform",
        links: [
          { label: "Become a clipper", href: "/espace#/inscription" },
          { label: "Log in", href: "/espace#/connexion" },
          { label: "For brands", href: "#marques" },
          { label: "Create an agency account", href: "/espace#/inscription-agence" },
        ],
      },
      {
        title: "Resources",
        links: [
          { label: "How it works", href: "#comment-ca-marche" },
          { label: "FAQ", href: "#faq" },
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
    title: `${B} — حوّل مقاطعك إلى دخل`,
    description: `يربط ${B} صنّاع المقاطع بالعلامات التجارية. اختر حملة، وانشر مقاطعك، وتابع أرباحك.`,
  },
  skip: "الانتقال إلى المحتوى",
  nav: {
    how: "كيف يعمل", who: "لمن", faq: "الأسئلة الشائعة", main: "التنقل الرئيسي", mobile: "قائمة التنقل",
    open: "فتح القائمة", close: "إغلاق القائمة", login: "تسجيل الدخول", lang: "اللغة",
  },
  theme: { label: "تغيير المظهر (فاتح أو داكن)", title: "الوضع الفاتح / الداكن" },
  logo: `${B}، الصفحة الرئيسية`,
  hero: {
    h1: ["حوّل مقاطعك إلى ", "دخل", "."],
    lead: `يجمع ${B} بين العلامات التجارية وصنّاع الفيديوهات القصيرة. اختر حملة، وانشر مقاطعك، وتابع أرباحك من لوحة تحكم واحدة.`,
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
    aria: `${B} بالأرقام`,
    items: [
      { value: `12${NB}400+`, label: "صانع مقاطع مسجَّل" },
      { value: `3,2${NB}مليون`, label: "مشاهدة كل شهر" },
      { value: "4", label: "منصات مدعومة" },
      { value: "180+", label: "حملة أُطلقت" },
    ],
    asOf: `أرقام بتاريخ 1${NB}أكتوبر 2026`,
  },
  how: {
    eyebrow: "كيف يعمل",
    title: "ثلاث خطوات لتربح حسب المشاهدات",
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
  who: {
    eyebrow: "لمن",
    title: "صنّاع المقاطع والعلامات التجارية: الكل رابح",
    text: "يُدفع للصنّاع حسب المشاهدات، ولا تدفع العلامات التجارية إلا مقابل المشاهدات المحققة.",
    clipperTitle: "أنت صانع مقاطع",
    clipperText: "حوّل موهبتك في المونتاج إلى دخل مع حملات جاهزة.",
    clipperItems: [
      "تسجيل مجاني، دون حد أدنى من المتابعين",
      "حملات في الرياضة والطعام والتقنية والموضة والموسيقى",
      "رابط تتبع فريد لكل مقطع",
      "لوحة تحكم لمشاهداتك وأرباحك",
    ],
    brandTitle: "أنت علامة تجارية",
    brandText: "اجعل الناس يتحدثون عنك في كل مكان بفضل صنّاع محتوى أصيلين.",
    brandItems: [
      "ميزانية تحت السيطرة: تدفع فقط مقابل المشاهدات المحققة",
      "مئات الصنّاع مستعدون للترويج لعلامتك التجارية",
      "توجيهات واضحة، واعتماد المقاطع قبل نشرها",
      "إحصاءات مفصّلة لكل مقطع ولكل صانع",
    ],
  },
  testimonials: {
    eyebrow: "شهادات",
    title: `يستخدمون ${B} بالفعل`,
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
    eyebrow: "أسئلة وأجوبة",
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
        a: `تحدّد ميزانيتك والسعر مقابل كل 1${NB}000 مشاهدة وتوجيهاتك. ينضم صنّاع المقاطع وتتابع النتائج أولًا بأول.`,
      },
    ],
  },
  cta: {
    title: "هل أنت مستعد لتنطلق مقاطعك؟",
    text: "تسجيل مجاني، وأولى أرباحك بمجرد اعتماد أول مقطع لك.",
  },
  footer: {
    tagline: "منصة المقاطع التي تربط الصنّاع بالعلامات التجارية.",
    cols: [
      {
        title: "المنصة",
        links: [
          { label: "كن صانع مقاطع", href: "/espace#/inscription" },
          { label: "تسجيل الدخول", href: "/espace#/connexion" },
          { label: "للعلامات التجارية", href: "#marques" },
          { label: "إنشاء حساب وكالة", href: "/espace#/inscription-agence" },
        ],
      },
      {
        title: "موارد",
        links: [
          { label: "كيف يعمل", href: "#comment-ca-marche" },
          { label: "الأسئلة الشائعة", href: "#faq" },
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
