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
