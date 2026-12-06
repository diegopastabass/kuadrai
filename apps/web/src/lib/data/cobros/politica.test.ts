import { describe, expect, it } from "vitest";
import { crearPaymentProvider } from "@kuadrai/integrations/payku";
import {
  MAX_COBROS_POR_HORA,
  demoNubePermitida,
  evaluarLimiteCobros,
  firmaNotificacion,
  mockDePagosPermitido,
  notificacionAutentica,
  pagosDemoPermitidos,
} from "./politica";

const EMULADOR = { FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099", GCLOUD_PROJECT: "demo-kuadrai" };

describe("pagosDemoPermitidos (mock y Simular pago)", () => {
  it("con emuladores en un proyecto demo-* (o next dev) se permite", () => {
    expect(pagosDemoPermitidos(EMULADOR)).toBe(true);
    expect(pagosDemoPermitidos({ NODE_ENV: "development" })).toBe(true);
  });

  it("en producción sin emuladores NO se permite, aunque pidan la bandera", () => {
    expect(pagosDemoPermitidos({ NODE_ENV: "production" })).toBe(false);
    expect(pagosDemoPermitidos({ NODE_ENV: "production", KUADRAI_PAGOS_DEMO: "true" })).toBe(false);
  });

  it("KUADRAI_PAGOS_DEMO por sí sola no basta: exige modo emulador (proyecto demo-*)", () => {
    expect(pagosDemoPermitidos({ NODE_ENV: "test" })).toBe(false);
    expect(pagosDemoPermitidos({ NODE_ENV: "test", KUADRAI_PAGOS_DEMO: "true" })).toBe(false);
    expect(pagosDemoPermitidos({ NODE_ENV: "test", KUADRAI_PAGOS_DEMO: "true", GCLOUD_PROJECT: "kuadrai" })).toBe(false);
    expect(pagosDemoPermitidos({ KUADRAI_PAGOS_DEMO: "true", K_SERVICE: "web" })).toBe(false);
    expect(pagosDemoPermitidos({ ...EMULADOR, KUADRAI_PAGOS_DEMO: "true" })).toBe(true);
    expect(pagosDemoPermitidos({ ...EMULADOR, NODE_ENV: "production", KUADRAI_PAGOS_DEMO: "true" })).toBe(false);
  });

  it("una configuración insegura de emuladores (proyecto real o plataforma) lo niega", () => {
    expect(pagosDemoPermitidos({ FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099", GCLOUD_PROJECT: "kuadrai" })).toBe(false);
    expect(pagosDemoPermitidos({ ...EMULADOR, K_SERVICE: "web", KUADRAI_PAGOS_DEMO: "true" })).toBe(false);
  });
});

describe("fábrica + política en producción", () => {
  it("NODE_ENV=production sin token falla cerrado (no hay mock ni Simular pago)", () => {
    const env = { NODE_ENV: "production", KUADRAI_PAGOS_DEMO: "true" };
    expect(() => crearPaymentProvider({}, { permitirMock: pagosDemoPermitidos(env) })).toThrow(/configuracion/);
  });

  it("con emuladores sin token usa el mock", () => {
    expect(crearPaymentProvider({}, { permitirMock: pagosDemoPermitidos(EMULADOR) }).nombre).toBe("mock");
  });
});

describe("demoNubePermitida (T-53: modo demo en la nube)", () => {
  const NUBE = { K_SERVICE: "kuadrai-web", NODE_ENV: "production", GCLOUD_PROJECT: "kuadrai", PAYKU_ENV: "development" };

  it("en la plataforma con KUADRAI_DEMO=1 exacto se permite (K_SERVICE o FIREBASE_APP_HOSTING)", () => {
    expect(demoNubePermitida({ ...NUBE, KUADRAI_DEMO: "1" })).toBe(true);
    expect(demoNubePermitida({ FIREBASE_APP_HOSTING: "1", NODE_ENV: "production", KUADRAI_DEMO: "1" })).toBe(true);
    // PAYKU_ENV ausente: el adapter usa development por defecto.
    expect(demoNubePermitida({ K_SERVICE: "web", KUADRAI_DEMO: "1" })).toBe(true);
    // Render (ADR-0010).
    expect(demoNubePermitida({ RENDER: "true", NODE_ENV: "production", KUADRAI_DEMO: "1" })).toBe(true);
    expect(demoNubePermitida({ RENDER: "true", NODE_ENV: "production" })).toBe(false);
  });

  it.each([undefined, "", "true", "TRUE", " 1", "1 ", "0", "yes"])("KUADRAI_DEMO=%j no basta (solo \"1\" exacto)", (valor) => {
    expect(demoNubePermitida({ ...NUBE, KUADRAI_DEMO: valor })).toBe(false);
  });

  it("fuera de la plataforma siempre es false: ahí manda el emulador", () => {
    expect(demoNubePermitida({ KUADRAI_DEMO: "1" })).toBe(false);
    expect(demoNubePermitida({ ...EMULADOR, KUADRAI_DEMO: "1" })).toBe(false);
    expect(demoNubePermitida({ NODE_ENV: "production", KUADRAI_DEMO: "1" })).toBe(false);
  });

  it("con Payku en producción (o habilitado para producción) no se permite", () => {
    for (const PAYKU_ENV of ["production", "PRODUCTION", " production "]) {
      expect(demoNubePermitida({ ...NUBE, KUADRAI_DEMO: "1", PAYKU_ENV })).toBe(false);
    }
    for (const PAYKU_PERMITIR_PRODUCCION of ["true", "TRUE", " true"]) {
      expect(demoNubePermitida({ ...NUBE, KUADRAI_DEMO: "1", PAYKU_PERMITIR_PRODUCCION })).toBe(false);
    }
  });

  it("no cambia pagosDemoPermitidos: en la nube con la bandera sigue siendo false", () => {
    expect(pagosDemoPermitidos({ ...NUBE, KUADRAI_DEMO: "1" })).toBe(false);
    expect(pagosDemoPermitidos({ ...NUBE, KUADRAI_DEMO: "1", KUADRAI_PAGOS_DEMO: "true" })).toBe(false);
  });
});

describe("mockDePagosPermitido (solo PayIn)", () => {
  const NUBE_DEMO = { K_SERVICE: "kuadrai-web", NODE_ENV: "production", PAYKU_ENV: "development", KUADRAI_DEMO: "1" };

  it("en el emulador, como siempre (también con token: ahí decide la fábrica)", () => {
    expect(mockDePagosPermitido(EMULADOR)).toBe(true);
    expect(mockDePagosPermitido({ ...EMULADOR, PAYKU_PUBLIC_TOKEN: "tkpu-ficticio" })).toBe(true);
  });

  it("en la nube con la bandera y SIN token de Payku: mock", () => {
    expect(mockDePagosPermitido(NUBE_DEMO)).toBe(true);
    expect(mockDePagosPermitido({ ...NUBE_DEMO, PAYKU_PUBLIC_TOKEN: "  " })).toBe(true);
    expect(crearPaymentProvider({}, { permitirMock: mockDePagosPermitido(NUBE_DEMO) }).nombre).toBe("mock");
  });

  it("en la nube con token sandbox: sin mock (Payku sandbox real)", () => {
    expect(mockDePagosPermitido({ ...NUBE_DEMO, PAYKU_PUBLIC_TOKEN: "tkpu-ficticio" })).toBe(false);
  });

  it("en la nube sin la bandera o con Payku en producción: sin mock y la fábrica falla cerrado", () => {
    for (const env of [
      { ...NUBE_DEMO, KUADRAI_DEMO: "" },
      { ...NUBE_DEMO, KUADRAI_DEMO: "true" },
      { ...NUBE_DEMO, PAYKU_ENV: "production" },
      { ...NUBE_DEMO, PAYKU_PERMITIR_PRODUCCION: "true" },
    ]) {
      expect(mockDePagosPermitido(env)).toBe(false);
      expect(() => crearPaymentProvider({}, { permitirMock: mockDePagosPermitido(env) })).toThrow(/configuracion/);
    }
  });

  it("en producción fuera de la plataforma, la bandera no hace nada", () => {
    expect(mockDePagosPermitido({ NODE_ENV: "production", KUADRAI_DEMO: "1" })).toBe(false);
  });
});

describe("firma del webhook por cobro", () => {
  const PEPPER = "pepper-de-test-de-al-menos-32-bytes-xx";

  it("acepta solo la firma del mismo cobro y pepper", () => {
    const t = firmaNotificacion(PEPPER, "chg_1");
    expect(t).toMatch(/^[0-9a-f]{64}$/);
    expect(notificacionAutentica(PEPPER, "chg_1", t)).toBe(true);
    expect(notificacionAutentica(PEPPER, "chg_2", t)).toBe(false);
    expect(notificacionAutentica("otro-pepper-de-al-menos-32-bytes-xxxx", "chg_1", t)).toBe(false);
    expect(notificacionAutentica(PEPPER, "chg_1", null)).toBe(false);
    expect(notificacionAutentica(PEPPER, null, t)).toBe(false);
    expect(notificacionAutentica(PEPPER, "chg_1", `${t}00`)).toBe(false);
    expect(notificacionAutentica(PEPPER, "a/b", firmaNotificacion(PEPPER, "a/b"))).toBe(false);
  });

  it("firma con una subclave derivada, no con el pepper directo", async () => {
    const { hmacHex } = await import("@kuadrai/crypto");
    expect(firmaNotificacion(PEPPER, "chg_1")).not.toBe(hmacHex(PEPPER, "payku-notify:v1:chg_1"));
    expect(firmaNotificacion(PEPPER, "chg_1")).toBe(hmacHex(hmacHex(PEPPER, "subclave:payku-notify:v1"), "payku-notify:v1:chg_1"));
  });
});

describe("evaluarLimiteCobros", () => {
  const AHORA = 1_765_000_000_000;

  it("abre ventana nueva si no hay registro, es inválido o pasó 1 hora", () => {
    expect(evaluarLimiteCobros(undefined, AHORA)).toEqual({ permitido: true, ventana: { ventanaInicio: AHORA, n: 1 } });
    expect(evaluarLimiteCobros({ ventanaInicio: "x", n: 3 }, AHORA).ventana).toEqual({ ventanaInicio: AHORA, n: 1 });
    expect(evaluarLimiteCobros({ ventanaInicio: AHORA - 3_600_000, n: 20 }, AHORA)).toEqual({ permitido: true, ventana: { ventanaInicio: AHORA, n: 1 } });
  });

  it("permite hasta 20 por hora y bloquea el 21", () => {
    let guardado: unknown;
    for (let i = 0; i < MAX_COBROS_POR_HORA; i++) {
      const r = evaluarLimiteCobros(guardado, AHORA + i);
      expect(r.permitido).toBe(true);
      guardado = r.ventana;
    }
    expect(evaluarLimiteCobros(guardado, AHORA + 100)).toEqual({ permitido: false, ventana: { ventanaInicio: AHORA, n: 20 } });
  });

  it("una ventana con inicio en el futuro se descarta", () => {
    expect(evaluarLimiteCobros({ ventanaInicio: AHORA + 10, n: 20 }, AHORA).permitido).toBe(true);
  });
});
