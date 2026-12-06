/**
 * Lógica pura de sesión (sin Firebase ni Next): nombre y opciones de la cookie,
 * claims → roles, sanitización del parámetro `next`, decisión del proxy,
 * validación del cuerpo de POST /api/session y chequeo de mismo origen.
 * Todo lo de aquí se testea en `politica.test.ts`.
 */
import { RolSchema, type Rol } from "@kuadrai/shared";
import { z } from "zod";

/**
 * Nombre de la cookie de sesión. `__session` es el único nombre que el CDN de
 * Firebase Hosting reenvía al backend; lo usamos también en App Hosting para no
 * depender de la plataforma.
 */
export const COOKIE_SESION = "__session";

/** Duración de la session cookie: 5 días (threat model: expiración corta). */
export const DURACION_SESION_S = 5 * 24 * 60 * 60;
export const DURACION_SESION_MS = DURACION_SESION_S * 1000;

/** El ID token solo se canjea si el login ocurrió hace menos de 5 minutos. */
export const MAX_ANTIGUEDAD_LOGIN_S = 5 * 60;

/** Rutas de la app protegida, grupo `(app)`. Agrega aquí las nuevas. */
export const RUTAS_PROTEGIDAS = ["/dashboard", "/runs", "/approvals", "/documentos", "/cobros", "/honorarios", "/finanzas-abiertas", "/mis-cuentas", "/boletas", "/alertas", "/pagos", "/mandatos", "/conciliacion", "/copiloto", "/ventas", "/fiado", "/cuenta-cobro"] as const;

export const DESTINO_POR_DEFECTO = "/dashboard";
export const RUTA_LOGIN = "/login";

export interface OpcionesCookie {
  httpOnly: true;
  secure: boolean;
  sameSite: "lax";
  path: "/";
  maxAge: number;
}

export interface EntornoCookie {
  /** `process.env.NODE_ENV === "production"`. */
  produccion: boolean;
  /**
   * Escape solo para desarrollo: navegadores que no aceptan cookies `Secure`
   * sobre `http://localhost` (WebKit antiguo). En producción se ignora.
   */
  permitirInseguraLocal?: boolean;
}

/**
 * Opciones de la session cookie. `Secure` va siempre activo, también en
 * desarrollo: Chrome, Edge y Firefox tratan `http://localhost` como contexto
 * seguro y guardan cookies `Secure`. Solo fuera de producción y con el escape
 * explícito se apaga.
 */
export function opcionesCookieSesion(entorno: EntornoCookie): OpcionesCookie {
  return {
    httpOnly: true,
    secure: entorno.produccion || !entorno.permitirInseguraLocal,
    sameSite: "lax",
    path: "/",
    maxAge: DURACION_SESION_S,
  };
}

/** Mismas opciones con `maxAge: 0` para borrar la cookie. */
export function opcionesBorrarCookie(entorno: EntornoCookie): OpcionesCookie {
  return { ...opcionesCookieSesion(entorno), maxAge: 0 };
}

/** ¿El `auth_time` (segundos epoch) es de hace menos de 5 minutos? */
export function loginReciente(authTimeS: unknown, ahoraMs: number): boolean {
  if (typeof authTimeS !== "number" || !Number.isFinite(authTimeS)) return false;
  const edad = ahoraMs / 1000 - authTimeS;
  // Tolera 60 s de desfase de reloj hacia el futuro.
  return edad < MAX_ANTIGUEDAD_LOGIN_S && edad > -60;
}

/**
 * Custom claims → roles válidos. Acepta `roles: string[]` (formato principal)
 * y `rol: string` (compatibilidad). Todo lo que no valide con `RolSchema` se
 * descarta: un rol inválido equivale a no tener rol.
 */
export function rolesDesdeClaims(claims: Record<string, unknown> | null | undefined): Rol[] {
  if (!claims) return [];
  const candidatos: unknown[] = [];
  if (Array.isArray(claims.roles)) candidatos.push(...claims.roles);
  if (typeof claims.rol === "string") candidatos.push(claims.rol);
  const roles = new Set<Rol>();
  for (const c of candidatos) {
    const r = RolSchema.safeParse(c);
    if (r.success) roles.add(r.data);
  }
  return [...roles];
}

const BASE_FICTICIA = "http://kuadrai.invalid";

/**
 * Devuelve una ruta interna segura para redirigir tras el login o `null`.
 * Solo acepta rutas relativas a la raíz ("/algo"); rechaza `//host`, `/\host`,
 * esquemas (`https:`, `javascript:`), barras invertidas y caracteres de control.
 */
