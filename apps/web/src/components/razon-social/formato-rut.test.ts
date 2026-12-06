import { describe, expect, it } from "vitest";
import { formatearRutEnEscritura } from "./formato-rut";

describe("formatearRutEnEscritura", () => {
  it.each([
    ["", ""],
    ["1", "1"],
    ["12", "1-2"],
    ["123456789", "12.345.678-9"],
    ["12.345.678-9", "12.345.678-9"],
    ["7654321k", "7.654.321-K"],
    ["76k54321k", "7.654.321-K"],
    ["12 345 678 9 extra", "12.345.678-9"],
    ["1234567890123", "12.345.678-9"],
  ])("%s → %s", (entrada, esperado) => {
    expect(formatearRutEnEscritura(entrada)).toBe(esperado);
  });
});
