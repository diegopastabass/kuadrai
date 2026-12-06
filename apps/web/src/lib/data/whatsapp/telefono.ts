/**
 * Teléfonos del canal WhatsApp (T-45). Puro, sin `server-only`, pero el blind
 * index necesita el pepper, que solo existe en el servidor.
 *
 * Normalización: solo dígitos E.164 sin "+" (`56912345678`), la MISMA que usa el
 * seed (`indiceTelefono` de `@kuadrai/seed`), para que los índices calcen.
 */
import { blindIndex } from "@kuadrai/crypto";

/** Dominio propio del blind index de teléfonos (no choca con `rut:v1:` ni `cuenta:v1:`). */
export const DOMINIO_INDICE_TELEFONO = "tel:v1:";

/**
 * Celular chileno a dígitos E.164 (`569XXXXXXXX`). Acepta "+56 9 1234 5678",
 * "56912345678" o "912345678". Devuelve `null` si no es un celular chileno.
 */
export function normalizarCelularChile(entrada: unknown): string | null {
  if (typeof entrada !== "string" || entrada.length > 30) return null;
  if (!/^[+\d\s().-]+$/.test(entrada)) return null;
  let d = entrada.replace(/\D/g, "");
  if (/^9\d{8}$/.test(d)) d = `56${d}`;
  return /^569\d{8}$/.test(d) ? d : null;
}

/** Dígitos de un número ya normalizado (de un webhook) a índice ciego. */
export function indiceTelefono(digitos: string, pepper: string): string {
  return blindIndex(`${DOMINIO_INDICE_TELEFONO}${digitos.replace(/\D/g, "")}`, pepper);
}

/** "+56 9 •••• 5678". Nunca el número completo. */
export function enmascararTelefono(digitos: string): string {
  const d = digitos.replace(/\D/g, "");
  const ult4 = d.slice(-4).padStart(4, "•");
  return d.startsWith("569") ? `+56 9 •••• ${ult4}` : `+•• •••• ${ult4}`;
}

/** Forma sellada del número: "+" + dígitos (igual que el seed). */
export const telefonoParaSellar = (digitos: string) => `+${digitos}`;
/** Inverso de `telefonoParaSellar`. */
export const digitosDeSellado = (sellado: string) => sellado.replace(/\D/g, "");
