import { describe, expect, it } from "vitest";
import {
  COOKIE_SESION,
  DURACION_SESION_S,
  decidirProxy,
  destinoTrasLogin,
  esMismoOrigen,
  esRutaProtegida,
  loginReciente,
  opcionesBorrarCookie,
  opcionesCookieSesion,
  parsearCuerpoSesion,
  rolesDesdeClaims,
  sanitizarNext,
} from "./politica";

describe("opciones de la session cookie", () => {
  it("producción: HttpOnly, Secure, SameSite=Lax, Path=/, 5 días", () => {
    expect(opcionesCookieSesion({ produccion: true })).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: 5 * 24 * 60 * 60,
    });
    expect(DURACION_SESION_S).toBe(432000);
    expect(COOKIE_SESION).toBe("__session");
  });

  it("desarrollo: Secure también por defecto", () => {
    expect(opcionesCookieSesion({ produccion: false }).secure).toBe(true);
  });

  it("el escape inseguro solo aplica fuera de producción", () => {
    expect(opcionesCookieSesion({ produccion: false, permitirInseguraLocal: true }).secure).toBe(false);
    expect(opcionesCookieSesion({ produccion: true, permitirInseguraLocal: true }).secure).toBe(true);
  });

  it("borrar usa maxAge 0 con los mismos atributos", () => {
    const o = opcionesBorrarCookie({ produccion: true });
    expect(o.maxAge).toBe(0);
    expect(o.httpOnly).toBe(true);
    expect(o.secure).toBe(true);
  });
});

describe("loginReciente (auth_time)", () => {
  const ahora = 1_800_000_000_000;
  it("acepta logins de hace menos de 5 minutos", () => {
    expect(loginReciente(ahora / 1000 - 10, ahora)).toBe(true);
    expect(loginReciente(ahora / 1000 - 299, ahora)).toBe(true);
  });
  it("rechaza logins antiguos", () => {
    expect(loginReciente(ahora / 1000 - 300, ahora)).toBe(false);
    expect(loginReciente(ahora / 1000 - 3600, ahora)).toBe(false);
  });
  it("rechaza valores raros o muy en el futuro", () => {
    expect(loginReciente(undefined, ahora)).toBe(false);
    expect(loginReciente("123", ahora)).toBe(false);
    expect(loginReciente(Number.NaN, ahora)).toBe(false);
    expect(loginReciente(ahora / 1000 + 600, ahora)).toBe(false);
  });
});

describe("rolesDesdeClaims", () => {
  it("lee roles válidos del arreglo `roles`", () => {
    expect(rolesDesdeClaims({ roles: ["pyme", "contador"] })).toEqual(["pyme", "contador"]);
  });
  it("acepta `rol` como string", () => {
    expect(rolesDesdeClaims({ rol: "freelancer" })).toEqual(["freelancer"]);
  });
  it("descarta roles inválidos y duplicados", () => {
    expect(rolesDesdeClaims({ roles: ["admin", "pyme", 7, null, "pyme"], rol: "root" })).toEqual(["pyme"]);
  });
  it("sin claims o con formato inválido → sin rol", () => {
    expect(rolesDesdeClaims(undefined)).toEqual([]);
    expect(rolesDesdeClaims(null)).toEqual([]);
    expect(rolesDesdeClaims({})).toEqual([]);
    expect(rolesDesdeClaims({ roles: "pyme" })).toEqual([]);
    expect(rolesDesdeClaims({ roles: [{ toString: () => "pyme" }] })).toEqual([]);
  });
});

