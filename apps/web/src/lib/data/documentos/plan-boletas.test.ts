/**
 * T-46: plan puro de `receipts` desde una fuente SII. `emisorRutIndex` debe ser
 * exactamente `blindIndexRut(rutEmisor, pepper)` (la misma función que
 * `titularRutIndex` de la cuenta de cobro) y faltar cuando el emisor no está
 * verificado o viene del RCV.
 */
import { describe, expect, it, vi } from "vitest";
import { blindIndexRut } from "@kuadrai/crypto";
import type { BoletaHonorariosSii } from "@kuadrai/integrations/sii";
import { calcularDv, calcularRetencion, ReceiptSchema, tasaRetencionBp, type DocumentoSii } from "@kuadrai/shared";
import { idBoletaSii } from "./ids";
import { indiceEmisor, planificarBoletas } from "./plan-boletas";

const UID = "u-diego";
const T = Date.UTC(2026, 11, 5, 15);
/** Pepper sintético de prueba (≥ 32 bytes). */
const PEPPER = "pepper-de-prueba-t46-blind-index-0123456789";
const pepper = () => PEPPER;

const rut = (cuerpo: number) => `${cuerpo}-${calcularDv(cuerpo)}`;
const RUT_EMISOR = rut(15_222_333);
const RUT_OTRO = rut(16_444_555);

function doc(extra: Partial<DocumentoSii> = {}): DocumentoSii {
  return {
    tipo: { clase: "honorarios", codigo: "BHE" },
    direccion: "emitido",
    folio: "1201",
    fechaEmision: "2026-11-10",
    contraparteNombre: "Agencia Digital Copihue SpA",
    neto: 500_000,
    iva: 0,
    exento: 0,
    total: 500_000,
    moneda: "CLP",
    estadoPago: "pendiente",
    origen: "mock",
    ...extra,
  } as DocumentoSii;
}

function boleta(extra: Partial<BoletaHonorariosSii> = {}, d: Partial<DocumentoSii> = {}): BoletaHonorariosSii {
  return { documento: doc(d), rutEmisor: RUT_EMISOR, emisorVerificado: true, conRetencion: true, ...extra };
}

describe("planificarBoletas: emisorRutIndex", () => {
  it("es igual a blindIndexRut del emisor con el pepper de blind index", () => {
    const p = planificarBoletas(UID, [boleta()], pepper, [], T);
    expect(p.boletas).toHaveLength(1);
    const r = p.boletas[0]!;
    expect(r.emisorRutIndex).toBe(blindIndexRut(RUT_EMISOR, PEPPER));
    expect(ReceiptSchema.safeParse(r).success).toBe(true);
    expect(p.sinEmisor).toBe(0);
  });

  it.each([
    ["con puntos", RUT_EMISOR.replace(/^(\d{2})(\d{3})(\d{3})/, "$1.$2.$3")],
    ["sin guion", RUT_EMISOR.replace("-", "")],
    ["con espacios", `  ${RUT_EMISOR} `],
  ])("el mismo RUT %s da el mismo índice (normaliza antes de indexar)", (_c, variante) => {
    const p = planificarBoletas(UID, [boleta({ rutEmisor: variante })], pepper, [], T);
    expect(p.boletas[0]!.emisorRutIndex).toBe(blindIndexRut(RUT_EMISOR, PEPPER));
  });

  it("cero a la izquierda: con 8 dígitos indexa igual; con 9 dígitos el RUT es inválido y no hay índice", () => {
    const corto = rut(7_654_321);
    expect(planificarBoletas(UID, [boleta({ rutEmisor: `0${corto}` })], pepper, [], T).boletas[0]!.emisorRutIndex).toBe(blindIndexRut(corto, PEPPER));
    expect(planificarBoletas(UID, [boleta({ rutEmisor: `0${RUT_EMISOR}` })], pepper, [], T).boletas[0]).not.toHaveProperty("emisorRutIndex");
  });

  it("K minúscula indexa igual que la mayúscula", () => {
    let n = 20_000_000;
    while (calcularDv(n) !== "K") n++;
    const a = planificarBoletas(UID, [boleta({ rutEmisor: `${n}-k` })], pepper, [], T).boletas[0]!;
    expect(a.emisorRutIndex).toBe(blindIndexRut(`${n}-K`, PEPPER));
  });

  it("emisor distinto del titular: el índice no calza con el del titular (el PayOut lo rechaza)", () => {
    const r = planificarBoletas(UID, [boleta()], pepper, [], T).boletas[0]!;
    const titularRutIndex = blindIndexRut(RUT_OTRO, PEPPER);
    expect(r.emisorRutIndex).not.toBe(titularRutIndex);
  });

  it("otro pepper da otro índice (no se mezcla con el pepper de tokens)", () => {
    const r = planificarBoletas(UID, [boleta()], () => "x".repeat(32), [], T).boletas[0]!;
    expect(r.emisorRutIndex).not.toBe(blindIndexRut(RUT_EMISOR, PEPPER));
  });

  it.each([
    ["no verificado", { emisorVerificado: false }],
    ["sin RUT", { rutEmisor: null }],
    ["RUT inválido por módulo 11", { rutEmisor: RUT_EMISOR.slice(0, -1) + (RUT_EMISOR.endsWith("0") ? "1" : "0") }],
    ["cuerpo 0", { rutEmisor: "0-0" }],
    ["RUT con fórmula", { rutEmisor: `=${RUT_EMISOR}` }],
  ] as const)("%s: la boleta se crea SIN índice (falla cerrado en el PayOut)", (_c, extra) => {
    const p = planificarBoletas(UID, [boleta(extra)], pepper, [], T);
    expect(p.boletas).toHaveLength(1);
    expect(p.boletas[0]).not.toHaveProperty("emisorRutIndex");
    expect(p.sinEmisor).toBe(1);
  });

  it("RCV (columnas no verificadas): sin índice aunque la fuente diga que verificó", () => {
    const p = planificarBoletas(UID, [boleta({}, { origen: "rcv_archivo" })], pepper, [], T);
    expect(p.boletas[0]).toMatchObject({ origen: "rcv_archivo" });
    expect(p.boletas[0]).not.toHaveProperty("emisorRutIndex");
    expect(indiceEmisor(boleta({}, { origen: "rcv_archivo" }), pepper)).toBeUndefined();
  });

  it("no pide el pepper si no hay emisor verificado (fuera del emulador el pepper puede no existir)", () => {
    const p = vi.fn(() => {
      throw new Error("KUADRAI_PEPPER_BLIND_INDEX no configurado");
    });
    expect(planificarBoletas(UID, [boleta({ emisorVerificado: false }), boleta({ rutEmisor: null }, { folio: "2" })], p, [], T).boletas).toHaveLength(2);
    expect(p).not.toHaveBeenCalled();
  });

  it("el RUT nunca queda en claro en la boleta", () => {
    const r = planificarBoletas(UID, [boleta()], pepper, [], T).boletas[0]!;
    expect(JSON.stringify(r)).not.toContain(RUT_EMISOR.split("-")[0]);
  });
});

