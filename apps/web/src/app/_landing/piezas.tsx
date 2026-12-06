import type { ReactNode } from "react";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import estilos from "./landing.module.css";

/** Ancho máximo del contenido de la landing. */
export const ANCHO_LANDING = 1200;

/** Ruta de ingreso. Cuando exista el registro (carril B), "Crear cuenta" apuntará allá. */
export const RUTA_INGRESO = "/login";

/** Etiqueta superior en monoespaciada (la "columna" del libro contable). */
export function Etiqueta({ children }: { children: string }) {
  return (
    <Text type="label" color="secondary" className="k-num uppercase tracking-widest">
      {children}
    </Text>
  );
}

/** Palabra destacada en JetBrains Mono itálica aqua, como el "AI" del logo. */
export function Enfasis({ children }: { children: string }) {
  return <em className={estilos.enfasis}>{children}</em>;
}

const CLASE_TAMANO = { hero: estilos.titularHero, seccion: estilos.titularSeccion, cierre: estilos.titularCierre } as const;

/** Titular de la landing con escala fluida (clamp). */
export function Titular({
  nivel,
  tamano = "seccion",
  id,
  centrado = false,
  className,
  children,
}: {
  nivel: 1 | 2;
  tamano?: keyof typeof CLASE_TAMANO;
  id?: string;
  centrado?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Heading
      level={nivel}
      id={id}
      textWrap="balance"
      justify={centrado ? "center" : "start"}
      className={[CLASE_TAMANO[tamano], tamano === "hero" ? "" : estilos.revelar, className].filter(Boolean).join(" ")}
    >
      {children}
    </Heading>
  );
}

/** Sección de la landing: ancho acotado, centrada, con su ancla. */
export function Seccion({
  id,
  etiquetaId,
  ariaLabel,
  children,
  className,
}: {
  id?: string;
  etiquetaId?: string;
  ariaLabel?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Stack
      as="section"
      id={id}
      aria-labelledby={etiquetaId}
      aria-label={ariaLabel}
      hAlign="center"
      paddingInline={6}
      className={["py-20 md:py-28 scroll-mt-16", className].filter(Boolean).join(" ")}
    >
      <Stack gap={10} width="100%" maxWidth={ANCHO_LANDING}>
        {children}
      </Stack>
    </Stack>
  );
}
