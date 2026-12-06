import { describe, expect, it } from "vitest";
import {
  EntornoFirebaseInseguro,
  adminPideEmuladores,
  enPlataforma,
  modoAdmin,
  proyectoDelServidor,
  validarEmuladoresCliente,
} from "./entorno";

describe("proyectoDelServidor", () => {
  it("prefiere GCLOUD_PROJECT", () => {
    expect(proyectoDelServidor({ GCLOUD_PROJECT: "kuadrai", FIREBASE_CONFIG: '{"projectId":"otro"}' })).toBe("kuadrai");
  });
  it("lee projectId de FIREBASE_CONFIG", () => {
    expect(proyectoDelServidor({ FIREBASE_CONFIG: '{"projectId":"kuadrai"}' })).toBe("kuadrai");
  });
  it("null si no hay o no es JSON", () => {
    expect(proyectoDelServidor({})).toBeNull();
    expect(proyectoDelServidor({ FIREBASE_CONFIG: "/ruta/config.json" })).toBeNull();
    expect(proyectoDelServidor({ FIREBASE_CONFIG: '{"projectId":5}' })).toBeNull();
  });
});

describe("señales de entorno", () => {
  it("detecta la plataforma", () => {
    expect(enPlataforma({ K_SERVICE: "web" })).toBe(true);
    expect(enPlataforma({ FIREBASE_APP_HOSTING: "1" })).toBe(true);
    expect(enPlataforma({ RENDER: "true" })).toBe(true);
    expect(enPlataforma({})).toBe(false);
  });
  it("detecta pedido de emuladores", () => {
    expect(adminPideEmuladores({ NEXT_PUBLIC_USE_EMULATORS: "true" })).toBe(true);
    expect(adminPideEmuladores({ NODE_ENV: "development" })).toBe(true);
    expect(adminPideEmuladores({ FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099" })).toBe(true);
    expect(adminPideEmuladores({ NODE_ENV: "production" })).toBe(false);
  });
});

describe("modoAdmin", () => {
  it("emuladores dentro de Render → error", () => {
    expect(() => modoAdmin({ RENDER: "true", FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099" })).toThrow();
  });
  it("sin emuladores → plataforma (initializeApp sin argumentos)", () => {
    expect(modoAdmin({ NODE_ENV: "production", K_SERVICE: "web", GCLOUD_PROJECT: "kuadrai" })).toBe("plataforma");
  });
  it("emuladores en local con proyecto demo o sin proyecto → emulador", () => {
    expect(modoAdmin({ NODE_ENV: "development" })).toBe("emulador");
    expect(modoAdmin({ NEXT_PUBLIC_USE_EMULATORS: "true", GCLOUD_PROJECT: "demo-kuadrai" })).toBe("emulador");
    expect(modoAdmin({ FIREBASE_AUTH_EMULATOR_HOST: "x", FIREBASE_CONFIG: '{"projectId":"demo-x"}' })).toBe("emulador");
  });
  it("emuladores dentro de la plataforma → error", () => {
    expect(() => modoAdmin({ NEXT_PUBLIC_USE_EMULATORS: "true", K_SERVICE: "web" })).toThrow(EntornoFirebaseInseguro);
    expect(() => modoAdmin({ FIREBASE_AUTH_EMULATOR_HOST: "x", FIREBASE_APP_HOSTING: "1", GCLOUD_PROJECT: "demo-kuadrai" })).toThrow(
      EntornoFirebaseInseguro,
    );
  });
  it("emuladores con proyecto real → error", () => {
    expect(() => modoAdmin({ NODE_ENV: "development", GCLOUD_PROJECT: "kuadrai" })).toThrow(EntornoFirebaseInseguro);
    expect(() => modoAdmin({ FIREBASE_AUTH_EMULATOR_HOST: "x", FIREBASE_CONFIG: '{"projectId":"kuadrai"}' })).toThrow(
      EntornoFirebaseInseguro,
    );
  });
});

describe("validarEmuladoresCliente", () => {
  it("lanza con emuladores explícitos en producción y proyecto real", () => {
    expect(() =>
      validarEmuladoresCliente({ emuladoresExplicitos: true, produccion: true, proyectoConfigurado: "kuadrai" }),
    ).toThrow(EntornoFirebaseInseguro);
  });
  it("no lanza en los demás casos", () => {
    const casos = [
      { emuladoresExplicitos: true, produccion: true, proyectoConfigurado: null },
      { emuladoresExplicitos: true, produccion: true, proyectoConfigurado: "demo-kuadrai" },
      { emuladoresExplicitos: true, produccion: false, proyectoConfigurado: "kuadrai" },
      { emuladoresExplicitos: false, produccion: true, proyectoConfigurado: "kuadrai" },
    ];
    for (const c of casos) expect(() => validarEmuladoresCliente(c)).not.toThrow();
  });
});
