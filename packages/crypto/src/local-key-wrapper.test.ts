import { afterEach, describe, expect, it, vi } from "vitest";
import { kekDePrueba, LocalKeyWrapper } from "./testing";
import * as publico from "./index";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("LocalKeyWrapper", () => {
  it("envuelve y desenvuelve una DEK", async () => {
    const w = new LocalKeyWrapper(kekDePrueba());
    const dek = new Uint8Array(32).fill(9);
    const wrapped = await w.wrap(dek);
    expect(wrapped).toHaveLength(12 + 16 + 32);
    expect(Buffer.from(await w.unwrap(wrapped, w.keyVersion))).toEqual(Buffer.from(dek));
  });

  it("rechaza KEK de largo incorrecto y versión desconocida", async () => {
    expect(() => new LocalKeyWrapper(new Uint8Array(16))).toThrow();
    const w = new LocalKeyWrapper(kekDePrueba());
    const wrapped = await w.wrap(new Uint8Array(32));
    await expect(w.unwrap(wrapped, "local/v9")).rejects.toThrow();
  });

  it("kekDePrueba es determinista y de 32 bytes", () => {
    expect(kekDePrueba()).toHaveLength(32);
    expect(Buffer.from(kekDePrueba())).toEqual(Buffer.from(kekDePrueba()));
  });

  it("copia la KEK: mutar el arreglo original no la cambia", async () => {
    const kek = new Uint8Array(kekDePrueba());
    const w = new LocalKeyWrapper(kek);
    const wrapped = await w.wrap(new Uint8Array(32).fill(1));
    kek.fill(0);
    await expect(w.unwrap(wrapped, w.keyVersion)).resolves.toHaveLength(32);
  });

  it("no se exporta desde el índice público", () => {
    expect("LocalKeyWrapper" in publico).toBe(false);
    expect("kekDePrueba" in publico).toBe(false);
  });

  it("lanza en GCP (K_SERVICE) sin emulador, aun dentro de test", () => {
    vi.stubEnv("K_SERVICE", "web");
    vi.stubEnv("FIRESTORE_EMULATOR_HOST", "");
    vi.stubEnv("FUNCTIONS_EMULATOR", "");
    expect(() => new LocalKeyWrapper(kekDePrueba())).toThrow("GCP");
  });

  it("lanza con FUNCTION_TARGET o FIREBASE_APP_HOSTING sin emulador", () => {
    vi.stubEnv("FIRESTORE_EMULATOR_HOST", "");
    vi.stubEnv("FUNCTIONS_EMULATOR", "");
    vi.stubEnv("FUNCTION_TARGET", "api");
    expect(() => new LocalKeyWrapper(kekDePrueba())).toThrow("GCP");
    vi.stubEnv("FUNCTION_TARGET", "");
    vi.stubEnv("FIREBASE_APP_HOSTING", "1");
    expect(() => new LocalKeyWrapper(kekDePrueba())).toThrow("GCP");
  });

  it("lanza en Render (RENDER) sin emulador", () => {
    vi.stubEnv("FIRESTORE_EMULATOR_HOST", "");
    vi.stubEnv("FUNCTIONS_EMULATOR", "");
    vi.stubEnv("RENDER", "true");
    expect(() => new LocalKeyWrapper(kekDePrueba())).toThrow("Render");
  });

  it("se permite en GCP simulado si hay emulador", () => {
    vi.stubEnv("K_SERVICE", "web");
    vi.stubEnv("FUNCTIONS_EMULATOR", "true");
    expect(() => new LocalKeyWrapper(kekDePrueba())).not.toThrow();
  });

  it("lanza fuera de test y sin emulador", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VITEST", "");
    vi.stubEnv("FIRESTORE_EMULATOR_HOST", "");
    vi.stubEnv("FUNCTIONS_EMULATOR", "");
    expect(() => new LocalKeyWrapper(kekDePrueba())).toThrow("solo corre en tests o emuladores");
    vi.stubEnv("FIRESTORE_EMULATOR_HOST", "127.0.0.1:8080");
    expect(() => new LocalKeyWrapper(kekDePrueba())).not.toThrow();
  });
});
