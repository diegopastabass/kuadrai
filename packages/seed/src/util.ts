import { clp, type Clp } from "@kuadrai/shared";

export const DIA_MS = 86_400_000;

const fmtFecha = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Santiago",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Fecha calendario "YYYY-MM-DD" en America/Santiago. */
export function fechaSantiago(ms: number): string {
  return fmtFecha.format(new Date(ms));
}

/** Lunes a viernes (los feriados no se modelan en el seed). */
export function esDiaHabil(fecha: string): boolean {
  const dow = new Date(`${fecha}T12:00:00Z`).getUTCDay();
  return dow !== 0 && dow !== 6;
}

/**
 * Tasa de retención de honorarios en puntos básicos por año (Ley 21.133).
 * Fuente: https://www.sii.cl/destacados/boletas_honorarios/aumento_gradual.html
 */
export const RETENCION_HONORARIOS_BP: Readonly<Record<number, number>> = {
  2024: 1375,
  2025: 1450,
  2026: 1525,
  2027: 1600,
  2028: 1700,
};

export function tasaRetencionBp(fecha: string): number {
  const anio = Number(fecha.slice(0, 4));
  if (anio >= 2028) return 1700;
  const bp = RETENCION_HONORARIOS_BP[anio];
  if (bp === undefined) throw new RangeError(`Sin tasa de retención para ${anio}`);
  return bp;
}

/** retencion = round(bruto × bp / 10000); liquido = bruto − retencion. */
export function calcularRetencion(bruto: number, bp: number): { bruto: Clp; retencion: Clp; liquido: Clp } {
  const retencion = Math.round((bruto * bp) / 10_000);
  return { bruto: clp(bruto), retencion: clp(retencion), liquido: clp(bruto - retencion) };
}

/** IVA 19 % redondeado a peso entero sobre un neto entero. */
export function ivaDe(neto: number): Clp {
  return clp(Math.round((neto * 19) / 100));
}

/** Desglose de una boleta con IVA incluido. */
export function desgloseDesdeTotal(total: number): { neto: Clp; iva: Clp; total: Clp } {
  const neto = Math.round((total * 100) / 119);
  return { neto: clp(neto), iva: clp(total - neto), total: clp(total) };
}

/** Monto de un servicio: cantidad × tarifa redondeado a peso entero. */
export function montoServicio(cantidad: number, tarifa: number): Clp {
  return clp(Math.round(cantidad * tarifa));
}

/** true si la cadena de dígitos pasa el algoritmo de Luhn (dígito verificador de tarjetas). */
export function pasaLuhn(digitos: string): boolean {
  if (!/^\d{2,}$/.test(digitos)) return false;
  let suma = 0;
  for (let i = 0; i < digitos.length; i++) {
    let d = Number(digitos[digitos.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    suma += d;
  }
  return suma % 10 === 0;
}

/**
 * Número de tarjeta SINTÉTICO que falla Luhn a propósito: `prefijo + cuerpo`
 * con el dígito verificador forzado a uno incorrecto. Nunca puede ser una
 * tarjeta real ni pasar la validación de un comercio.
 */
export function panSinteticoInvalido(prefijoYCuerpo: string): string {
  if (!/^\d{12,18}$/.test(prefijoYCuerpo)) throw new RangeError("PAN sintético: 12 a 18 dígitos sin verificador");
  for (let dv = 0; dv <= 9; dv++) {
    if (pasaLuhn(`${prefijoYCuerpo}${dv}`)) return `${prefijoYCuerpo}${(dv + 1) % 10}`;
  }
  throw new Error("inalcanzable: siempre hay un dígito verificador válido");
}
