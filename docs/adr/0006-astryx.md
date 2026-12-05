# ADR-0006 — Astryx en vez de shadcn/ui

- Estado: aceptado · 2026-12-05
- Pedido por: `docs/prompt-claude-code.md` §5 y §8 (desvío del documento de stack, que proponía Tailwind + shadcn/ui)

## Contexto
El track premia un diseño fuera de lo común. Astryx (Meta, open source, beta) trae más de 170 componentes accesibles, temas por variables CSS con claro/oscuro, plantillas de página y una CLI pensada para agentes (`build`, `component`, `template`, `doctor`).

## Decisión
- `@astryxdesign/core`, `@astryxdesign/theme-neutral` y `@astryxdesign/cli` **0.7.19 fijados con `-E`** (beta), `@stylexjs/stylex` 0.19.2.
- Receta "Next.js + Tailwind" de su README: Tailwind 4 se mantiene para utilidades respaldadas por tokens, con el orden de capas `@layer reset, theme, base, astryx-base, astryx-theme, components, utilities`.
- Tema de marca **`kuadrai`** que extiende `neutral` con `defineTheme` (no overrides de `:root`, como pide Astryx). Vive en `apps/web/src/themes/kuadrai/` en lugar de `src/styles/kuadrai-theme.css` (lo que sugería el prompt), porque es la estructura que la CLI de Astryx espera para construirlo y verificarlo.
- Fuentes de la marca con `@fontsource` (Bricolage Grotesque 400/600/800, JetBrains Mono 400/600).
- Los `postinstall` de Astryx (solo imprimen un recordatorio) quedan deshabilitados en `pnpm-workspace.yaml`.
- La guía de `astryx init` se fusionó en el `AGENTS.md` raíz; `CLAUDE.md` sigue diciendo solo "Lee y sigue AGENTS.md"; se eliminó el `GEMINI.md` que creó.

## Consecuencias
- `pnpm exec astryx doctor` en verde (14/14) el 2026-12-05.
- Tras cada upgrade de Astryx: `astryx upgrade --apply` y reconstruir el tema.
- Plan B (§8.2.6): si Astryx falla con Next 16 o App Hosting, volver a shadcn/ui con los mismos tokens de marca.
