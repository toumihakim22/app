// Logo LOOP : symbole (deux boucles et « play », brand.json « mark ») + mot-symbole Plus Jakarta Sans 800, oblique
// contrôlé par -skew-x-6, et le slogan « CREATE. PUBLISH. EARN » en petit dessous. Le mot-symbole suit text-fg : il
// bascule seul en sombre. Utilisé par Header et Footer. Fichiers du logo : public/brand/.
import Link from "next/link";
import { BRAND_NAME, BRAND_SLOGAN } from "../../lib/brand";
import BrandMark from "../BrandMark";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

// href : accueil dans la langue de la page (/, /en, /ar) ; label : « LOOP, accueil » dans cette langue.
export default function Logo({ href, label, className }: { href: string; label: string; className?: string }) {
  return (
    <Link href={href} className={`inline-flex items-center gap-2.5 rounded-control ${FOCUS} ${className ?? ""}`} aria-label={label}>
      <BrandMark className="h-7 w-auto shrink-0" />
      <span dir="ltr" className="flex flex-col items-start" aria-hidden="true">
        <span className="inline-block -skew-x-6 font-display text-[1.375rem] font-extrabold leading-none tracking-[-0.03em] text-fg">{BRAND_NAME}</span>
        <span className="mt-1 whitespace-nowrap text-[0.5625rem] font-semibold leading-none tracking-[0.16em] text-fg-muted">{BRAND_SLOGAN}</span>
      </span>
    </Link>
  );
}
