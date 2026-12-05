"use client";

import { useCallback, useState } from "react";
import { Card } from "@astryxdesign/core/Card";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";

/**
 * Utilidades de Tailwind respaldadas por tokens del tema kuadrAI
 * (`@astryxdesign/core/tailwind-theme.css`). Solo estas: nunca hex sueltos.
 */
export type MuestraColor =
  | "bg-body"
  | "bg-card"
  | "bg-primary"
  | "bg-secondary"
  | "bg-accent-bg"
  | "bg-on-accent"
  | "bg-success"
  | "bg-warning"
  | "bg-error"
  | "bg-border"
  | "bg-border-strong";

export interface SwatchProps {
  /** Nombre humano del color, p. ej. "Fondo". */
  nombre: string;
  /** Utilidad de Tailwind que pinta la muestra con el token. */
  muestra: MuestraColor;
  /** Variable CSS del tema Astryx, p. ej. `--color-background-body`. */
  tokenTema: string;
  /** Variable de marca equivalente en `brand/tokens.css`, si existe. */
  tokenMarca?: string;
  /** Para qué se usa. */
  uso: string;
  /** Contraste mínimo medido y nivel WCAG que cumple. */
  contraste: string;
}

/** Convierte `rgb(r, g, b)` (lo que entrega getComputedStyle) a `#rrggbb`. */
function aHex(color: string): string {
  const partes = color.match(/\d+(\.\d+)?/g);
  if (!partes || partes.length < 3) return color;
  return `#${partes
    .slice(0, 3)
    .map((p) => Math.round(Number(p)).toString(16).padStart(2, "0"))
    .join("")}`;
}

/**
 * Muestra de color que lee el valor real del token en el navegador, así refleja
 * el modo claro u oscuro activo y nunca se desincroniza del tema.
 */
export function Swatch({ nombre, muestra, tokenTema, tokenMarca, uso, contraste }: SwatchProps) {
  const [valor, setValor] = useState<string | null>(null);

  const medir = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const leer = () => setValor(aHex(getComputedStyle(el).backgroundColor));
    leer();
    const esquema = window.matchMedia("(prefers-color-scheme: dark)");
    esquema.addEventListener("change", leer);
    return () => esquema.removeEventListener("change", leer);
  }, []);

  return (
    <Card padding={3}>
      <Stack gap={2}>
        <Stack ref={medir} aria-hidden="true" className={`${muestra} h-16 rounded-md border border-border-strong`} />
        <Text weight="semibold">{nombre}</Text>
        <Stack gap={0.5}>
          <Text type="code">{tokenTema}</Text>
          {tokenMarca ? <Text type="code">{tokenMarca}</Text> : null}
          <Text type="code" hasTabularNumbers color="secondary">
            {valor ? `Valor actual: ${valor}` : "Leyendo valor…"}
          </Text>
        </Stack>
        <Text color="secondary">{uso}</Text>
        <Text type="supporting">Contraste: {contraste}</Text>
      </Stack>
    </Card>
  );
}
