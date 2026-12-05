import { createHmac } from "node:crypto";
import { esRutValido, normalizarRut } from "@kuadrai/shared";

const LARGO_MIN_PEPPER = 32;

/**
 * Blind index: HMAC-SHA256(pepper, valor) en hex (64 caracteres, calza con `BlindIndexSchema`).
 * Permite buscar por igualdad sin descifrar.
 *
 * El pepper es un secreto de al menos 32 bytes, DISTINTO del pepper de tokens (`hmacHex`),
 * y vive en Secret Manager (en emuladores/tests se usa uno de prueba no secreto).
 */
export function blindIndex(valor: string, pepper: string | Uint8Array): string {
  const clave = typeof pepper === "string" ? Buffer.from(pepper, "utf8") : pepper;
  if (clave.length < LARGO_MIN_PEPPER) throw new Error("El pepper debe tener al menos 32 bytes");
  return createHmac("sha256", clave).update(valor, "utf8").digest("hex");
}

/**
 * Blind index de un RUT: lo valida (módulo 11), lo normaliza a "12345678-5" y separa el dominio
 * con el prefijo `rut:v1:` para que no choque con índices de otros tipos de dato.
 */
export function blindIndexRut(rut: string, pepper: string | Uint8Array): string {
  const normalizado = esRutValido(rut) ? normalizarRut(rut) : null;
  if (!normalizado) throw new Error("RUT inválido");
  return blindIndex(`rut:v1:${normalizado}`, pepper);
}
