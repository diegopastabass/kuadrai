---
name: marca-kuadrai
description: Identidad visual de kuadrAI (logo, paleta Gruvbox · Aqua, tipografías, favicon y colores de estado). Úsala siempre que vayas a crear o modificar la página web, landing, app, componentes de UI, estilos CSS/Tailwind, temas claro/oscuro, favicon, metadatos sociales (og:image), correos, PDFs de prefactura, slides o cualquier material visual de kuadrAI, aunque no se mencione "marca", "logo" ni "colores".
---

# Marca kuadrAI

Concepto de marca: **"La mesa de cuadre"**, un libro contable vivo. Sobrio, cálido, con un solo acento (aqua) que marca lo que "cuadra".

Todo el material está en [`brand/`](../../../brand/). La guía completa (contraste, CMYK, reglas de uso) está en [`brand/README.md`](../../../brand/README.md); la hoja de contacto con los 3 conceptos en [`brand/kuadrai-logo-conceptos.png`](../../../brand/kuadrai-logo-conceptos.png).

## Colores

Fuente de verdad: [`brand/tokens.css`](../../../brand/tokens.css). Impórtalo (o copia sus variables al tema) en vez de escribir hex sueltos. Si usas Tailwind u otro sistema, mapea sus colores a estas variables.

| Token | Claro | Oscuro | Uso |
|---|---|---|---|
| `--k-bg` | `#FBF1C7` | `#282828` | Fondo |
| `--k-fg` | `#3C3836` | `#EBDBB2` | Texto y símbolo |
| `--k-accent` | `#427B58` | `#8EC07C` | **Único acento**: "AI", CTAs, links, foco, match/conciliado |
| `--k-ok` | `#79740E` | `#B8BB26` | Estado "cuadrado ✓" |
| `--k-pending` | `#B57614` | `#FABD2F` | Estado "pendiente" |
| `--k-risk` | `#9D0006` | `#FB4934` | Estado "en riesgo" / fraude |

Reglas:
- Paleta [Gruvbox](https://github.com/morhetz/gruvbox): modo claro usa tonos *faded*, modo oscuro tonos *bright*. Soporta ambos modos desde el día uno (`prefers-color-scheme`, ya incluido en `tokens.css`).
- Para superficies secundarias (cards, bordes, inputs) usa otros grises de Gruvbox (light1–4 / dark1–4: claro `#EBDBB2`, `#D5C4A1`, `#BDAE93`; oscuro `#3C3836`, `#504945`, `#665C54`). Nada de colores fuera de Gruvbox.
- Un solo acento. No agregues azules, morados ni degradados.
- **Accesibilidad**: el aqua claro (`#427B58`) da 4,4:1 sobre `#FBF1C7`, justo bajo AA para texto chico. Úsalo en botones (texto `--k-bg` sobre fondo aqua), íconos y texto ≥ 18 px o ≥ 14 px bold. Texto de cuerpo siempre en `--k-fg`.
- Los estados nunca solo por color: siempre con ícono o etiqueta ("✓ Cuadrado", "Pendiente", "En riesgo").

## Tipografía

- **Bricolage Grotesque** (800 en titulares, 400–600 en cuerpo): la del wordmark "kuadr".
- **JetBrains Mono**: montos, RUT, códigos de referencia, folios y números de cuenta. Con `font-variant-numeric: tabular-nums` para que las columnas de montos alineen. Es la misma fuente del "AI" del logo.
- Ambas son SIL OFL; instálalas con `@fontsource/bricolage-grotesque` y `@fontsource/jetbrains-mono` (o Google Fonts).

## Logo

Marca principal: **concepto 1 "Cuadre"** (corchetes debe `[` / haber `]` unidos por la línea de match aqua). Los otros dos son secundarios: concepto 2 "Conexión" para piezas que destacan el agente IA; concepto 3 "Sello" para estados "cuadrado ✓" y la app móvil.

Rutas: `brand/logos/concept-<n>-<nombre>/<layout>/kuadrai-logo-concept<n>-<layout>-<variante>.svg`

| Necesitas | Archivo |
|---|---|
| Navbar / header (fondo claro) | `concept-1-cuadre/horizontal/…-horizontal-full-color.svg` |
| Navbar / header (fondo oscuro) | `concept-1-cuadre/horizontal/…-horizontal-reversed.svg` |
| Splash, perfil social | layout `vertical` |
| Favicon | `brand/png/kuadrai-favicon-concept1-{16,32,180,512}.png` (180 = `apple-touch-icon`) |
| Ícono de app / tile | layout `square` |
| < 32 px | solo `icon` o `square`, nunca el wordmark |

Variantes: `full-color` (fondo claro), `reversed` (fondo oscuro), `monochrome-dark` / `monochrome-light` (fotos o fondos recargados).

En la web, copia los SVG/PNG que uses a la carpeta de estáticos del framework (p. ej. `public/`) en vez de referenciar `brand/` directamente. Para cambiar de variante con el tema, usa `<picture>` con `media="(prefers-color-scheme: dark)"` o dos `<img>` alternados por CSS. Los SVG ya traen `<title>`; pon `alt="kuadrAI"` igual.

No hacer: estirar, rotar, recolorear fuera de la paleta, sombras, degradados, contornos, separar "kuadr" de "AI", o escribir el logo con texto en vez de usar el SVG. Deja alrededor un margen libre de media altura del símbolo; ancho mínimo 100 px para el horizontal.

Al escribir el nombre en texto corrido: **kuadrAI** (k minúscula, AI mayúscula). Tagline: *"Tu plata, cuadrada al toque."*

## Logo animado

En `brand/anim/` hay dos logos horizontales animados con CSS dentro del SVG (sin JavaScript), de ~1,7 s, que se reproducen una vez:

| Archivo | Úsalo en |
|---|---|
| `kuadrai-anim-2-match.svg` (concepto 2 "Conexión": la línea de conciliación llega al nodo) | Splash, login, carga inicial, momentos del agente IA |
| `kuadrai-anim-3-sellado.svg` (concepto 3 "Sello": el check sella el cuadro) | Confirmación de "✓ Cuadrado", fin de un flujo, pantalla de éxito móvil |

- La versión sin sufijo cambia sola con el tema; `-light` y `-dark` quedan fijas. Cópialo a `public/` como el resto de los logos y úsalo con `<img src>` y `alt="kuadrAI"`.
- Ya respeta `prefers-reduced-motion`: no le agregues animaciones encima.
- Úsalo una vez por pantalla y no en bucle. En la navbar va el logo estático del concepto 1.
- Para repetirla (p. ej. al conciliar), vuelve a montar el elemento; no edites los tiempos del SVG.

## Regenerar logos

`brand/build.py` regenera los 60 SVG (requiere fontTools y las fuentes; ajusta la ruta `FONTS`). Si cambia la paleta, cambia `build.py` **y** `tokens.css` juntos, y actualiza esta skill.
