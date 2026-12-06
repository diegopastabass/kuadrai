import { describe, expect, it } from "vitest";
import { calcularDv, esRutValido, normalizarRut } from "./rut";

describe("RUT módulo 11", () => {
  it("calcula el dígito verificador", () => {
    expect(calcularDv(11111111)).toBe("1");
    expect(calcularDv(12345678)).toBe("5");
    expect(calcularDv(76086428)).toBe("5");
  });
  it("valida con y sin puntos", () => {
    expect(esRutValido("12.345.678-5")).toBe(true);
    expect(esRutValido("12345678-5")).toBe(true);
    expect(esRutValido("0-0")).toBe(false);
    expect(esRutValido("00.000.000-0")).toBe(false);
    expect(esRutValido("12.345.678-K")).toBe(false);
  });
  it("rechaza formatos inválidos", () => {
    expect(normalizarRut("abc")).toBeNull();
    expect(esRutValido("")).toBe(false);
  });
});