describe("planificarBoletas: qué boletas se crean", () => {
  it("monto: bruto = neto del documento; retención y líquido con la tasa vigente a la fecha", () => {
    const r = planificarBoletas(UID, [boleta()], pepper, [], T).boletas[0]!;
    const tasa = tasaRetencionBp("2026-11-10");
    expect(r).toMatchObject({ ...calcularRetencion(500_000, tasa), tasaBp: tasa, conRetencion: true, tipo: "BHE", folio: "1201", fechaEmision: "2026-11-10" });
    expect(r.bruto).toBe(r.retencion + r.liquido);
    for (const m of [r.bruto, r.retencion, r.liquido]) expect(Number.isSafeInteger(m)).toBe(true);
    expect(r).toMatchObject({ id: idBoletaSii(UID, "mock", "BHE", "1201"), ownerUid: UID, creadoEn: T, actualizadoEn: T });
    expect(r).not.toHaveProperty("agreementId");
    expect(r).not.toHaveProperty("cruce");
  });

  it("sin retención del cliente queda conRetencion false (el pago esperado es el bruto)", () => {
    expect(planificarBoletas(UID, [boleta({ conRetencion: false })], pepper, [], T).boletas[0]).toMatchObject({ conRetencion: false });
  });

  it.each([
    ["BTE", { tipo: { clase: "honorarios", codigo: "BTE" } }],
    ["BHE recibida", { direccion: "recibido" }],
    ["anulada", { estadoPago: "anulado" }],
    ["bruto 0", { neto: 0, total: 0 }],
    ["factura (DTE 33)", { tipo: { clase: "dte", codigo: 33 } }],
    ["origen manual", { origen: "manual" }],
    ["origen ocr", { origen: "ocr" }],
  ] as const)("ignora %s", (_c, d) => {
    expect(planificarBoletas(UID, [boleta({}, d as Partial<DocumentoSii>)], pepper, [], T).boletas).toEqual([]);
  });

  it("duplicada en el mismo lote: queda la primera y se cuenta", () => {
    const p = planificarBoletas(UID, [boleta(), boleta({ conRetencion: false })], pepper, [], T);
    expect(p.boletas).toHaveLength(1);
    expect(p.boletas[0]!.conRetencion).toBe(true);
    expect(p.duplicadas).toBe(1);
  });

  it("ya existe una boleta del dueño con el mismo tipo y folio y otro id (p. ej. del seed): no se duplica", () => {
    const p = planificarBoletas(UID, [boleta()], pepper, [{ id: "rcpt-diego-001", tipo: "BHE", folio: "1201" }], T);
    expect(p.boletas).toEqual([]);
    expect(p.duplicadas).toBe(1);
  });

  it("ya existe con el mismo id (sincronización anterior): no se reescribe ni cuenta como duplicada", () => {
    const id = idBoletaSii(UID, "mock", "BHE", "1201");
    const p = planificarBoletas(UID, [boleta()], pepper, [{ id, tipo: "BHE", folio: "1201" }], T);
    expect(p).toEqual({ boletas: [], sinEmisor: 0, duplicadas: 0 });
  });

  it("mismo folio pero otro tipo existente (BTE) sí se crea", () => {
    const p = planificarBoletas(UID, [boleta()], pepper, [{ id: "x", tipo: "BTE", folio: "1201" }], T);
    expect(p.boletas).toHaveLength(1);
  });

  it("el id es determinista por dueño, origen y folio, y no expone folio ni uid", () => {
    expect(idBoletaSii(UID, "mock", "BHE", "1201")).toBe(idBoletaSii(UID, "mock", "BHE", "1201"));
    expect(idBoletaSii(UID, "mock", "BHE", "1201")).not.toBe(idBoletaSii("u-otra", "mock", "BHE", "1201"));
    expect(idBoletaSii(UID, "mock", "BHE", "1201")).toMatch(/^mock-rcpt-[0-9a-f]{32}$/);
  });
});
