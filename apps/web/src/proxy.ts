/**
 * Proxy (ex middleware, Next 16): chequeo optimista de sesión. Si la ruta es de
 * la app protegida y no hay cookie de sesión, redirige a /login?next=…
 * No es frontera de seguridad: la verificación criptográfica la hace
 * `requerirSesion()` (DAL) en cada página, route handler y Server Action.
 * Además deja la ruta pedida en `HEADER_RUTA` (sobrescribiendo lo que mande el
 * cliente) para que el servidor pueda redirigir con `next` si la cookie es
 * inválida. La CSP con nonce la agrega el líder en una tarea posterior.
 */
import { NextResponse, type NextRequest } from "next/server";
import { COOKIE_SESION, HEADER_RUTA, decidirProxy } from "@/lib/auth/politica";

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const decision = decidirProxy({
    pathname,
    search,
    tieneCookie: Boolean(request.cookies.get(COOKIE_SESION)?.value),
  });
  if (decision.tipo === "redirigir") {
    return NextResponse.redirect(new URL(decision.destino, request.url));
  }
  const cabeceras = new Headers(request.headers);
  cabeceras.set(HEADER_RUTA, `${pathname}${search}`);
  return NextResponse.next({ request: { headers: cabeceras } });
}

export const config = {
  matcher: [
    // Todo menos API, internos de Next, la carpeta de marca y archivos estáticos.
    "/((?!api/|_next/static|_next/image|brand/|favicon\.ico|robots\.txt|sitemap\.xml|.*\.(?:svg|png|jpe?g|gif|webp|avif|ico|css|js|map|txt|woff2?)$).*)",
  ],
};
