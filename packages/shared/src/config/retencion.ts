/**
 * Retención de boletas de honorarios por año (Ley 21.133), en puntos básicos.
 * Fuente: https://www.sii.cl/destacados/boletas_honorarios/aumento_gradual.html
 * (ver docs/tributario-cl.md). Desde 2028 se mantiene en 17 %.
 */
export const RETENCION_HONORARIOS_BP: Readonly<Record<number, number>> = {
  2019: 1000,
  2020: 1075,
  2021: 1150,
  2022: 1225,
  2023: 1300,
  2024: 1375,
  2025: 1450,
  2026: 1525,
  2027: 1600,
  2028: 1700,
};
export const FUENTE_RETENCION = "Ley 21.133 · sii.cl/destacados/boletas_honorarios/aumento_gradual.html";

/** Tasa en bp según el año de la fecha de emisión ("YYYY-MM-DD"). */
export function tasaRetencionBp(fechaEmision: string): number {
  const anio = Number(fechaEmision.slice(0, 4));
  if (!Number.isInteger(anio) || anio < 2019) throw new Error("Año fuera de la tabla de retención");
  return RETENCION_HONORARIOS_BP[Math.min(anio, 2028)] as number;
}

/**
 * Bruto → retención y líquido en pesos enteros. La retención se redondea al peso
 * (ejemplo SII: 100.000 → 15.250 → 84.750).
 */
export function calcularRetencion(bruto: number, tasaBp: number): { bruto: number; retencion: number; liquido: number } {
  if (!Number.isSafeInteger(bruto) || bruto < 0) throw new Error("El bruto debe ser un entero CLP no negativo");
  const retencion = Math.round((bruto * tasaBp) / 10000);
  return { bruto, retencion, liquido: bruto - retencion };
}
