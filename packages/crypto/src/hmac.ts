import { createHmac, timingSafeEqual } from "node:crypto";

/** HMAC-SHA256 en hex. Se usa para guardar tokens de un solo uso y verificar firmas. */
export function hmacHex(secret: string, data: string): string {
  return createHmac("sha256", secret).update(data).digest("hex");
}

/** Comparación en tiempo constante de dos firmas hex. */
export function firmasIguales(a: string, b: string): boolean {
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}
