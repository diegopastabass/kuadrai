import { calcularDv } from "@kuadrai/shared";
import type { Prng } from "./prng";

/**
 * Rangos de cuerpos de RUT para datos 100 % sintéticos. Están por sobre los
 * números que hoy asignan el Registro Civil (personas) y el SII (empresas), así
 * que son claramente ficticios aunque pasen el módulo 11.
 */
export const RANGO_RUT_PERSONA = { min: 33_000_000, max: 33_999_999 } as const;
export const RANGO_RUT_EMPRESA = { min: 99_000_000, max: 99_999_999 } as const;

export interface RutSintetico {
  cuerpo: number;
  dv: string;
  /** Normalizado "33123456-7" (formato de RutSchema). */
  normalizado: string;
  /** Con puntos "33.123.456-7" (como aparece en glosas y documentos). */
  conPuntos: string;
}

export function construirRut(cuerpo: number): RutSintetico {
  const dv = calcularDv(cuerpo);
  const conPuntos = `${String(cuerpo).replace(/\B(?=(\d{3})+(?!\d))/g, ".")}-${dv}`;
  return { cuerpo, dv, normalizado: `${cuerpo}-${dv}`, conPuntos };
}

/** Generador que nunca repite un RUT dentro de la misma corrida. */
export function crearGeneradorRut(prng: Prng) {
  const usados = new Set<number>();
  const generar = (rango: { min: number; max: number }): RutSintetico => {
    for (;;) {
      const cuerpo = prng.entero(rango.min, rango.max);
      if (!usados.has(cuerpo)) {
        usados.add(cuerpo);
        return construirRut(cuerpo);
      }
    }
  };
  return {
    persona: () => generar(RANGO_RUT_PERSONA),
    empresa: () => generar(RANGO_RUT_EMPRESA),
  };
}

export function esRutSintetico(cuerpo: number): boolean {
  return (
    (cuerpo >= RANGO_RUT_PERSONA.min && cuerpo <= RANGO_RUT_PERSONA.max) ||
    (cuerpo >= RANGO_RUT_EMPRESA.min && cuerpo <= RANGO_RUT_EMPRESA.max)
  );
}
