/**
 * Ids de los botones "Confirmar" / "Cancelar" de una propuesta de venta (T-45).
 *
 * Formato: `wa1.<c|x>.<propuestaId>.<token>`. El token (32 bytes aleatorios en
 * base64url) es de UN SOLO USO, está ligado a la propuesta y vence con ella; en
 * Firestore solo se guarda su HMAC con el pepper de tokens y un dominio propio.
 * Un botón con otro formato, otro token o de otra persona no hace nada.
 */
import { randomBytes } from "node:crypto";
import { firmasIguales, hmacHex } from "@kuadrai/crypto";

const RE_BOTON = /^wa1\.([cx])\.([A-Za-z0-9_-]{20})\.([A-Za-z0-9_-]{43})$/;
const DOMINIO = "wa-venta:v1:";

export interface BotonVenta {
  accion: "confirmar" | "cancelar";
  propuestaId: string;
  token: string;
}

export function nuevaPropuesta(): { propuestaId: string; token: string } {
  return { propuestaId: randomBytes(15).toString("base64url"), token: randomBytes(32).toString("base64url") };
}

export function idBotonVenta(accion: BotonVenta["accion"], propuestaId: string, token: string): string {
  return `wa1.${accion === "confirmar" ? "c" : "x"}.${propuestaId}.${token}`;
}

export function parsearBotonVenta(id: unknown): BotonVenta | null {
  if (typeof id !== "string") return null;
  const m = RE_BOTON.exec(id);
  if (!m) return null;
  return { accion: m[1] === "c" ? "confirmar" : "cancelar", propuestaId: m[2]!, token: m[3]! };
}

export function hashTokenVenta(pepper: string, propuestaId: string, token: string): string {
  return hmacHex(pepper, `${DOMINIO}${propuestaId}:${token}`);
}

export function tokenVentaValido(pepper: string, propuestaId: string, token: string, hashGuardado: string): boolean {
  return firmasIguales(hashTokenVenta(pepper, propuestaId, token), hashGuardado);
}
