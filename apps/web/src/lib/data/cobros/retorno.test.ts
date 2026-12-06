import { describe, expect, it } from "vitest";
import { decidirProxy, esRutaProtegida } from "../../auth/politica";
import { RUTA_PAGO_EXITOSO, RUTA_PAGO_RECHAZADO, TEXTOS_RETORNO, urlRetornoPago } from "./retorno";

describe("rutas de regreso desde Payku", () => {
  it("son públicas: el pagador sin sesión no termina en el login", () => {
    for (const ruta of [RUTA_PAGO_EXITOSO, RUTA_PAGO_RECHAZADO]) {
      expect(esRutaProtegida(ruta)).toBe(false);
      expect(decidirProxy({ pathname: ruta, search: "?order=KUA-ABC234", tieneCookie: false })).toEqual({ tipo: "seguir" });
    }
  });

  it("no chocan con /pagos (protegida)", () => {
    expect(esRutaProtegida("/pagos")).toBe(true);
    expect(RUTA_PAGO_EXITOSO.startsWith("/pagos")).toBe(false);
  });

  it("urlRetornoPago cabe en el máximo de Payku (200)", () => {
    const u = urlRetornoPago("https://kuadrai--kuadrai.us-central1.hosted.app");
    expect(u).toBe("https://kuadrai--kuadrai.us-central1.hosted.app/pago/exitoso");
    expect(u.length).toBeLessThanOrEqual(200);
  });

  it("los textos son neutros: no afirman 'pagado' ni llevan montos", () => {
    const todo = JSON.stringify(TEXTOS_RETORNO).toLowerCase();
    expect(todo).not.toMatch(/\$\s?\d|\bclp\b|pago exitoso|pagado con éxito/);
  });
});
