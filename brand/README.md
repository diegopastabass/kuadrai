# kuadrAI · Logo — guía de uso

Generado con el flujo de la skill `svg-logo-designer` (rknall/claude-skills), adaptado al concepto de marca **"La mesa de cuadre"** (libro contable vivo) y a la paleta **Gruvbox · Aqua**.

## Conceptos

| # | Nombre | Idea | Mejor uso |
|---|---|---|---|
| 1 | **Cuadre** | Dos corchetes, debe `[` y haber `]`, unidos por la línea de match en aqua. Es el gesto de "cuadrar" del Modo cuadre. | Marca principal; es el más sobrio y el que mejor funciona en tamaños chicos. |
| 2 | **Conexión** | Una "k" donde el asta es la cartola y los brazos son las líneas de match; el nodo aqua marca la conciliación confirmada. | Si se quiere destacar el agente o la IA que conecta documentos. |
| 3 | **Sello** | Un cuadro con un check aqua que rompe el marco, como un día validado y "sellado". | Estados "cuadrado ✓", app móvil del reemplazante, materiales de demo. |

Wordmark: **"kuadr"** en Bricolage Grotesque ExtraBold y **"AI"** en JetBrains Mono ExtraBold (la monoespaciada de los montos), en aqua. Todo el texto está convertido a trazos, así que no se necesitan las fuentes instaladas para mostrar el logo.

`tokens.css` trae estos colores como variables CSS, con modo oscuro incluido, listos para el sistema de diseño de la app.

## Estructura de archivos

```
logos/concept-<n>-<nombre>/<layout>/kuadrai-logo-concept<n>-<layout>-<variante>.svg
png/   exportaciones a 512 px y favicons de 16, 32, 180 y 512 px
anim/  logos horizontales animados (SVG + CSS, sin JavaScript)
```

### Animaciones (`anim/`)

| Archivo | Concepto | Qué pasa | Duración |
|---|---|---|---|
| `kuadrai-anim-2-match*.svg` | 2 · Conexión | La k se dibuja, su brazo traza la línea de conciliación hasta el nodo aqua y sube el nombre | ~1,7 s |
| `kuadrai-anim-3-sellado*.svg` | 3 · Sello | Se dibuja el cuadro, el check lo cruza, el símbolo da un golpe de timbre y aparece el nombre | ~1,7 s |

Variantes: sin sufijo (cambia sola con `prefers-color-scheme`), `-light` (fija para fondo claro) y `-dark` (fija para fondo oscuro). Todas respetan `prefers-reduced-motion` (se muestran quietas) y se reproducen una vez al cargar.

- **Layouts**: `horizontal` (encabezados, navbar), `vertical` (perfiles sociales, splash), `square` (tile con fondo para favicon e ícono de app), `icon` (solo el símbolo), `text` (solo el wordmark).
- **Variantes**: `full-color` (sobre fondo claro), `reversed` (sobre fondo oscuro), `monochrome-dark` (todo en `#3C3836`) y `monochrome-light` (todo en `#EBDBB2`, para fotos o fondos oscuros).

## Colores oficiales (Gruvbox · Aqua)

Paleta [Gruvbox](https://github.com/morhetz/gruvbox) de morhetz con **aqua** como único acento. Sigue la convención de Gruvbox: en modo claro se usan los tonos *faded* y en modo oscuro los *bright*.

| Token | Gruvbox | HEX | RGB | CMYK aprox. | Uso |
|---|---|---|---|---|---|
| Fondo claro | light0 | `#FBF1C7` | 251 241 199 | 0 4 21 2 | Fondo en modo claro |
| Texto claro | dark1 | `#3C3836` | 60 56 54 | 0 7 10 76 | Símbolo y "kuadr" sobre fondo claro |
| **Acento claro** | aqua (faded) | `#427B58` | 66 123 88 | 46 0 28 52 | "AI", match y check sobre fondo claro |
| Fondo oscuro | dark0 | `#282828` | 40 40 40 | 0 0 0 84 | Fondo en modo oscuro |
| Texto oscuro | light1 | `#EBDBB2` | 235 219 178 | 0 7 24 8 | Símbolo y "kuadr" sobre fondo oscuro |
| **Acento oscuro** | aqua (bright) | `#8EC07C` | 142 192 124 | 26 0 35 25 | "AI", match y check sobre fondo oscuro |

Contraste (WCAG): texto claro 10,2:1 · acento claro 4,4:1 · texto oscuro 10,8:1 · acento oscuro 7,0:1. El aqua claro cumple de sobra para el logo y para textos grandes (mínimo 3:1). Para texto chico de interfaz sobre fondo claro, conviene usar `#3C3836`, porque el aqua queda justo bajo 4,5:1.

**Colores de estado en la app**: Gruvbox trae green `#79740E` / `#B8BB26` para "cuadrado ✓", yellow `#B57614` / `#FABD2F` para "pendiente" y red `#9D0006` / `#FB4934` para "en riesgo" (faded / bright). El verde oliva de Gruvbox se distingue del aqua de la marca, pero el estado no debe depender solo del color: acompáñalo siempre de un ícono o de una etiqueta.

## Reglas

- **Área de resguardo**: deja alrededor del logo un espacio libre igual a la mitad de la altura del símbolo.
- **Tamaño mínimo**: 100 px de ancho para las versiones horizontales en pantalla y 2,5 cm en impresión. Por debajo de 32 px usa solo el layout `icon` o el `square`.
- **No hacer**: estirar ni deformar, rotar o inclinar, cambiar los colores fuera de la paleta, agregar sombras, degradados o contornos, separar "kuadr" de "AI", ni ponerlo sobre fondos recargados sin usar la variante monocromo.

## Exportar a PNG

```bash
rsvg-convert -h 1024 logos/concept-1-cuadre/horizontal/kuadrai-logo-concept1-horizontal-full-color.svg -o logo.png
# o con Inkscape
inkscape archivo.svg --export-type=png --export-height=1024
```

## Regenerar

`python3 build.py` vuelve a generar los 60 SVG. Necesita fontTools y las fuentes Bricolage Grotesque y JetBrains Mono (paquetes `@fontsource`); la ruta está en `FONTS` dentro del script. Para cambiar la paleta, edita las constantes `BG_*`, `FG_*` y `AQUA_*`.

Fuentes tipográficas: Bricolage Grotesque y JetBrains Mono, ambas con licencia SIL Open Font License.
