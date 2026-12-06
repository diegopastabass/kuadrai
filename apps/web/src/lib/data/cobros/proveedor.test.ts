/**
 * Selección del proveedor de cobros del servidor (`proveedor.ts`): el mock solo
 * existe en modo emulador y fuera de producción; con token, Payku; sin token y
 * sin demo, falla cerrado. Sin red: con token solo se construye el adapter.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorPago, MockPaymentAdapter } from "@kuadrai/integrations/payku";
import { ESTADOS_COBRO_SIMULABLES, obtenerProveedor, proveedorEsMock, proveedorMock } from "./proveedor";

const CLAVE_ALMACEN = Symbol.for("kuadrai.cobros.almacenMock");

function entornoEmulador() {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099");
  vi.stubEnv("GCLOUD_PROJECT", "demo-kuadrai");
  vi.stubEnv("FIREBASE_CONFIG", "");
  vi.stubEnv("NEXT_PUBLIC_USE_EMULATORS", "");
  vi.stubEnv("K_SERVICE", "");
  vi.stubEnv("FIREBASE_APP_HOSTING", "");
  vi.stubEnv("KUADRAI_PAGOS_DEMO", "");
  vi.stubEnv("PAYKU_PUBLIC_TOKEN", "");
  vi.stubEnv("PAYKU_ENV", "development");
  vi.stubEnv("PAYKU_PERMITIR_PRODUCCION", "");
}

function entornoProduccion() {
  entornoEmulador();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "");
  vi.stubEnv("GCLOUD_PROJECT", "kuadrai");
}

beforeEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CLAVE_ALMACEN];
  entornoEmulador();
});
afterEach(() => vi.unstubAllEnvs());

describe("proveedor de cobros", () => {
  it("en emuladores sin token usa el mock y lo expone para la demo", () => {
    expect(obtenerProveedor().nombre).toBe("mock");
    expect(proveedorEsMock()).toBe(true);
    expect(proveedorMock()).toBeInstanceOf(MockPaymentAdapter);
  });

  it("el almacén del mock se comparte entre instancias (acciones y route handlers)", async () => {
    const creado = await obtenerProveedor().crearCobro({
      referencia: "KUA-ABCDEF",
      monto: 18_000,
      asunto: "Diseño de logo",
      emailPagador: "pagos@empresa-ficticia.cl",
      urlRetorno: "http://localhost:3000/cobros",
    });
    const otro = obtenerProveedor();
    await expect(otro.consultarCobro(creado.providerId)).resolves.toMatchObject({ estado: "register", monto: 18_000, referencia: "KUA-ABCDEF" });
  });

  it("con token usa Payku y no hay mock aunque estemos en emuladores", () => {
    vi.stubEnv("PAYKU_PUBLIC_TOKEN", "tkpu-ficticio");
    expect(obtenerProveedor().nombre).toBe("payku");
    expect(proveedorEsMock()).toBe(false);
    expect(proveedorMock()).toBeNull();
  });

  it("un token de solo espacios cuenta como ausente", () => {
    vi.stubEnv("PAYKU_PUBLIC_TOKEN", "   ");
    expect(proveedorEsMock()).toBe(true);
    expect(obtenerProveedor().nombre).toBe("mock");
  });

  it("en producción sin token falla cerrado y no hay mock", () => {
    entornoProduccion();
    expect(() => obtenerProveedor()).toThrow(ErrorPago);
    try {
      obtenerProveedor();
    } catch (e) {
      expect((e as ErrorPago).codigo).toBe("configuracion");
    }
    expect(proveedorEsMock()).toBe(false);
    expect(proveedorMock()).toBeNull();
  });

  it("KUADRAI_PAGOS_DEMO=true no habilita el mock en producción ni dentro de la plataforma", () => {
    vi.stubEnv("KUADRAI_PAGOS_DEMO", "true");
    vi.stubEnv("NODE_ENV", "production");
    expect(proveedorMock()).toBeNull();
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("K_SERVICE", "kuadrai-web");
    expect(proveedorMock()).toBeNull();
    expect(() => obtenerProveedor()).toThrow(ErrorPago);
  });

  it("emuladores con un proyecto real niega el mock (configuración insegura)", () => {
    vi.stubEnv("GCLOUD_PROJECT", "kuadrai");
    expect(proveedorEsMock()).toBe(false);
    expect(() => obtenerProveedor()).toThrow(ErrorPago);
  });

  it("solo se simulan pagos de cobros que siguen esperando", () => {
    expect([...ESTADOS_COBRO_SIMULABLES]).toEqual(["enviado", "pendiente"]);
  });
});
