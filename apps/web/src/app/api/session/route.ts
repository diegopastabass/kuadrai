/**
 * POST   /api/session → canjea un ID token por la session cookie (204 o 401).
 * DELETE /api/session → revoca los refresh tokens y borra la cookie (204).
 * Ambos exigen mismo origen (header `Origin`) contra CSRF. Respuestas
 * genéricas: no se filtran errores internos ni se loguean tokens.
 */
import { NextResponse, type NextRequest } from "next/server";
import { COOKIE_SESION, esMismoOrigen, parsearCuerpoSesion } from "@/lib/auth/politica";
import { cerrarSesion, crearCookieSesion, opcionesCookie, opcionesCookieBorrado } from "@/lib/auth/session";

const SIN_CACHE = { "Cache-Control": "no-store" };

function hostDe(request: NextRequest): string | null {
  return request.headers.get("x-forwarded-host") ?? request.headers.get("host");
}

function mismoOrigen(request: NextRequest): boolean {
  return esMismoOrigen(request.headers.get("origin"), hostDe(request));
}

function noAutorizado(): NextResponse {
  return NextResponse.json({ error: "No autorizado" }, { status: 401, headers: SIN_CACHE });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!mismoOrigen(request)) return noAutorizado();

  let cuerpo: unknown;
  try {
    cuerpo = await request.json();
  } catch {
    return noAutorizado();
  }
  const entrada = parsearCuerpoSesion(cuerpo);
  if (!entrada) return noAutorizado();

  const cookie = await crearCookieSesion(entrada.idToken);
  if (!cookie) return noAutorizado();

  const respuesta = new NextResponse(null, { status: 204, headers: SIN_CACHE });
  respuesta.cookies.set(COOKIE_SESION, cookie, opcionesCookie());
  return respuesta;
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  if (!mismoOrigen(request)) return noAutorizado();

  await cerrarSesion();
  const respuesta = new NextResponse(null, { status: 204, headers: SIN_CACHE });
  respuesta.cookies.set(COOKIE_SESION, "", opcionesCookieBorrado());
  return respuesta;
}
