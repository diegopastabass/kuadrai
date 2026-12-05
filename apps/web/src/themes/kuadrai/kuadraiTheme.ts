/**
 * Tema de marca kuadrAI sobre Astryx (ADR-0006).
 * Fuente de verdad de la paleta: brand/tokens.css + skill marca-kuadrai.
 * Cada token es [claro, oscuro]: claro = Gruvbox faded, oscuro = Gruvbox bright.
 * Solo colores Gruvbox; un único acento (aqua); sin azules, morados ni degradados.
 * Después de editar: `pnpm exec astryx theme build src/themes/kuadrai/kuadraiTheme.ts`.
 */
import { defineTheme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral/built";

// brand/tokens.css
const BG = ["#fbf1c7", "#282828"] as const; // --k-bg
/** Texto sobre acento/info/error: light0_hard en claro (4,53:1 sobre aqua) y dark0_hard en oscuro (WCAG AA). */
const ON_SOLID = ["#f9f5d7", "#1d2021"] as const;
const FG = ["#3c3836", "#ebdbb2"] as const; // --k-fg
const ACCENT = ["#427b58", "#8ec07c"] as const; // --k-accent (aqua)
const OK = ["#79740e", "#b8bb26"] as const; // --k-ok (cuadrado ✓)
const PENDING = ["#b57614", "#fabd2f"] as const; // --k-pending
const RISK = ["#9d0006", "#fb4934"] as const; // --k-risk
// Grises Gruvbox permitidos por la skill (light1–3 / dark1–3)
const SURFACE_2 = ["#ebdbb2", "#3c3836"] as const;
const BORDER = ["#d5c4a1", "#504945"] as const;
const BORDER_STRONG = ["#bdae93", "#665c54"] as const;
const TEXT_2 = ["#504945", "#d5c4a1"] as const;

const t = (pair: readonly [string, string]): [string, string] => [pair[0], pair[1]];
const alpha = (pair: readonly [string, string], a: string): [string, string] => [`${pair[0]}${a}`, `${pair[1]}${a}`];

const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

export const kuadraiTheme = defineTheme({
  name: "kuadrai",
  extends: neutralTheme,
  typography: {
    scale: { base: 15, ratio: 1.2 },
    body: { family: "Bricolage Grotesque", fallbacks: SANS },
    heading: { family: "Bricolage Grotesque", fallbacks: SANS, weights: { 1: "bold", 2: "bold", 3: "bold", 4: "bold" } },
    // Montos, RUT, folios y cuentas: JetBrains Mono con tabular-nums (ver docs/design-system.md).
    code: { family: "JetBrains Mono", fallbacks: "ui-monospace, Consolas, monospace" },
  },
  tokens: {
    // Superficies
    "--color-background-body": t(BG),
    "--color-background-surface": t(BG),
    "--color-background-popover": [BG[0], SURFACE_2[1]],
    "--color-background-card": t(SURFACE_2),
    "--color-background-muted": t(SURFACE_2),
    "--color-border": t(BORDER),
    "--color-border-control": t(BORDER_STRONG),
    "--color-border-emphasized": t(BORDER_STRONG),
    // Texto (cuerpo SIEMPRE en --k-fg; el aqua claro no da AA en texto chico)
    "--color-text-primary": t(FG),
    "--color-text-secondary": t(TEXT_2),
    "--color-text-disabled": t(BORDER_STRONG),
    "--color-icon-primary": t(FG),
    "--color-icon-secondary": t(TEXT_2),
    // Acento único: aqua
    "--color-accent": t(ACCENT),
    "--color-accent-muted": alpha(ACCENT, "26"),
    "--color-on-accent": t(ON_SOLID),
    "--color-text-accent": t(ACCENT),
    "--color-icon-accent": t(ACCENT),
    "--focus-outline-color": t(ACCENT),
    // Estados (siempre con ícono o etiqueta)
    "--color-success": t(OK),
    "--color-success-muted": alpha(OK, "26"),
    "--color-on-success": t(BG),
    "--color-on-success-muted": t(FG),
    "--color-text-success": t(OK),
    "--color-warning": t(PENDING),
    "--color-warning-muted": alpha(PENDING, "26"),
    "--color-on-warning": ["#282828", "#282828"],
    "--color-on-warning-muted": t(FG),
    "--color-text-warning": t(PENDING),
    "--color-error": t(RISK),
    "--color-error-muted": alpha(RISK, "26"),
    "--color-on-error": t(ON_SOLID),
    "--color-on-error-muted": t(FG),
    "--color-text-error": t(RISK),
    // Sin azules: "info" usa el aqua de la marca
    "--color-info": t(ACCENT),
    "--color-info-muted": alpha(ACCENT, "26"),
    "--color-on-info": t(ON_SOLID),
    "--color-on-info-muted": t(FG),
    "--color-text-info": t(ACCENT),
  },
});
