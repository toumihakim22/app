"""
Fichiers du logo LOOP (public/brand/) à partir de l'icône fournie par le propriétaire (deux boucles et le triangle
« play », #FA4616) : symbole, logo horizontal et vertical avec le mot LOOP et le slogan « CREATE. PUBLISH. EARN »,
en orange, blanc et noir, favicon et icône d'application.

Les textes sont convertis en tracés (aucune police nécessaire pour afficher les fichiers) :
- LOOP : Plus Jakarta Sans 800, incliné de 6° comme le mot-symbole du site ;
- slogan : Geist 600, espacé.

Usage (une seule fois, les fichiers produits sont versionnés) :
  python3 -m venv /tmp/ft && /tmp/ft/bin/pip install fonttools brotli uharfbuzz
  /tmp/ft/bin/python scripts/brand/generate.py
Les icônes PNG (loop-icon-192/512, loop-icon-maskable-512, apple-touch-icon) sont ensuite rendues par Chromium à partir
de loop-app-icon.svg et loop-app-icon-maskable.svg, à leur taille exacte ; public/favicon.svg est une copie de
loop-favicon.svg.
"""
import io, json, math, os
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen
import uharfbuzz as hb

ROOT = os.path.join(os.path.dirname(__file__), "..", "..")
OUT = os.path.join(ROOT, "public", "brand")
FONTS = os.path.join(ROOT, "node_modules", "@fontsource-variable")


# Icône fournie (brand.json « mark »), sans son décalage d'origine : boîte 0..254 × 8..128.
with open(os.path.join(ROOT, "brand.json")) as f:
    BRAND = json.load(f)
SYMBOL_PATHS = BRAND["mark"]["paths"]
ORANGE, BLACK, WHITE, INK = BRAND["mark"]["color"], "#0B0B0B", "#FFFFFF", "#0B0B0B"
SLOGAN = BRAND["slogan"]
SYM_W, SYM_Y0, SYM_H = 254, 8, 120


def load(path, wght):
    f = TTFont(path)
    f = instantiateVariableFont(f, {"wght": wght})
    buf = io.BytesIO(); f.flavor = None; f.save(buf)
    return f, buf.getvalue()


def text_path(font_path, wght, text, size, tracking=0.0, skew_deg=0.0):
    """Tracé SVG du texte, origine sur la ligne de base à gauche ; rend (d, largeur, haut des capitales)."""
    font, data = load(font_path, wght)
    upm = font["head"].unitsPerEm
    face = hb.Face(data); hbfont = hb.Font(face)
    buf = hb.Buffer(); buf.add_str(text); buf.guess_segment_properties()
    hb.shape(hbfont, buf, {"kern": True, "liga": False})
    gs = font.getGlyphSet(); order = font.getGlyphOrder()
    s = size / upm; sk = math.tan(math.radians(skew_deg))
    pen = SVGPathPen(gs, ntos=lambda v: f"{v:.2f}".rstrip("0").rstrip("."))
    x = 0.0
    n = len(buf.glyph_infos)
    for i, (info, pos) in enumerate(zip(buf.glyph_infos, buf.glyph_positions)):
        name = order[info.codepoint]
        # x' = s*gx + sk*s*gy + x ; y' = -s*gy  (axe y vers le bas en SVG, inclinaison vers la droite)
        gs[name].draw(TransformPen(pen, (s, 0, sk * s, -s, x + pos.x_offset * s, -pos.y_offset * s)))
        x += pos.x_advance * s + (tracking * size if i < n - 1 else 0)
    cap = font["OS/2"].sCapHeight * s
    return pen.getCommands(), x, cap


def symbol(color, x=0.0, y=0.0, scale=1.0):
    t = f'transform="translate({x:.2f} {y - SYM_Y0 * scale:.2f}) scale({scale:.4f})"'
    return f'<g {t} fill="{color}">' + "".join(f'<path d="{d}"/>' for d in SYMBOL_PATHS) + "</g>"


def svg(w, h, body, title):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.0f} {h:.0f}" width="{w:.0f}" height="{h:.0f}" role="img">'
            f"<title>{title}</title>{body}</svg>\n")


def write(name, content):
    with open(os.path.join(OUT, name), "w") as f:
        f.write(content)


