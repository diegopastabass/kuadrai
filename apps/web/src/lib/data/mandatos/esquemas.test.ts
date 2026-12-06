import { describe, expect, it } from "vitest";
import { limpiarNombreVisible, nombreCorto } from "./esquemas";

describe("limpiarNombreVisible (auditoría T-54)", () => {
  it("toma el primer tramo y quita control, bidi y ancho cero", () => {
    expect(limpiarNombreVisible("Camila · Cerámica")).toBe("Camila");
    expect(limpiarNombreVisible("Cam\u202Eila\u200B\u2066\u0007")).toBe("Camila");
    expect(limpiarNombreVisible("\uFEFF  Pedro  ")).toBe("Pedro");
    expect(limpiarNombreVisible(undefined)).toBe("");
  });

  it("nombreCorto usa el mismo saneo y cae en un texto neutro si queda vacío", () => {
    expect(nombreCorto("\u202E\u200F")).toBe("tu prestador");
    expect(nombreCorto("Josefa\u202D · Diseño")).toBe("Josefa");
  });
});
