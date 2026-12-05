import { createHmac, timingSafeEqual } from "node:crypto";

const FIRMA_HEX = /^[0-9a-f]{64}$/i;

/** HMAC-SHA256 en hex. Se usa para guardar tokens de un solo uso y verificar firmas. */
export function hmacHex(secret: string, data: string): string {
  return createHmac("sha256", secret).update(data).digest("hex");
}

/**
 * Comparación en tiempo constante de dos firmas HMAC-SHA256 en hex (64 caracteres).
 * Si alguna no tiene ese formato devuelve `false` (vacías, no hex o con basura al final).
 */
export function firmasIguales(a: string, b: string): boolean {
  if (!FIRMA_HEX.test(a) || !FIRMA_HEX.test(b)) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}
