const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" });

/** Fecha calendario "YYYY-MM-DD" en America/Santiago para un instante en ms. */
export function fechaEnSantiago(ms: number): string {
  return fmt.format(new Date(ms));
}

/** Valida que "YYYY-MM-DD" sea una fecha real del calendario (rechaza 2026-02-30). */
export function esFechaReal(fecha: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}
