import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COOKIE_SESION, DURACION_SESION_MS, DURACION_SESION_S, HEADER_RUTA } from "./politica";

/**
 * Tests de la frontera de sesión (session.ts) con el Admin SDK, `next/headers`
 * y `next/navigation` mockeados. La lógica pura (politica.ts) tiene sus tests.
 */
const h = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  headers: new Map<string, string>(),
  auth: {
    verifySessionCookie: vi.fn(),
    createSessionCookie: vi.fn(),
    verifyIdToken: vi.fn(),
    revokeRefreshTokens: vi.fn(),
  },
  authAdmin: vi.fn(),
}));

vi.mock("@/lib/firebase/admin", () => ({ authAdmin: h.authAdmin }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (nombre: string) => (nombre === COOKIE_SESION && h.cookie !== undefined ? { name: nombre, value: h.cookie } : undefined),
  }),
  headers: async () => ({ get: (nombre: string) => h.headers.get(nombre) ?? null }),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

const { requerirSesion, verificarSesion, crearCookieSesion, cerrarSesion, opcionesCookie, opcionesCookieBorrado } = await import("./session");
const { redirect } = await import("next/navigation");

const ahoraS = () => Math.floor(Date.now() / 1000);

beforeEach(() => {
  h.cookie = undefined;
  h.headers = new Map();
  for (const f of Object.values(h.auth)) f.mockReset();
  h.authAdmin.mockReset().mockReturnValue(h.auth);
  vi.mocked(redirect).mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("verificarSesion", () => {
  it("sin cookie devuelve null sin tocar el Admin SDK", async () => {
    await expect(verificarSesion()).resolves.toBeNull();
    expect(h.authAdmin).not.toHaveBeenCalled();
  });

  it("verifica la cookie con checkRevoked = true", async () => {
    h.cookie = "cookie-valida";
    h.auth.verifySessionCookie.mockResolvedValue({ uid: "u1", roles: ["pyme"] });
    await verificarSesion();
    expect(h.auth.verifySessionCookie).toHaveBeenCalledExactlyOnceWith("cookie-valida", true);
  });

  it("con cookie válida devuelve uid y roles desde los custom claims", async () => {
    h.cookie = "cookie-valida";
    h.auth.verifySessionCookie.mockResolvedValue({ uid: "u1", sub: "u1", roles: ["freelancer", "pyme"] });
    await expect(verificarSesion()).resolves.toEqual({ uid: "u1", roles: ["freelancer", "pyme"] });
  });

  it("acepta el claim legado `rol` y descarta roles desconocidos", async () => {
    h.cookie = "cookie-valida";
    h.auth.verifySessionCookie.mockResolvedValue({ uid: "u2", roles: ["admin", "pyme", 7], rol: "contador" });
    const sesion = await verificarSesion();
    expect(sesion?.uid).toBe("u2");
    expect(sesion?.roles.sort()).toEqual(["contador", "pyme"]);
  });

  it("solo roles desconocidos: sesión válida pero sin roles", async () => {
    h.cookie = "cookie-valida";
    h.auth.verifySessionCookie.mockResolvedValue({ uid: "u3", roles: ["superadmin"] });
    await expect(verificarSesion()).resolves.toEqual({ uid: "u3", roles: [] });
  });

  it.each([
    ["inválida", "auth/argument-error"],
    ["revocada", "auth/session-cookie-revoked"],
    ["expirada", "auth/session-cookie-expired"],
  ])("cookie %s devuelve null", async (_caso, code) => {
    h.cookie = "cookie-mala";
    h.auth.verifySessionCookie.mockRejectedValue(Object.assign(new Error(code), { code }));
    await expect(verificarSesion()).resolves.toBeNull();
  });
});

describe("requerirSesion", () => {
  it("sin cookie redirige a /login?next= con la ruta pedida", async () => {
    await expect(requerirSesion("/cobros?estado=pendiente")).rejects.toThrow("NEXT_REDIRECT");
    expect(redirect).toHaveBeenCalledExactlyOnceWith(`/login?next=${encodeURIComponent("/cobros?estado=pendiente")}`);
  });

  it("sin `next` usa la ruta que dejó el proxy en el header interno", async () => {
    h.headers.set(HEADER_RUTA, "/honorarios/abc");
    await expect(requerirSesion()).rejects.toThrow("NEXT_REDIRECT");
    expect(redirect).toHaveBeenCalledWith(`/login?next=${encodeURIComponent("/honorarios/abc")}`);
  });

  it("sanea `next`: una ruta externa redirige a /login a secas", async () => {
    await expect(requerirSesion("//evil.example/phish")).rejects.toThrow("NEXT_REDIRECT");
    expect(redirect).toHaveBeenCalledWith("/login");
  });

  it("sin `next` ni header redirige a /login", async () => {
    await expect(requerirSesion()).rejects.toThrow("NEXT_REDIRECT");
    expect(redirect).toHaveBeenCalledWith("/login");
  });

  it.each([
    ["inválida", "auth/argument-error"],
    ["revocada", "auth/session-cookie-revoked"],
    ["expirada", "auth/session-cookie-expired"],
  ])("cookie %s también redirige", async (_caso, code) => {
    h.cookie = "cookie-mala";
    h.auth.verifySessionCookie.mockRejectedValue(Object.assign(new Error(code), { code }));
    await expect(requerirSesion("/dashboard")).rejects.toThrow("NEXT_REDIRECT");
    expect(redirect).toHaveBeenCalledWith(`/login?next=${encodeURIComponent("/dashboard")}`);
  });

  it("con cookie válida devuelve la sesión y no redirige", async () => {
    h.cookie = "cookie-valida";
    h.auth.verifySessionCookie.mockResolvedValue({ uid: "u1", roles: ["pyme", "rol-raro"] });
    await expect(requerirSesion("/dashboard")).resolves.toEqual({ uid: "u1", roles: ["pyme"] });
    expect(redirect).not.toHaveBeenCalled();
  });

  it("expone auth_time y reautenticacionReciente lo evalúa con 5 minutos", async () => {
    h.cookie = "cookie-valida";
    const ahora = Date.now();
    h.auth.verifySessionCookie.mockResolvedValue({ uid: "u1", roles: ["pyme"], auth_time: Math.floor(ahora / 1000) - 60 });
    const { reautenticacionReciente } = await import("./session");
    const sesion = await requerirSesion("/pagos");
    expect(sesion.authTimeS).toBe(Math.floor(ahora / 1000) - 60);
    expect(reautenticacionReciente(sesion, ahora)).toBe(true);
    expect(reautenticacionReciente(sesion, ahora + 5 * 60 * 1000)).toBe(false);
    expect(reautenticacionReciente({ uid: "u1", roles: [] }, ahora)).toBe(false);
  });
});

describe("crearCookieSesion", () => {
  const ID_TOKEN = "aaa.bbb.ccc";

  it("login reciente: verifica con checkRevoked y crea la cookie de 5 días", async () => {
    h.auth.verifyIdToken.mockResolvedValue({ uid: "u1", auth_time: ahoraS() - 30 });
    h.auth.createSessionCookie.mockResolvedValue("cookie-nueva");
    await expect(crearCookieSesion(ID_TOKEN)).resolves.toBe("cookie-nueva");
    expect(h.auth.verifyIdToken).toHaveBeenCalledExactlyOnceWith(ID_TOKEN, true);
    expect(h.auth.createSessionCookie).toHaveBeenCalledExactlyOnceWith(ID_TOKEN, { expiresIn: DURACION_SESION_MS });
  });

  it("auth_time de más de 5 minutos: null y no crea cookie", async () => {
    h.auth.verifyIdToken.mockResolvedValue({ uid: "u1", auth_time: ahoraS() - 5 * 60 - 1 });
    await expect(crearCookieSesion(ID_TOKEN)).resolves.toBeNull();
    expect(h.auth.createSessionCookie).not.toHaveBeenCalled();
  });

  it("sin auth_time: null", async () => {
    h.auth.verifyIdToken.mockResolvedValue({ uid: "u1" });
    await expect(crearCookieSesion(ID_TOKEN)).resolves.toBeNull();
    expect(h.auth.createSessionCookie).not.toHaveBeenCalled();
  });

  it("ID token inválido o revocado: null (sin propagar el error)", async () => {
    h.auth.verifyIdToken.mockRejectedValue(new Error("auth/id-token-revoked"));
    await expect(crearCookieSesion(ID_TOKEN)).resolves.toBeNull();
  });

  it("si createSessionCookie falla: null", async () => {
    h.auth.verifyIdToken.mockResolvedValue({ uid: "u1", auth_time: ahoraS() });
    h.auth.createSessionCookie.mockRejectedValue(new Error("auth/internal-error"));
    await expect(crearCookieSesion(ID_TOKEN)).resolves.toBeNull();
  });

  it("una configuración insegura del Admin SDK falla fuerte (no se traga)", async () => {
    h.authAdmin.mockImplementation(() => {
      throw new Error("Configuración de Firebase insegura: emuladores pedidos dentro de la plataforma");
    });
    await expect(crearCookieSesion(ID_TOKEN)).rejects.toThrow(/insegura/);
  });
});

describe("cerrarSesion", () => {
  it("sin cookie no hace nada", async () => {
    await expect(cerrarSesion()).resolves.toBeUndefined();
    expect(h.authAdmin).not.toHaveBeenCalled();
  });

  it("revoca los refresh tokens del `sub` sin exigir que la cookie no esté revocada", async () => {
    h.cookie = "cookie-valida";
    h.auth.verifySessionCookie.mockResolvedValue({ uid: "u1", sub: "u1" });
    await cerrarSesion();
    expect(h.auth.verifySessionCookie).toHaveBeenCalledWith("cookie-valida", false);
    expect(h.auth.revokeRefreshTokens).toHaveBeenCalledExactlyOnceWith("u1");
  });

  it("cookie inválida: no revoca y no lanza", async () => {
    h.cookie = "cookie-mala";
    h.auth.verifySessionCookie.mockRejectedValue(new Error("auth/argument-error"));
    await expect(cerrarSesion()).resolves.toBeUndefined();
    expect(h.auth.revokeRefreshTokens).not.toHaveBeenCalled();
  });
});

describe("opciones de cookie según entorno", () => {
  it("por defecto: HttpOnly, Secure, SameSite=Lax, path / y 5 días", () => {
    expect(opcionesCookie()).toEqual({ httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: DURACION_SESION_S });
    expect(opcionesCookieBorrado()).toMatchObject({ httpOnly: true, secure: true, maxAge: 0 });
  });

  it("el escape KUADRAI_COOKIE_INSEGURA_LOCAL solo apaga Secure fuera de producción", () => {
    vi.stubEnv("KUADRAI_COOKIE_INSEGURA_LOCAL", "true");
    vi.stubEnv("NODE_ENV", "development");
    expect(opcionesCookie().secure).toBe(false);
    vi.stubEnv("NODE_ENV", "production");
    expect(opcionesCookie().secure).toBe(true);
    expect(opcionesCookieBorrado().secure).toBe(true);
  });
});
