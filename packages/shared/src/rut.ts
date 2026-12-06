/**
 * Validación de RUT chileno con dígito verificador (módulo 11).
 * Fuente del algoritmo: SII — https://www.sii.cl (cálculo del dígito verificador).
 */
export function calcularDv(cuerpo: number): string {
  let suma = 0;
  let factor = 2;
  for (let n = cuerpo; n > 0; n = Math.floor(n / 10)) {
    suma += (n % 10) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const resto = 11 - (suma % 11);
  if (resto === 11) return "0";
  if (resto === 10) return "K";
  return String(resto);
}

/** Normaliza "12.345.678-5" → "12345678-5". Devuelve null si el formato no es válido. */
export function normalizarRut(input: string): string | null {
  const limpio = input.replace(/[.\s]/g, "").toUpperCase();
  const m = /^(\d{1,8})-?([\dK])$/.exec(limpio);
  if (!m) return null;
  return `${Number(m[1])}-${m[2]}`;
}

export function esRutValido(input: string): boolean {
  const rut = normalizarRut(input);
  if (!rut) return false;
  const [cuerpo, dv] = rut.split("-") as [string, string];
  // "0-0" pasa el módulo 11 pero no es un RUT (T-46): el cuerpo debe ser positivo.
  if (Number(cuerpo) <= 0) return false;
  return calcularDv(Number(cuerpo)) === dv;
}
