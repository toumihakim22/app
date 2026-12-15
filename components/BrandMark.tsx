import { BRAND_MARK } from "../lib/brand";

// Symbole du logo LOOP (deux boucles et le triangle « play ») en SVG intégré, dans sa couleur d'origine.
// Décoratif : le nom LOOP est toujours écrit à côté, ou donné par l'aria-label du lien qui l'entoure.
export default function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox={BRAND_MARK.viewBox} className={className} fill={BRAND_MARK.color} aria-hidden="true" focusable="false">
      {BRAND_MARK.paths.map((d) => (
        <path key={d.slice(0, 24)} d={d} />
      ))}
    </svg>
  );
}
