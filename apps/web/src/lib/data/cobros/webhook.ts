/**
 * Lectura del cuerpo del webhook de Payku (pura, sin Next): límite de tamaño,
 * JSON o form-urlencoded, y validación con `WebhookPaykuSchema`. El cuerpo NO es
 * confiable: solo se usa para encontrar el cobro (ver `conciliacion.ts`).
 */
import { WebhookPaykuSchema, type WebhookPayku } from "@kuadrai/shared";

/** El cuerpo documentado son 6 campos cortos: 8 KB sobra. */
export const MAX_BYTES_WEBHOOK = 8 * 1024;

/** Lee el stream cortando apenas pasa el límite (no confía en Content-Length). `null` si se pasa. */
export async function leerTextoLimitado(cuerpo: ReadableStream<Uint8Array> | null, maxBytes = MAX_BYTES_WEBHOOK): Promise<string | null> {
  if (!cuerpo) return "";
  const lector = cuerpo.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await lector.cancel().catch(() => undefined);
      return null;
    }
    partes.push(value);
  }
  const unido = new Uint8Array(total);
  let offset = 0;
  for (const p of partes) {
    unido.set(p, offset);
    offset += p.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(unido);
}

/** Interpreta el cuerpo según Content-Type (JSON por defecto). `null` si es inválido. */
export function parsearCuerpoWebhook(texto: string, contentType: string | null): WebhookPayku | null {
  let crudo: unknown;
  if (contentType?.toLowerCase().includes("application/x-www-form-urlencoded")) {
    crudo = Object.fromEntries(new URLSearchParams(texto));
  } else {
    try {
      crudo = JSON.parse(texto);
    } catch {
      return null;
    }
  }
  if (typeof crudo !== "object" || crudo === null || Array.isArray(crudo)) return null;
  const r = WebhookPaykuSchema.safeParse(crudo);
  return r.success ? r.data : null;
}
