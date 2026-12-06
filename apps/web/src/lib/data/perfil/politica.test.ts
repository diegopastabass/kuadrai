import { describe, expect, it } from "vitest";
import { registroAbierto } from "./politica";

const EMULADOR = { NODE_ENV: "test", FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099", GCLOUD_PROJECT: "demo-kuadrai" };
const NUBE = { NODE_ENV: "production", K_SERVICE: "kuadrai-web", GCLOUD_PROJECT: "kuadrai" };

describe("registroAbierto", () => {
  it("abierto en el emulador", () => {
    expect(registroAbierto(EMULADOR)).toBe(true);
  });

  it("cerrado en la nube sin la variable (falla cerrado)", () => {
    expect(registroAbierto(NUBE)).toBe(false);
    expect(registroAbierto({ ...NUBE, FIREBASE_APP_HOSTING: "1", K_SERVICE: undefined })).toBe(false);
  });

  it("en la nube solo abre con KUADRAI_REGISTRO_ABIERTO exactamente \"1\"", () => {
    expect(registroAbierto({ ...NUBE, KUADRAI_REGISTRO_ABIERTO: "1" })).toBe(true);
    for (const v of ["true", "yes", " 1", "1 ", "0", ""]) {
      expect(registroAbierto({ ...NUBE, KUADRAI_REGISTRO_ABIERTO: v })).toBe(false);
    }
  });

  it("configuración insegura de emuladores (en la plataforma o con proyecto real) lo niega", () => {
    expect(registroAbierto({ ...EMULADOR, K_SERVICE: "x" })).toBe(false);
    expect(registroAbierto({ ...EMULADOR, GCLOUD_PROJECT: "kuadrai" })).toBe(false);
  });

  it("producción local contra un proyecto real: cerrado salvo la variable", () => {
    const local = { NODE_ENV: "production", GCLOUD_PROJECT: "kuadrai" };
    expect(registroAbierto(local)).toBe(false);
    expect(registroAbierto({ ...local, KUADRAI_REGISTRO_ABIERTO: "1" })).toBe(true);
  });
});
