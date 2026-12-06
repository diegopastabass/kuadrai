import { esRutValido, normalizarRut } from "@kuadrai/shared";
import { sinInvisibles } from "../sii/csv";

/**
 * Glosas de la cartola subida (T-13). Son texto NO CONFIABLE: las escribe el
 * banco o quien transfiere. Aquí solo se limpian, se enmascaran (RUT, cuentas,
 * correos) y se extrae el RUT y el nombre de origen para conciliar. Nunca se
 * interpretan como instrucción.
 */

/** Largo máximo de la glosa guardada (igual que `BankMovementSchema.glosaEnmascarada`). */
export const MAX_GLOSA = 300;
/** Largo máximo del nombre de origen (igual que `BankMovementSchema.nombreOrigen`). */
export const MAX_NOMBRE_ORIGEN = 120;

/** Sin controles, invisibles ni saltos; espacios simples; recortada. */
export function limpiarGlosa(glosa: string): string {
  return sinInvisibles(glosa.replace(/[\u0000-\u001f\u007f]/g, " "))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_GLOSA);
}

/** RUT con o sin puntos, con guion o sin él (cuerpo de 7 a 9 dígitos, con ceros a la izquierda). */
const RE_RUT = /(?<![\dA-Za-z])(0{0,2}\d{1,2}\.\d{3}\.\d{3}|0{0,2}\d{7,8})\s?-\s?([\dkK])(?![\dA-Za-z])/g;
/** Secuencias de 6 o más dígitos (cuentas, tarjetas, teléfonos), aunque traigan guiones o espacios entre grupos. */
// No toca referencias de cobro como "KUA-234567" (letras y guion antes de los dígitos).
const RE_CUENTA = /(?<![\dA-Za-z])(?<![A-Za-z]-)\d(?:[\d\s-]{4,}\d)(?!\d)/g;
const RE_CORREO = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

/** Primer RUT válido (módulo 11) de la glosa, normalizado ("12345678-5"), o null. */
export function extraerRut(glosa: string): string | null {
  for (const m of glosa.matchAll(RE_RUT)) {
    const candidato = `${(m[1] as string).replace(/\./g, "").replace(/^0+/, "")}-${m[2] as string}`;
    if (esRutValido(candidato)) return normalizarRut(candidato);
  }
  return null;
}

/**
 * Glosa para guardar en claro: RUT → "***-dv", cuentas → "****1234", correos →
 * "***@***". La original se guarda solo cifrada.
 */
export function enmascararGlosa(glosa: string): string {
  return limpiarGlosa(glosa)
    .replace(RE_CORREO, "***@***")
    .replace(RE_RUT, (_m, _cuerpo: string, dv: string) => `***-${dv.toUpperCase()}`)
    .replace(RE_CUENTA, (m) => {
      const digitos = m.replace(/\D/g, "");
      return digitos.length >= 6 ? `****${digitos.slice(-4)}` : m;
    })
    .slice(0, MAX_GLOSA);
}

/**
 * Nombre de quien transfiere, si la glosa lo trae ("TRANSF DE ACME SPA",
 * "TRASPASO DE:Luis Valenzuela", "TEF DE M. SOTO"). Mayúsculas, sin tildes, sin
 * números ni RUT. Sirve para las reglas aprendidas (`patronDesdeNombre`).
 */
export function extraerNombreOrigen(glosa: string): string | undefined {
  const limpia = limpiarGlosa(glosa)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase();
  const m = /\b(?:TRANSF(?:ERENCIA)?|TEF|TRASPASO|DEPOSITO|DEP|ABONO|PAGO)\b(?:\s+(?:RECIBIDA|RECIBIDO|ELECTRONICA|DESDE OTRO BANCO|DE TERCEROS))?\s*(?:DE|DESDE)\s*:?\s*(.+)$/.exec(limpia);
  if (!m) return undefined;
  const palabras: string[] = [];
  for (const p of (m[1] as string).split(/\s+/)) {
    // Se corta al llegar a un RUT, cuenta, referencia o número.
    if (/\d/.test(p) || /^(RUT|CTA|CUENTA|REF|N|NRO|ORDEN|OP|\*+.*)$/.test(p)) break;
    const limpio = p.replace(/[^A-Z.&-]/g, "");
    if (limpio) palabras.push(limpio);
  }
  const nombre = palabras.join(" ").replace(/\s+/g, " ").trim().slice(0, MAX_NOMBRE_ORIGEN);
  return nombre.replace(/[^A-Z]/g, "").length >= 3 ? nombre : undefined;
}
