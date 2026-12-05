import { siguienteHabil } from "./feriados";

/**
 * Plazos tributarios (tabla configurable). Fuente:
 * https://www.sii.cl/preguntas_frecuentes/impuestos_mensuales/001_130_1060.htm
 * F29: día 12 del mes siguiente; día 20 si declara y paga por internet siendo
 * facturador electrónico o emisor de BHE. Si cae en inhábil, el hábil siguiente.
 */
export const PLAZOS = {
  f29DiaGeneral: 12,
  f29DiaElectronico: 20,
  rentaF22: { desde: "04-01", hasta: "04-30" },
} as const;
export const FUENTE_PLAZOS = "sii.cl/preguntas_frecuentes/impuestos_mensuales/001_130_1060.htm";

/** Vencimiento del F29 del período "YYYY-MM" (se declara el mes siguiente). */
export function vencimientoF29(periodo: string, electronico = true): string {
  const [y, m] = periodo.split("-").map(Number) as [number, number];
  const sig = new Date(Date.UTC(y, m, 1));
  const dia = electronico ? PLAZOS.f29DiaElectronico : PLAZOS.f29DiaGeneral;
  const base = `${sig.getUTCFullYear()}-${String(sig.getUTCMonth() + 1).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
  return siguienteHabil(base);
}
