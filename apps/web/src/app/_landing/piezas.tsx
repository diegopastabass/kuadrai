import type { ReactNode } from "react";
import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";

/** Ancho máximo del contenido de la landing. */
export const ANCHO_LANDING = 1200;

/** Etiqueta superior en monoespaciada (la "columna" del libro contable). */
export function Etiqueta({ children }: { children: string }) {
  return (
    <Text type="label" color="accent" className="k-num uppercase tracking-widest">
      {children}
    </Text>
  );
}

/**
 * Titular partido por la barra aqua: "lo que pasa hoy / lo que hace kuadrAI".
 * La barra es decorativa: los lectores de pantalla leen la frase corrida.
 */
export function Titular({
  nivel,
  antes,
  despues,
  tipo = "display-3",
  id,
}: {
  nivel: 1 | 2;
  antes: string;
  despues: string;
  tipo?: "display-1" | "display-2" | "display-3";
  id?: string;
}) {
  return (
    <Heading level={nivel} type={tipo} textWrap="balance" id={id}>
      {antes}{" "}
      <Text as="span" type="inherit" color="accent" aria-hidden>
        /
      </Text>{" "}
      <Text as="span" type="inherit" color="secondary">
        {despues}
      </Text>
    </Heading>
  );
}

/** Sección de la landing: ancho acotado, centrada, con su ancla. */
export function Seccion({ id, etiquetaId, children, className }: { id?: string; etiquetaId?: string; children: ReactNode; className?: string }) {
  return (
    <Stack as="section" id={id} aria-labelledby={etiquetaId} hAlign="center" paddingInline={6} paddingBlock={10} className={className}>
      <Stack gap={10} width="100%" maxWidth={ANCHO_LANDING}>
        {children}
      </Stack>
    </Stack>
  );
}
