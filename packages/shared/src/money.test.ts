import { describe, expect, it } from "vitest";
import { clp } from "./money";

describe("CLP", () => {
  it("acepta enteros", () => expect(clp(238000)).toBe(238000));
  it("rechaza decimales", () => expect(() => clp(10.5)).toThrow(RangeError));
});
