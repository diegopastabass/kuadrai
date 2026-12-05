import { describe, expect, it } from "vitest";
import { validarEntornoEmulador } from "./guard";

const EMULADORES = { FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080", FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099" };

describe("validarEntornoEmulador", () => {
  it("acepta emuladores con el proyecto demo por defecto", () => {
    expect(validarEntornoEmulador(EMULADORES)).toEqual({ ok: true, projectId: "demo-kuadrai" });
  });

  it("acepta otro proyecto demo-*", () => {
    expect(validarEntornoEmulador({ ...EMULADORES, GCLOUD_PROJECT: "demo-otro" })).toEqual({ ok: true, projectId: "demo-otro" });
  });

  it("rechaza si falta el emulador de Firestore", () => {
    const r = validarEntornoEmulador({ FIREBASE_AUTH_EMULATOR_HOST: EMULADORES.FIREBASE_AUTH_EMULATOR_HOST });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errores.join(" ")).toMatch(/FIRESTORE_EMULATOR_HOST/);
  });

  it("rechaza si falta el emulador de Auth (o viene vacío)", () => {
    const r = validarEntornoEmulador({ FIRESTORE_EMULATOR_HOST: EMULADORES.FIRESTORE_EMULATOR_HOST, FIREBASE_AUTH_EMULATOR_HOST: "  " });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errores.join(" ")).toMatch(/FIREBASE_AUTH_EMULATOR_HOST/);
  });

  it("rechaza un proyecto que no empieza con demo-", () => {
    const r = validarEntornoEmulador({ ...EMULADORES, GCLOUD_PROJECT: "kuadrai-prod" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errores.join(" ")).toMatch(/demo-/);
  });

  it("junta todos los errores", () => {
    const r = validarEntornoEmulador({ GCLOUD_PROJECT: "real" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errores).toHaveLength(3);
  });
});
