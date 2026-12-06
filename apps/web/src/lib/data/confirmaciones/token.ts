/**
 * Token de un solo uso del link de confirmación (`/confirmar/<token>`).
 *
 * - 32 bytes aleatorios de `crypto.randomBytes`, en base64url (43 caracteres).
 * - En Firestore solo se guarda su HMAC-SHA256 (hex) con el pepper de tokens
 *   (`pepperTokens`): quien lea la base no puede reconstruir el link.
 * - Para el límite de frecuencia se deriva OTRA clave (`claveLimiteToken`) con un
 *   prefijo distinto: el id del contador no delata el hash de búsqueda.
 *
 * El token nunca se loguea ni se guarda en claro. Puro: el pepper se inyecta.
 */
import { randomBytes } from "node:crypto";
import { firmasIguales, hmacHex } from "@kuadrai/crypto";
import { RE_TOKEN } from "./esquemas";

export const BYTES_TOKEN = 32;
/** Vigencia del link: 7 días. */
export const VIGENCIA_TOKEN_MS = 7 * 24 * 60 * 60 * 1000;

export { RE_TOKEN };

export function generarToken(): string {
  return randomBytes(BYTES_TOKEN).toString("base64url");
}

export function esTokenBienFormado(token: unknown): token is string {
  return typeof token === "string" && RE_TOKEN.test(token);
}

/** HMAC-SHA256 hex del token: lo único que se guarda en `confirmations.tokenHash`. */
export function hashToken(token: string, pepper: string): string {
  return hmacHex(pepper, `confirmacion:v1:${token}`);
}

/** Compara en tiempo constante el hash guardado con el del token recibido. */
export function tokenCalza(token: string, tokenHash: string, pepper: string): boolean {
  return firmasIguales(hashToken(token, pepper), tokenHash);
}

/** Clave del contador de intentos por token (no es el hash de búsqueda). */
export function claveLimiteToken(token: string, pepper: string): string {
  return hmacHex(pepper, `limite:token:${token}`).slice(0, 40);
}

/** Clave del contador por IP: la IP nunca se guarda en claro. */
export function claveLimiteIp(ip: string, pepper: string): string {
  return hmacHex(pepper, `limite:ip:${ip}`).slice(0, 40);
}

/** Ruta relativa del link que comparte el freelancer. */
export function rutaConfirmacion(token: string): string {
  return `/confirmar/${token}`;
}
