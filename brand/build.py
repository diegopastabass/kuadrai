"""Generador de logos SVG de kuadrAI (flujo de la skill svg-logo-designer).

3 conceptos x 5 layouts x 4 variantes de color = 60 SVG.
El texto se convierte a trazos para que el logo no dependa de fuentes instaladas.
"""
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen

ROOT = Path(__file__).parent
FONTS = Path("/home/claude/fonts")
OUT = ROOT / "logos"

# ---------- Paleta Gruvbox (morhetz/gruvbox) ----------
# Paleta oficial "Aqua".
# Modo claro: fondo light0, texto dark1, acento aqua "faded".
# Modo oscuro: fondo dark0, texto light1, acento aqua "bright".
BG_LIGHT = "#FBF1C7"   # light0
BG_DARK = "#282828"    # dark0
FG_LIGHT = "#3C3836"   # dark1 (texto sobre fondo claro)
FG_DARK = "#EBDBB2"    # light1 (texto sobre fondo oscuro)
AQUA_FADED = "#427B58"     # aqua faded, acento en modo claro
AQUA_BRIGHT = "#8EC07C"    # aqua bright, acento en modo oscuro
# alias usados por la hoja de contacto
PAPEL, TINTA = BG_LIGHT, BG_DARK

VARIANTS = {
    # nombre: (color principal, color acento, fondo del tile cuadrado)
    "full-color": (FG_LIGHT, AQUA_FADED, BG_LIGHT),
    "reversed": (FG_DARK, AQUA_BRIGHT, BG_DARK),
    "monochrome-dark": (FG_LIGHT, FG_LIGHT, BG_LIGHT),
    "monochrome-light": (FG_DARK, FG_DARK, BG_DARK),
}


# ---------- Texto a trazos ----------
def text_path(font_file, text, size, tracking=0.0, x0=0.0, baseline=0.0):
    font = TTFont(font_file)
    gs = font.getGlyphSet()
    cmap = font.getBestCmap()
    upm = font["head"].unitsPerEm
    s = size / upm
    svg_pen = SVGPathPen(gs)
    bounds = BoundsPen(gs)
    x = 0.0
    for ch in text:
        g = cmap[ord(ch)]
        t = (s, 0, 0, -s, x0 + x * s, baseline)
        gs[g].draw(TransformPen(svg_pen, t))
        gs[g].draw(TransformPen(bounds, t))
        x += gs[g].width + tracking * upm
    d = svg_pen.getCommands()
    d = " ".join(_round_cmds(d))
    width = (x - tracking * upm) * s
    return d, width, bounds.bounds  # bounds: xmin, ymin, xmax, ymax


def _round_cmds(d):
    import re
    return [re.sub(r"-?\d+\.\d+", lambda m: f"{float(m.group()):.2f}".rstrip("0").rstrip("."), d)]


DISPLAY = FONTS / "fontsource-bricolage-grotesque-5.3.0/package/files/bricolage-grotesque-latin-800-normal.woff"
MONO = FONTS / "fontsource-jetbrains-mono-5.3.0/package/files/jetbrains-mono-latin-800-normal.woff"


def wordmark(height):
    """Devuelve (svg interno, ancho, alto) del wordmark 'kuadrAI' con la línea base en y=height."""
    size = height * 1.32
    d1, w1, b1 = text_path(DISPLAY, "kuadr", size, tracking=-0.025, baseline=height)
    gap = size * 0.015
    d2, w2, b2 = text_path(MONO, "AI", size * 0.93, tracking=-0.06, x0=w1 + gap, baseline=height)
    top = min(b1[1], b2[1])
    bottom = max(b1[3], b2[3])
    right = b2[2]
    inner = (f'<path class="k-main" d="{d1}"/>'
             f'<path class="k-accent" d="{d2}"/>')
    return inner, right, top, bottom


# ---------- Símbolos (caja 100x100) ----------
def icon_cuadre():
    """Concepto 1 · Cuadre: debe [ ] haber, cosidos por la línea de match."""
    left = "M8 12a4 4 0 0 1 4-4h34v16H24v52h22v16H12a4 4 0 0 1-4-4z"
    right = "M92 12a4 4 0 0 0-4-4H54v16h22v52H54v16h34a4 4 0 0 0 4-4z"
    return (f'<path class="k-main" d="{left} {right}"/>'
            f'<rect class="k-accent" x="31" y="43" width="38" height="14" rx="2"/>')


