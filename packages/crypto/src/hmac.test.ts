import { describe, expect, it } from "vitest";
import { firmasIguales, hmacHex } from "./hmac";

describe("hmac", () => {
  it("compara firmas en tiempo constante", () => {
    const f = hmacHex("pepper", "token");
    expect(firmasIguales(f, hmacHex("pepper", "token"))).toBe(true);
    expect(firmasIguales(f, hmacHex("pepper", "otro"))).toBe(false);
    expect(firmasIguales(f, "abcd")).toBe(false);
  });
});

describe("firmasIguales: formato estricto", () => {
  const f = hmacHex("pepper", "token");

  it("dos cadenas vacías no son iguales", () => {
    expect(firmasIguales("", "")).toBe(false);
  });

  it("cadenas no hex no son iguales", () => {
    const noHex = "zz".repeat(32);
    expect(firmasIguales(noHex, noHex)).toBe(false);
    expect(firmasIguales("hola", "hola")).toBe(false);
  });

  it("una firma válida seguida de basura no es igual", () => {
    expect(firmasIguales(f, `${f}zz`)).toBe(false);
    expect(firmasIguales(`${f}zz`, f)).toBe(false);
    expect(firmasIguales(`${f}00`, `${f}00`)).toBe(false);
  });

  it("acepta mayúsculas", () => {
    expect(firmasIguales(f, f.toUpperCase())).toBe(true);
  });
});
