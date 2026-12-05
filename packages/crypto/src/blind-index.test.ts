import { describe, expect, it } from "vitest";
import { BlindIndexSchema } from "@kuadrai/shared";
import { blindIndex, blindIndexRut } from "./blind-index";

const P1 = "pepper-de-prueba-1-no-secreto-0123456789";
const P2 = "pepper-de-prueba-2-no-secreto-0123456789";

describe("blindIndex", () => {
  it("es determinista y calza con BlindIndexSchema", () => {
    const a = blindIndex("valor", P1);
    expect(a).toBe(blindIndex("valor", P1));
    expect(BlindIndexSchema.safeParse(a).success).toBe(true);
  });

  it("cambia con otro pepper o con otro valor", () => {
    expect(blindIndex("valor", P1)).not.toBe(blindIndex("valor", P2));
    expect(blindIndex("valor", P1)).not.toBe(blindIndex("valor2", P1));
  });

  it("pepper string y bytes equivalentes dan el mismo índice", () => {
    expect(blindIndex("v", new TextEncoder().encode(P1))).toBe(blindIndex("v", P1));
  });

  it("exige pepper de al menos 32 bytes", () => {
    expect(() => blindIndex("v", "")).toThrow("32 bytes");
    expect(() => blindIndex("v", "x".repeat(31))).toThrow("32 bytes");
    expect(() => blindIndex("v", new Uint8Array(31))).toThrow("32 bytes");
    expect(() => blindIndex("v", "x".repeat(32))).not.toThrow();
  });

  it("RUT con y sin puntos (y dv en minúscula) da el mismo índice", () => {
    const base = blindIndexRut("11111111-1", P1);
    expect(blindIndexRut("11.111.111-1", P1)).toBe(base);
    expect(blindIndexRut("111111111", P1)).toBe(base);
    expect(blindIndexRut("10.000.013-k", P1)).toBe(blindIndexRut("10000013-K", P1));
  });

  it("separa dominio: el índice del RUT no es el HMAC del RUT pelado", () => {
    expect(blindIndexRut("11111111-1", P1)).not.toBe(blindIndex("11111111-1", P1));
    expect(blindIndexRut("11111111-1", P1)).toBe(blindIndex("rut:v1:11111111-1", P1));
  });

  it("rechaza RUT inválido", () => {
    expect(() => blindIndexRut("11.111.111-2", P1)).toThrow("RUT inválido");
  });
});
