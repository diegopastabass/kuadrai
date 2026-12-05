import { describe, expect, it } from "vitest";
import { CrearCobroInputSchema, mapearEstadoProveedor, verificarPago } from "./index";

describe("PaymentProvider", () => {
  it("mapea estados de Payku", () => {
    expect(mapearEstadoProveedor("register")).toBe("pendiente");
    expect(mapearEstadoProveedor("success")).toBe("pagado");
    expect(mapearEstadoProveedor("refunded partial")).toBe("reembolsado");
  });
  it("verificarPago exige referencia, monto, moneda y success", () => {
    const base = { providerId: "trx1", estado: "success" as const, referencia: "KUA-0001", monto: 18000, moneda: "CLP" as const };
    const cobro = { referencia: "KUA-0001", monto: 18000, providerId: "trx1" };
    expect(verificarPago(cobro, base)).toEqual({ ok: true });
    expect(verificarPago(cobro, { ...base, monto: 17999 })).toEqual({ ok: false, motivo: "monto" });
    expect(verificarPago(cobro, { ...base, referencia: "KUA-0002" })).toEqual({ ok: false, motivo: "referencia" });
    expect(verificarPago(cobro, { ...base, estado: "pending" })).toEqual({ ok: false, motivo: "estado" });
    expect(verificarPago(cobro, { ...base, providerId: "trx2" })).toEqual({ ok: false, motivo: "proveedor" });
  });
  it("la referencia no admite caracteres raros y el monto es entero positivo", () => {
    const ok = { referencia: "KUA-0001", monto: 1000, asunto: "x", emailPagador: "a@b.cl", urlRetorno: "https://k.cl/r" };
    expect(CrearCobroInputSchema.safeParse(ok).success).toBe(true);
    expect(CrearCobroInputSchema.safeParse({ ...ok, referencia: "KUA 0001;" }).success).toBe(false);
    expect(CrearCobroInputSchema.safeParse({ ...ok, monto: 0 }).success).toBe(false);
    expect(CrearCobroInputSchema.safeParse({ ...ok, monto: 10.5 }).success).toBe(false);
  });
});