export function sanitizarNext(raw: string | null | undefined): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 512) return null;
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  if (raw.includes("\\")) return null;
  if (/[\u0000-\u001f\u007f]/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw, BASE_FICTICIA);
  } catch {
    return null;
  }
  if (url.origin !== BASE_FICTICIA) return null;
  const ruta = `${url.pathname}${url.search}${url.hash}`;
  // Tras normalizar no puede quedar algo que el navegador lea como host.
  if (ruta.startsWith("//")) return null;
  // Volver al login tras loguearse no tiene sentido.
  if (url.pathname === RUTA_LOGIN || url.pathname.startsWith(`${RUTA_LOGIN}/`)) return null;
  return ruta;
}

/** Destino tras el login: `next` saneado o el dashboard. */
export function destinoTrasLogin(raw: string | null | undefined): string {
  return sanitizarNext(raw) ?? DESTINO_POR_DEFECTO;
}

export function esRutaProtegida(pathname: string): boolean {
  return RUTAS_PROTEGIDAS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export type DecisionProxy = { tipo: "seguir" } | { tipo: "redirigir"; destino: string };

/**
 * Header interno que el proxy fija con la ruta pedida (pathname + search) para
 * que el servidor pueda redirigir a /login?next=… cuando la cookie es inválida.
 * El proxy siempre lo sobrescribe; igual se sanea antes de usarlo.
 */
export const HEADER_RUTA = "x-kuadrai-ruta";

/** URL de login con `next` saneado (o sin `next` si no es una ruta interna segura). */
export function urlLogin(next: string | null | undefined): string {
  const seguro = sanitizarNext(next);
  return seguro ? `${RUTA_LOGIN}?next=${encodeURIComponent(seguro)}` : RUTA_LOGIN;
}

/**
 * Chequeo optimista del proxy: solo mira si existe la cookie. La frontera real
 * es `requerirSesion()` (DAL) en cada página, route handler y Server Action.
 */
export function decidirProxy(entrada: { pathname: string; search: string; tieneCookie: boolean }): DecisionProxy {
  if (!esRutaProtegida(entrada.pathname) || entrada.tieneCookie) return { tipo: "seguir" };
  return { tipo: "redirigir", destino: urlLogin(`${entrada.pathname}${entrada.search}`) };
}

const JWT_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/;

/**
 * Valida el cuerpo de POST /api/session: `{ idToken: string }` con forma de JWT
 * y largo acotado, sin campos extra. Equivale a
 * `z.strictObject({ idToken: z.string().min(1).max(8192).regex(JWT_RE) })`.
 */
const CuerpoSesionSchema = z.strictObject({ idToken: z.string().min(1).max(8192).regex(JWT_RE) });

export function parsearCuerpoSesion(body: unknown): { idToken: string } | null {
  const r = CuerpoSesionSchema.safeParse(body);
  return r.success ? r.data : null;
}

/** ¿El `Content-Type` es JSON? (POST /api/session responde 415 si no). */
export function esContentTypeJson(contentType: string | null): boolean {
  return typeof contentType === "string" && contentType.trim().toLowerCase().startsWith("application/json");
}

/**
 * Primer valor de `x-forwarded-host` (puede venir como lista "a, b" si hay
 * varios proxies); si no hay, el header `host`.
 */
export function hostDePeticion(xForwardedHost: string | null, host: string | null): string | null {
  const primero = xForwardedHost?.split(",")[0]?.trim();
  if (primero) return primero;
  const h = host?.trim();
  return h ? h : null;
}

/** Normaliza un origen http(s) a `protocolo://host[:puerto]` o `null`. */
function normalizarOrigen(valor: string): string | null {
  try {
    const url = new URL(valor.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin.toLowerCase();
  } catch {
    return null;
  }
}

/** Parsea `KUADRAI_ORIGEN_APP` ("https://a.cl,https://b.cl") a orígenes normalizados. */
export function parsearOrigenesPermitidos(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((v) => normalizarOrigen(v))
    .filter((v): v is string => v !== null);
}

/**
 * Chequeo CSRF de /api/session. Si hay lista de orígenes permitidos
 * (`KUADRAI_ORIGEN_APP`), `Origin` debe estar en ella; si no, debe coincidir
 * con el host de la petición.
 */
export function origenPermitido(
  origin: string | null,
  entrada: { host: string | null; permitidos: readonly string[] },
): boolean {
  if (entrada.permitidos.length > 0) {
    if (!origin || origin === "null") return false;
    const normalizado = normalizarOrigen(origin);
    return normalizado !== null && entrada.permitidos.includes(normalizado);
  }
  return esMismoOrigen(origin, entrada.host);
}

/**
 * ¿El header `Origin` corresponde al mismo host que atiende la petición?
 * Sin `Origin` se rechaza (los navegadores lo envían en POST/DELETE con fetch).
 */
export function esMismoOrigen(origin: string | null, hostPeticion: string | null): boolean {
  if (!origin || !hostPeticion || origin === "null") return false;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  return url.host.toLowerCase() === hostPeticion.toLowerCase();
}
