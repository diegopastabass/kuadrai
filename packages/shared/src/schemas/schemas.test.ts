import { describe, expect, it } from "vitest";
import { AgreementSchema, AliasSchema, ChargeSchema, ClpSchema, MandateSchema, RutSchema } from "./index";

const base = { id: "a1", ownerUid: "u1", creadoEn: 1, actualizadoEn: 1 };

describe("contratos Zod", () => {
  it("CLP rechaza decimales", () => {
    expect(ClpSchema.safeParse(1000.5).success).toBe(false);
    expect(ClpSchema.safeParse(-5000).success).toBe(true);
  });
  it("RUT se normaliza y valida", () => {
    expect(RutSchema.parse("12.345.678-5")).toBe("12345678-5");
    expect(RutSchema.safeParse("12.345.678-0").success).toBe(false);
  });
  it("acuerdo válido", () => {
    const r = AgreementSchema.safeParse({
      ...base, freelancerUid: "u1", clienteId: "c1", servicio: "Web Panadería Rosa",
      tarifa: { unidad: "proyecto", monto: 600000 }, periodo: { desde: "2026-12-01", hasta: "2026-12-31" },
      clienteRetiene: true, estado: "activo", origen: "chat",
    });
    expect(r.success).toBe(true);
  });
  it("cobro con monto decimal es inválido", () => {
    const r = ChargeSchema.safeParse({
      ...base, referencia: "KUA-0001", provider: "mock", monto: 12000.5, asunto: "3 tortas",
      estado: "enviado", origen: { tipo: "venta_chat", id: "v1" },
    });
    expect(r.success).toBe(false);
  });
  it("mandato exige al menos una operación y contraparte", () => {
    const r = MandateSchema.safeParse({
      ...base, operaciones: [], contraparteIds: [], maxPorOperacion: 1, maxTotal: 1,
      vigenteHasta: "2026-12-31", proposito: "x", firma: "jws", estado: "vigente", textoLegible: "x",
    });
    expect(r.success).toBe(false);
  });
  it("alias acepta @handle o +569, no otra cosa", () => {
    const ok = { ...base, nombreVisible: "Camila", destinoUltimos4: "1234", verificado: true,
      destinoSealed: { v: 1, ct: "", iv: "", tag: "", wrappedDek: "", kmsKeyVersion: "1" } };
    expect(AliasSchema.safeParse({ ...ok, handle: "@camila" }).success).toBe(true);
    expect(AliasSchema.safeParse({ ...ok, handle: "+56912345678" }).success).toBe(true);
    expect(AliasSchema.safeParse({ ...ok, handle: "camila" }).success).toBe(false);
  });
});
