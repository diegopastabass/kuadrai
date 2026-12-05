# Sistema de diseño de kuadrAI

Fuentes de verdad, en orden: skill `marca-kuadrai` + `brand/` → Astryx → §8 de `docs/prompt-claude-code.md`.

## Tema `kuadrai` (Astryx)
Archivo: `apps/web/src/themes/kuadrai/kuadraiTheme.ts` (extiende `neutral`). Cada token es `[claro, oscuro]`.

| Token Astryx | Marca | Claro | Oscuro |
|---|---|---|---|
| `--color-background-body` / `surface` | `--k-bg` | `#fbf1c7` | `#282828` |
| `--color-background-card` / `muted` | gris Gruvbox | `#ebdbb2` | `#3c3836` |
| `--color-border` | gris Gruvbox | `#d5c4a1` | `#504945` |
| `--color-border-control` / `emphasized` | gris Gruvbox | `#bdae93` | `#665c54` |
| `--color-text-primary` | `--k-fg` | `#3c3836` | `#ebdbb2` |
| `--color-text-secondary` | gris Gruvbox | `#504945` | `#d5c4a1` |
| `--color-accent`, `focus-outline` | `--k-accent` | `#427b58` | `#8ec07c` |
| `--color-success` | `--k-ok` | `#79740e` | `#b8bb26` |
| `--color-warning` | `--k-pending` | `#b57614` | `#fabd2f` |
| `--color-error` | `--k-risk` | `#9d0006` | `#fb4934` |
| `--color-info` | `--k-accent` (sin azules) | `#427b58` | `#8ec07c` |

Tipografía: Bricolage Grotesque (cuerpo y titulares, 800 en titulares), JetBrains Mono (código y cifras).

## Reglas de uso
- **Un solo acento** (aqua). Los colores de "hue" del tema neutral (blue, purple, pink…) **no se usan**.
- **Contraste**: el aqua claro da 4,4:1 sobre `#fbf1c7` (bajo AA en texto chico). Úsalo en botones (texto `on-accent` sobre aqua), íconos y texto ≥ 18 px o ≥ 14 px bold. Lo mismo vale para `text-warning` en claro: los estados van como etiqueta o badge con ícono, no como texto corrido chico.
- **Estados** siempre con ícono + texto: "✓ Cuadrado", "Pendiente", "En riesgo".
- **Cifras**: `className="k-num"` o `<Text hasTabularNumbers>` para montos, RUT, folios, referencias y cuentas.
- **Logo**: SVG de `apps/web/public/brand/`, con `<picture>` para alternar claro/oscuro; < 32 px solo `icon`. Nunca el logo como texto. En texto corrido: **kuadrAI**.
- **Movimiento**: 150–250 ms; `prefers-reduced-motion` ya está respetado globalmente.
- Antes de cada push de UI: `pnpm exec astryx doctor --built .` desde `apps/web`.

## Evidencia
- `docs/evidence/T-07-portada-claro.jpg` y `docs/evidence/T-07-portada-oscuro.jpg`.