def icon_k():
    """Concepto 2 · k de conexiones: el asta es la cartola, los brazos son matches."""
    return ('<rect class="k-main" x="12" y="6" width="18" height="88" rx="3"/>'
            '<path class="k-accent-stroke" d="M30 60 72 22" stroke-width="15" stroke-linecap="round" fill="none"/>'
            '<path class="k-main-stroke" d="M38 54 76 84" stroke-width="15" stroke-linecap="round" fill="none"/>'
            '<circle class="k-accent" cx="80" cy="18" r="12"/>')


def icon_sello(uid):
    """Concepto 3 · Sello cuadrado: un cuadro sellado con el check que se sale del marco."""
    check = "M27 55 45 73 90 14"
    return (f'<mask id="m-{uid}" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">'
            f'<rect width="100" height="100" fill="#fff"/>'
            f'<path d="{check}" stroke="#000" stroke-width="30" stroke-linecap="round" stroke-linejoin="round" fill="none"/></mask>'
            f'<rect class="k-main-stroke" x="12" y="24" width="64" height="64" rx="6" fill="none" stroke-width="13" mask="url(#m-{uid})"/>'
            f'<path class="k-accent-stroke" d="{check}" stroke-width="14" stroke-linecap="round" stroke-linejoin="round" fill="none"/>')


CONCEPTS = {
    1: ("cuadre", "Cuadre", icon_cuadre),
    2: ("conexion", "Conexión", icon_k),
    3: ("sello", "Sello", icon_sello),
}


def fmt(v):
    return f"{v:.2f}".rstrip("0").rstrip(".")


def svg_doc(uid, title, desc, vb, body, main, accent):
    style = (f".k-main{{fill:{main}}}.k-accent{{fill:{accent}}}"
             f".k-main-stroke{{stroke:{main}}}.k-accent-stroke{{stroke:{accent}}}")
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{" ".join(fmt(v) for v in vb)}" '
            f'role="img" aria-labelledby="t-{uid} d-{uid}">'
            f'<title id="t-{uid}">{title}</title><desc id="d-{uid}">{desc}</desc>'
            f'<style>{style}</style>{body}</svg>\n')


def icon_body(n, uid):
    fn = CONCEPTS[n][2]
    return fn(uid) if n == 3 else fn()


def build(n, layout, variant):
    slug, name, _ = CONCEPTS[n]
    main, accent, bg = VARIANTS[variant]
    uid = f"c{n}-{layout}-{variant}"
    title = "kuadrAI"
    desc = f"Logo de kuadrAI, concepto {n} ({name}), versión {layout}, {variant}."
    pad = 8
    if layout == "icon":
        body = f'<g id="simbolo">{icon_body(n, uid)}</g>'
        vb = (0, 0, 100, 100)
    elif layout == "square":
        # tile cuadrado con fondo, para favicon / app
        body = (f'<rect width="128" height="128" rx="28" fill="{bg}"/>'
                f'<g id="simbolo" transform="translate(24 24) scale(.8)">{icon_body(n, uid)}</g>')
        vb = (0, 0, 128, 128)
    elif layout == "text":
        wm, w, top, bottom = wordmark(60)
        body = f'<g id="wordmark">{wm}</g>'
        vb = (-pad, top - pad, w + 2 * pad, bottom - top + 2 * pad)
    elif layout == "horizontal":
        wm, w, top, bottom = wordmark(46)
        # centrar el bloque de texto (ascendente a línea base) en el símbolo de 100
        dy = 50 - (top + bottom) / 2
        gap = 26
        body = (f'<g id="simbolo">{icon_body(n, uid)}</g>'
                f'<g id="wordmark" transform="translate({100 + gap} {fmt(dy)})">{wm}</g>')
        vb = (-pad, -pad, 100 + gap + w + 2 * pad, 100 + 2 * pad)
    elif layout == "vertical":
        wm, w, top, bottom = wordmark(40)
        ix = (w - 100) / 2
        ty = 100 + 22 - top
        body = (f'<g id="simbolo" transform="translate({fmt(ix)} 0)">{icon_body(n, uid)}</g>'
                f'<g id="wordmark" transform="translate(0 {fmt(ty)})">{wm}</g>')
        vb = (-pad, -pad, w + 2 * pad, ty + bottom + 2 * pad)
    return svg_doc(uid, title, desc, vb, body, main, accent)


LAYOUTS = ["horizontal", "vertical", "square", "icon", "text"]


def main():
    files = []
    for n, (slug, _, _) in CONCEPTS.items():
        for layout in LAYOUTS:
            for variant in VARIANTS:
                p = OUT / f"concept-{n}-{slug}" / layout / f"kuadrai-logo-concept{n}-{layout}-{variant}.svg"
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text(build(n, layout, variant), encoding="utf-8")
                files.append(p)
    print(len(files), "SVG generados")


if __name__ == "__main__":
    main()