describe("sanitizarNext", () => {
  it("acepta rutas internas relativas", () => {
    expect(sanitizarNext("/dashboard")).toBe("/dashboard");
    expect(sanitizarNext("/runs/abc?tab=1#x")).toBe("/runs/abc?tab=1#x");
  });
  it.each([
    "//evil.com",
    "//evil.com/dashboard",
    "/\\evil.com",
    "/\\/evil.com",
    "\\\\evil.com",
    "https://evil.com",
    "http://evil.com/dashboard",
    "javascript:alert(1)",
    "evil.com",
    "dashboard",
    "/\tevil",
    "/\n/evil.com",
    "",
    "/login",
    "/login?next=/dashboard",
  ])("rechaza %j", (raw) => {
    expect(sanitizarNext(raw)).toBeNull();
  });
  it("rechaza no-strings y valores enormes", () => {
    expect(sanitizarNext(null)).toBeNull();
    expect(sanitizarNext(undefined)).toBeNull();
    expect(sanitizarNext(`/${"a".repeat(600)}`)).toBeNull();
  });
  it("normaliza rutas con puntos sin salir del origen", () => {
    expect(sanitizarNext("/a/../dashboard")).toBe("/dashboard");
    expect(sanitizarNext("/.//evil.com")).toBeNull();
  });
  it("destinoTrasLogin cae al dashboard si `next` no sirve", () => {
    expect(destinoTrasLogin("//evil.com")).toBe("/dashboard");
    expect(destinoTrasLogin(null)).toBe("/dashboard");
    expect(destinoTrasLogin("/runs/1")).toBe("/runs/1");
  });
});

describe("decisión del proxy", () => {
  it("rutas protegidas", () => {
    expect(esRutaProtegida("/dashboard")).toBe(true);
    expect(esRutaProtegida("/dashboard/x")).toBe(true);
    expect(esRutaProtegida("/runs/123")).toBe(true);
    expect(esRutaProtegida("/dashboardx")).toBe(false);
    expect(esRutaProtegida("/")).toBe(false);
    expect(esRutaProtegida("/login")).toBe(false);
    expect(esRutaProtegida("/estilo")).toBe(false);
  });
  it("sin cookie en ruta protegida → /login?next=…", () => {
    expect(decidirProxy({ pathname: "/dashboard", search: "", tieneCookie: false })).toEqual({
      tipo: "redirigir",
      destino: "/login?next=%2Fdashboard",
    });
    expect(decidirProxy({ pathname: "/runs/1", search: "?a=b", tieneCookie: false })).toEqual({
      tipo: "redirigir",
      destino: "/login?next=%2Fruns%2F1%3Fa%3Db",
    });
  });
  it("con cookie sigue (la verificación real es en el servidor)", () => {
    expect(decidirProxy({ pathname: "/dashboard", search: "", tieneCookie: true })).toEqual({ tipo: "seguir" });
  });
  it("rutas públicas siguen aunque no haya cookie", () => {
    expect(decidirProxy({ pathname: "/", search: "", tieneCookie: false })).toEqual({ tipo: "seguir" });
    expect(decidirProxy({ pathname: "/login", search: "", tieneCookie: false })).toEqual({ tipo: "seguir" });
  });
});

describe("parsearCuerpoSesion", () => {
  const jwt = "eyJhbGciOiJub25lIn0.eyJzdWIiOiJ1In0.";
  it("acepta { idToken } con forma de JWT", () => {
    expect(parsearCuerpoSesion({ idToken: jwt })).toEqual({ idToken: jwt });
  });
  it.each([
    null,
    "token",
    [],
    {},
    { idToken: "" },
    { idToken: 123 },
    { idToken: "no es jwt" },
    { idToken: jwt, extra: 1 },
    { idToken: `${"a".repeat(9000)}.b.c` },
  ])("rechaza %j", (body) => {
    expect(parsearCuerpoSesion(body)).toBeNull();
  });
});

describe("esMismoOrigen", () => {
  it("acepta el mismo host", () => {
    expect(esMismoOrigen("http://localhost:3000", "localhost:3000")).toBe(true);
    expect(esMismoOrigen("https://app.kuadrai.cl", "APP.kuadrai.cl")).toBe(true);
  });
  it("rechaza otros orígenes, ausencia y valores raros", () => {
    expect(esMismoOrigen("https://evil.com", "app.kuadrai.cl")).toBe(false);
    expect(esMismoOrigen("http://localhost:4000", "localhost:3000")).toBe(false);
    expect(esMismoOrigen(null, "localhost:3000")).toBe(false);
    expect(esMismoOrigen("null", "localhost:3000")).toBe(false);
    expect(esMismoOrigen("https://app.kuadrai.cl", null)).toBe(false);
    expect(esMismoOrigen("file://app.kuadrai.cl", "app.kuadrai.cl")).toBe(false);
    expect(esMismoOrigen("no-url", "localhost:3000")).toBe(false);
  });
});
