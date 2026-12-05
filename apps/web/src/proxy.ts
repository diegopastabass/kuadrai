/**
 * Proxy (ex middleware, Next 16): chequeo optimista de sesión. Si la ruta es de
 * la app protegida y no hay cookie de sesión, redirige a /login?next=…
 * La verificación criptográfica completa la hace el layout de `(app)` en el
 * servidor. La CSP con nonce la agrega el líder en una tarea posterior.
 */
import { NextResponse, type NextRequest } from "next/server";
import { COOKIE_SESION, decidirProxy } from "@/lib/auth/politica";

export function proxy(request: NextRequest) {
  const decision = decidirProxy({
    pathname: request.nextUrl.pathname,
    search: request.nextUrl.search,
    tieneCookie: Boolean(request.cookies.get(COOKIE_SESION)?.value),
  });
  if (decision.tipo === "redirigir") {
    return NextResponse.redirect(new URL(decision.destino, request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    // Todo menos API, internos de Next, la carpeta de marca y archivos estáticos.
    "/((?!api/|_next/static|_next/image|brand/|favicon\.ico|robots\.txt|sitemap\.xml|.*\.(?:svg|png|jpe?g|gif|webp|avif|ico|css|js|map|txt|woff2?)$).*)",
  ],
};
