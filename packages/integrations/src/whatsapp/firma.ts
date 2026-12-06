import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Firma de webhooks de Meta: `X-Hub-Signature-256: sha256=<hex>` con
 * HMAC-SHA256(app secret, cuerpo CRUDO). Se verifica sobre los bytes tal como
 * llegaron, antes de parsear el JSON.
 */
export const PREFIJO_FIRMA = "sha256=";
const FIRMA = /^sha256=([0-9a-f]{64})$/;

export function firmarCuerpoWhatsApp(secreto: string, cuerpoCrudo: string): string {
  return `${PREFIJO_FIRMA}${createHmac("sha256", secreto).update(cuerpoCrudo, "utf8").digest("hex")}`;
}

/** Comparación en tiempo constante. Falso si falta la firma, el secreto o el formato no es `sha256=<64 hex>`. */
export function verificarFirmaWhatsApp(secreto: string, cuerpoCrudo: string, firma: string | null | undefined): boolean {
  if (!secreto || typeof firma !== "string") return false;
  const m = FIRMA.exec(firma.trim().toLowerCase());
  if (!m) return false;
  const esperada = createHmac("sha256", secreto).update(cuerpoCrudo, "utf8").digest();
  return timingSafeEqual(esperada, Buffer.from(m[1]!, "hex"));
}
