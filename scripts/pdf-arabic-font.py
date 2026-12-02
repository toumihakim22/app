#!/usr/bin/env python3
# Police arabe des PDF (lib/server/pdf.ts) : DejaVu Sans réduite aux caractères arabes, écrite dans un module TypeScript
# généré (lib/server/pdf-arabic-font.ts, à ne pas modifier à la main) et sa licence à côté (pdf-arabic-font.LICENSE.txt).
#
# Les polices standard des lecteurs PDF (Helvetica) n'ont aucun glyphe arabe : un nom en arabe s'affichait « ???? ».
# Le PDF embarque donc cette police réduite (lettres, formes de présentation, chiffres et ponctuation arabes) quand un
# texte en contient. Pas de tables de mise en forme (GSUB, GPOS) : les formes des lettres (isolée, finale, initiale,
# médiane) et la ligature lam-alif sont choisies par lib/server/pdf-arabic.ts à partir des tables écrites ici.
#
# À relancer seulement pour changer de police ou de caractères :
#   python3 -m pip install fonttools
#   python3 scripts/pdf-arabic-font.py [/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf]
import base64
import io
import sys
import unicodedata
import zlib
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

SOURCE = Path(sys.argv[1] if len(sys.argv) > 1 else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf")
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "lib" / "server" / "pdf-arabic-font.ts"
LICENSE = ROOT / "lib" / "server" / "pdf-arabic-font.LICENSE.txt"

# Arabe (lettres, signes, chiffres, ponctuation) et formes de présentation A et B, sauf U+FEFF (indicateur d'ordre).
RANGES = [(0x0600, 0x06FF), (0xFB50, 0xFDFF), (0xFE70, 0xFEFE)]
FORM_TAGS = ["<isolated>", "<final>", "<initial>", "<medial>"]

font = TTFont(SOURCE)
version = (font["name"].getDebugName(5) or "?").replace("Version ", "")
wanted = sorted(cp for cp in font.getBestCmap() if any(a <= cp <= b for a, b in RANGES))

options = subset.Options()
options.layout_features = []
options.drop_tables += ["GDEF", "GPOS", "GSUB", "MATH", "kern", "gasp", "FFTM"]
options.hinting = False
options.name_IDs = ["*"]  # copyright (0) et texte de la licence (13) restent dans la police
options.glyph_names = False
options.notdef_outline = True
sub = subset.Subsetter(options)
sub.populate(unicodes=wanted)
sub.subset(font)
buf = io.BytesIO()
font.save(buf)
ttf = buf.getvalue()

small = TTFont(io.BytesIO(ttf))
upm = small["head"].unitsPerEm
k = lambda v: round(v * 1000 / upm)  # unités de la police → millièmes du corps
order = small.getGlyphOrder()
cmap = {cp: small.getGlyphID(name) for cp, name in small.getBestCmap().items()}
widths = [k(small["hmtx"][name][0]) for name in order]

# Formes de chaque lettre d'après les décompositions Unicode des formes de présentation : une lettre qui a une forme
# initiale ou médiane se lie des deux côtés (D), une lettre qui n'a qu'une forme finale se lie à la précédente (R).
forms, lam_alef = {}, {}
for cp in [*range(0xFB50, 0xFE00), *range(0xFE70, 0xFEFF)]:
    parts = unicodedata.decomposition(chr(cp)).split()
    if not parts or parts[0] not in FORM_TAGS:
        continue
    tag, chars = FORM_TAGS.index(parts[0]), [int(c, 16) for c in parts[1:]]
    if len(chars) == 1:
        forms.setdefault(chars[0], [0, 0, 0, 0])
        if not forms[chars[0]][tag]:
            forms[chars[0]][tag] = cp
    elif len(chars) == 2 and chars[0] == 0x0644 and tag in (0, 1) and cp in cmap:
        lam_alef.setdefault(chars[1], [0, 0])[tag] = cp
rows = []
for base, f in sorted(forms.items()):
    if base not in cmap:
        continue
    joining = "D" if f[2] or f[3] else "R" if f[1] else "U"
    rows.append((base, joining, [x if x in cmap else 0 for x in f]))

hx = lambda cp: f"0x{cp:04x}"
data = base64.b64encode(zlib.compress(ttf, 9)).decode()
head = small["head"]
bbox = [k(head.xMin), k(head.yMin), k(head.xMax), k(head.yMax)]
hhea = small["hhea"]
cap = small["glyf"]["H"] if "H" in small["glyf"].keys() else None
lines = [
    f"// Généré par scripts/pdf-arabic-font.py à partir de DejaVu Sans {version} : ne pas modifier à la main.",
    "// Police : copyright (c) 2003 Bitstream, Inc., copyright (c) 2006 Tavmjong Bah, modifications DejaVu dans le domaine",
    "// public. Licence : lib/server/pdf-arabic-font.LICENSE.txt (le même texte est dans la police, table « name »).",
    "",
    f"/** Police TrueType réduite à {len(cmap)} caractères arabes ({len(ttf)} octets), compressée (zlib : filtre FlateDecode du PDF), en base64. */",
    "export const ARABIC_FONT = {",
    '  name: "DejaVuSans",',
    f"  length: {len(ttf)},",
    f"  bbox: [{', '.join(map(str, bbox))}],",
    f"  ascent: {k(hhea.ascent)},",
    f"  descent: {k(hhea.descent)},",
    f"  capHeight: {k(1493 if cap is None else cap.yMax)},",
    f'  data: "{data}",',
    "};",
    "",
    "/** Caractère → numéro de son glyphe dans la police réduite. */",
    "export const ARABIC_GLYPHS: Record<number, number> = {",
    *[f"  {hx(cp)}: {gid}," for cp, gid in sorted(cmap.items())],
    "};",
    "",
    "/** Avance de chaque glyphe (par numéro), en millièmes du corps ; 0 pour les signes (voyelles brèves, chadda). */",
    f"export const ARABIC_WIDTHS = [{', '.join(map(str, widths))}];",
    "",
    "/**",
    " * Lettres qui changent de forme : [liaison, isolée, finale, initiale, médiane] (0 : forme absente de la police).",
    " * Liaison D : la lettre se lie à la précédente et à la suivante ; R : à la précédente seulement ; U : jamais.",
    " */",
    'export const ARABIC_FORMS: Record<number, ["D" | "R" | "U", number, number, number, number]> = {',
    *[f'  {hx(base)}: ["{j}", {", ".join(hx(x) if x else "0" for x in f)}],' for base, j, f in rows],
    "};",
    "",
    "/** Ligatures lam-alif : alif (ou alif avec hamza, madda) qui suit un lam → [forme isolée, forme finale]. */",
    "export const LAM_ALEF: Record<number, [number, number]> = {",
    *[f"  {hx(a)}: [{hx(v[0])}, {hx(v[1])}]," for a, v in sorted(lam_alef.items())],
    "};",
    "",
]
OUT.write_text("\n".join(lines), encoding="utf-8")
LICENSE.write_text(
    f"Police des caractères arabes des PDF (lib/server/pdf-arabic-font.ts) : DejaVu Sans {version}, réduite aux caractères arabes.\n"
    "Texte de la licence, tel qu'il figure dans la police (table « name », entrée 13) :\n\n"
    + (font["name"].getDebugName(13) or "").strip()
    + "\n",
    encoding="utf-8",
)
print(f"{OUT.relative_to(ROOT)} : {len(cmap)} caractères, {len(order)} glyphes, {len(ttf)} octets ({len(data)} en base64 compressé)")
print(f"{len(rows)} lettres à formes, {len(lam_alef)} ligatures lam-alif")
