import "server-only";

/**
 * Sesión con session cookies de Firebase Auth (design.md, fila "Robo de
 * sesión"): cookie HttpOnly + Secure + SameSite=Lax de 5 días y revocación con
 * `revokeRefreshTokens`. La lógica pura vive en `./politica`.
 * Nunca se loguean tokens ni datos personales; los errores se tragan y se
 * traducen a "sin sesión".
 */
import { cache } from "react";
import { cookies } from "next/headers";
import type { Rol } from "@kuadrai/shared";
import { authAdmin } from "../firebase/admin";
import {
  COOKIE_SESION,
  DURACION_SESION_MS,
  loginReciente,
  opcionesBorrarCookie,
  opcionesCookieSesion,
  rolesDesdeClaims,
  type EntornoCookie,
  type OpcionesCookie,
} from "./politica";

export interface Sesion {
  uid: string;
  roles: Rol[];
}

function entornoCookie(): EntornoCookie {
  return {
    produccion: process.env.NODE_ENV === "production",
    permitirInseguraLocal: process.env.KUADRAI_COOKIE_INSEGURA_LOCAL === "true",
  };
}

export function opcionesCookie(): OpcionesCookie {
  return opcionesCookieSesion(entornoCookie());
}

export function opcionesCookieBorrado(): OpcionesCookie {
  return opcionesBorrarCookie(entornoCookie());
}

/**
 * Canjea un ID token por una session cookie de 5 días. Exige que el login sea
 * de hace menos de 5 minutos y que el token no esté revocado.
 * Devuelve `null` ante cualquier problema (el caller responde 401 genérico).
 */
export async function crearCookieSesion(idToken: string): Promise<string | null> {
  try {
    const auth = authAdmin();
    const decodificado = await auth.verifyIdToken(idToken, true);
    if (!loginReciente(decodificado.auth_time, Date.now())) return null;
    return await auth.createSessionCookie(idToken, { expiresIn: DURACION_SESION_MS });
  } catch {
    return null;
  }
}

/**
 * Lee y verifica la session cookie de la petición actual (con chequeo de
 * revocación). `cache` evita verificar dos veces en el mismo render
 * (layout + página). Devuelve `null` si no hay sesión válida.
 */
export const verificarSesion = cache(async (): Promise<Sesion | null> => {
  const valor = (await cookies()).get(COOKIE_SESION)?.value;
  if (!valor) return null;
  try {
    const claims = await authAdmin().verifySessionCookie(valor, true);
    return { uid: claims.uid, roles: rolesDesdeClaims(claims) };
  } catch {
    return null;
  }
});

/**
 * Revoca los refresh tokens del usuario de la cookie actual (cierra todas sus
 * sesiones). No borra la cookie: eso lo hace el route handler en la respuesta.
 */
export async function cerrarSesion(): Promise<void> {
  const valor = (await cookies()).get(COOKIE_SESION)?.value;
  if (!valor) return;
  try {
    const auth = authAdmin();
    // Sin chequeo de revocación: si ya estaba revocada, igual queremos cerrar.
    const claims = await auth.verifySessionCookie(valor, false);
    await auth.revokeRefreshTokens(claims.sub);
  } catch {
    // Cookie inválida o expirada: no hay nada que revocar.
  }
}
