"use client";

import type { ReactNode } from "react";
import { Theme } from "@astryxdesign/core/theme";
import { kuadraiTheme } from "../../themes/kuadrai/kuadrai";

/**
 * Franja oscura (cifras y pie): el mismo tema kuadrAI en modo oscuro, anidado.
 * Así todos los tokens y componentes de Astryx de adentro usan sus valores
 * oscuros (Gruvbox dark), también cuando la página está en claro.
 */
export function BandaOscura({ children }: { children: ReactNode }) {
  return (
    <Theme theme={kuadraiTheme} mode="dark">
      {children}
    </Theme>
  );
}

/**
 * Panel claro dentro de una franja oscura (logos de sponsors del pie): el tema
 * kuadrAI en modo claro, para que los logos, hechos para fondo claro, se lean.
 */
export function BandaClara({ children }: { children: ReactNode }) {
  return (
    <Theme theme={kuadraiTheme} mode="light">
      {children}
    </Theme>
  );
}