os.makedirs(OUT, exist_ok=True)
JAKARTA = os.path.join(FONTS, "plus-jakarta-sans", "files", "plus-jakarta-sans-latin-wght-normal.woff2")
GEIST = os.path.join(FONTS, "geist", "files", "geist-latin-wght-normal.woff2")

word_d, word_w, word_cap = text_path(JAKARTA, 800, "LOOP", 100, tracking=-0.03, skew_deg=6)
slog_d, slog_w, slog_cap = text_path(GEIST, 600, SLOGAN, 100, tracking=0.16)

# ---------- Symbole seul ----------
for suffix, color in [("", ORANGE), ("-white", WHITE), ("-black", BLACK)]:
    write(f"loop-symbol{suffix}.svg", svg(SYM_W, SYM_H, symbol(color), "LOOP"))

# ---------- Logo horizontal : symbole, puis LOOP et le slogan en petit dessous ----------
def horizontal(sym_color, text_color, slogan=True):
    H = SYM_H
    word_scale = (H * 0.50) / word_cap            # capitales de LOOP : la moitié de la hauteur du symbole
    gap = H * 0.24
    wx = SYM_W + gap
    ww = word_w * word_scale
    slog_scale = (ww / slog_w) if slogan else 0     # slogan : même largeur que LOOP
    slog_h = slog_cap * slog_scale
    block = word_cap * word_scale + (H * 0.12 + slog_h if slogan else 0)
    top = (H - block) / 2
    base = top + word_cap * word_scale
    body = symbol(sym_color)
    body += f'<path fill="{text_color}" transform="translate({wx:.2f} {base:.2f}) scale({word_scale:.4f})" d="{word_d}"/>'
    if slogan:
        sbase = base + H * 0.12 + slog_h
        body += f'<path fill="{text_color}" transform="translate({wx + 2:.2f} {sbase:.2f}) scale({slog_scale:.4f})" d="{slog_d}"/>'
    return svg(wx + ww + 4, H, body, "LOOP — CREATE. PUBLISH. EARN" if slogan else "LOOP")

def vertical(sym_color, text_color):
    word_scale = (SYM_H * 0.42) / word_cap
    ww = word_w * word_scale
    slog_scale = (SYM_W * 1.0) / slog_w            # slogan : largeur du symbole
    sw = slog_w * slog_scale
    W = max(SYM_W, ww, sw) + 8
    y_word = SYM_H + SYM_H * 0.22 + word_cap * word_scale
    y_slog = y_word + SYM_H * 0.16 + slog_cap * slog_scale
    body = symbol(sym_color, (W - SYM_W) / 2, 0)
    body += f'<path fill="{text_color}" transform="translate({(W - ww) / 2:.2f} {y_word:.2f}) scale({word_scale:.4f})" d="{word_d}"/>'
    body += f'<path fill="{text_color}" transform="translate({(W - sw) / 2:.2f} {y_slog:.2f}) scale({slog_scale:.4f})" d="{slog_d}"/>'
    return svg(W, y_slog + 6, body, "LOOP — CREATE. PUBLISH. EARN")

write("loop-horizontal.svg", horizontal(ORANGE, INK))           # sur fond clair
write("loop-horizontal-white.svg", horizontal(ORANGE, WHITE))   # sur fond sombre
write("loop-horizontal-mono-white.svg", horizontal(WHITE, WHITE))
write("loop-horizontal-mono-black.svg", horizontal(BLACK, BLACK))
write("loop-horizontal-no-slogan.svg", horizontal(ORANGE, INK, slogan=False))
write("loop-vertical.svg", vertical(ORANGE, INK))
write("loop-vertical-white.svg", vertical(ORANGE, WHITE))

# ---------- Favicon et icône d'application : symbole orange sur carré noir arrondi ----------
def square(size, radius, pad_ratio):
    inner = size * (1 - 2 * pad_ratio)
    scale = inner / SYM_W
    y = (size - SYM_H * scale) / 2
    bg = f'<rect width="{size}" height="{size}" rx="{radius}" fill="{BLACK}"/>'
    return svg(size, size, bg + symbol(ORANGE, size * pad_ratio, y, scale), "LOOP")

write("loop-favicon.svg", square(32, 7, 0.09))
write("loop-app-icon.svg", square(512, 112, 0.14))
write("loop-app-icon-maskable.svg", square(512, 0, 0.22))  # zone sûre des icônes masquables (80 %)
print("ok", OUT)
