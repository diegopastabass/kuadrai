/**
 * Formato de RUT mientras se escribe (cliente): "123456789" → "12.345.678-9".
 * Solo presentación; la validación que manda es módulo 11 en el servidor.
 */
const MAX_CARACTERES = 9; // 8 dígitos de cuerpo + DV

export function formatearRutEnEscritura(entrada: string): string {
  const limpio = entrada
    .toUpperCase()
    .replace(/[^0-9K]/g, "")
    // La K solo puede ser el dígito verificador (último carácter).
    .replace(/K(?=.)/g, "")
    .slice(0, MAX_CARACTERES);
  if (limpio.length <= 1) return limpio;
  const cuerpo = limpio.slice(0, -1).replace(/^0+(?=\d)/, "");
  const dv = limpio.slice(-1);
  return `${cuerpo.replace(/\B(?=(\d{3})+(?!\d))/g, ".")}-${dv}`;
}
