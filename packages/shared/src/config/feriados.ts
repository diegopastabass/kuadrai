/**
 * Feriados legales de Chile (tabla configurable).
 * [NO VERIFICADO EN FUENTE OFICIAL] fuente secundaria https://www.feriados.cl;
 * confirmar con BCN / Diario Oficial (docs/tributario-cl.md).
 */
export const FERIADOS_CL: ReadonlySet<string> = new Set([
  // 2026
  "2026-01-01", "2026-04-03", "2026-04-04", "2026-05-01", "2026-05-21", "2026-06-21", "2026-06-29", "2026-07-16",
  "2026-08-15", "2026-09-18", "2026-09-19", "2026-10-12", "2026-10-31", "2026-11-01", "2026-12-08", "2026-12-25",
  // 2027
  "2027-01-01", "2027-03-26", "2027-03-27", "2027-05-01", "2027-05-21", "2027-06-21", "2027-06-28", "2027-07-16",
  "2027-08-15", "2027-09-17", "2027-09-18", "2027-09-19", "2027-10-11", "2027-10-31", "2027-11-01", "2027-12-08",
  "2027-12-25",
]);
export const FUENTE_FERIADOS = "feriados.cl (secundaria, pendiente confirmar con BCN)";

/** Día de la semana 0=domingo … 6=sábado para una fecha "YYYY-MM-DD" (calendario, sin zona). */
function diaSemana(fecha: string): number {
  const [y, m, d] = fecha.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function esFeriado(fecha: string): boolean {
  return FERIADOS_CL.has(fecha);
}

/** Hábil = lunes a viernes y no feriado. */
export function esDiaHabil(fecha: string): boolean {
  const dow = diaSemana(fecha);
  return dow !== 0 && dow !== 6 && !esFeriado(fecha);
}

/** Suma `n` días calendario a una fecha "YYYY-MM-DD". */
export function sumarDias(fecha: string, n: number): string {
  const [y, m, d] = fecha.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Si la fecha es inhábil, el siguiente día hábil (regla de vencimientos del SII). */
export function siguienteHabil(fecha: string): string {
  let f = fecha;
  while (!esDiaHabil(f)) f = sumarDias(f, 1);
  return f;
}
