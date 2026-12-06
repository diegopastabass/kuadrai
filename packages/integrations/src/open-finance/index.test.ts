import { describe, expect, it } from "vitest";
import { crearOpenFinanceProvider, MockOpenFinanceAdapter, OpenFinanceNoConfiguradoError } from "./index";

const opciones = { verificarConsentimiento: () => null };

describe("crearOpenFinanceProvider (T-49: el mock en la plataforma)", () => {
  it("fuera de la plataforma (tests, emuladores, local) devuelve el mock", () => {
    expect(crearOpenFinanceProvider({}, opciones)).toBeInstanceOf(MockOpenFinanceAdapter);
    expect(crearOpenFinanceProvider({ KUADRAI_DEMO: "0" }, opciones)).toBeInstanceOf(MockOpenFinanceAdapter);
  });

  it.each([
    ["K_SERVICE", { K_SERVICE: "web" }],
    ["FIREBASE_APP_HOSTING", { FIREBASE_APP_HOSTING: "1" }],
    ["RENDER", { RENDER: "true" }],
  ])("en la plataforma (%s) sin KUADRAI_DEMO falla cerrado", (_n, env) => {
    expect(() => crearOpenFinanceProvider(env, opciones)).toThrow(OpenFinanceNoConfiguradoError);
  });

  it.each(["", "0", "true", "TRUE", " 1", "1 ", "yes"])("en la plataforma, KUADRAI_DEMO=%j no basta (solo \"1\" exacto)", (valor) => {
    expect(() => crearOpenFinanceProvider({ K_SERVICE: "web", KUADRAI_DEMO: valor }, opciones)).toThrow(OpenFinanceNoConfiguradoError);
  });

  it("en la plataforma con KUADRAI_DEMO=1 devuelve el mock", () => {
    const p = crearOpenFinanceProvider({ K_SERVICE: "web", FIREBASE_APP_HOSTING: "1", KUADRAI_DEMO: "1" }, opciones);
    expect(p).toBeInstanceOf(MockOpenFinanceAdapter);
    expect(p.nombre).toBe("mock");
  });
});
