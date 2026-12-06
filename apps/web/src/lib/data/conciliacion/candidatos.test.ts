import { describe, expect, it } from "vitest";
import type { Charge, Reconciliation, Receipt, TaxDocument } from "@kuadrai/shared";
import { aplicadoPorObjetivo, construirCandidatos, paresRechazados, patronDesdeNombre } from "./candidatos";
import { idConciliacion } from "./ids";

const T = Date.parse("2026-12-01T15:00:00Z");
const base = (id: string) => ({ id, ownerUid: "u1", creadoEn: T, actualizadoEn: T });

const cobro = (id: string, estado: Charge["estado"], monto: number, origenId = "x"): Charge => ({
  ...base(id),
  referencia: `KUA-${id.toUpperCase().padEnd(6, "X").slice(0, 6)}`,
  provider: "mock",
  monto,
  asunto: "Demo",
  estado,
  origen: { tipo: "manual", id: origenId },
});

const doc = (id: string, extra: Partial<TaxDocument> = {}): TaxDocument => ({
  ...base(id),
  tipo: { clase: "dte", codigo: 33 },
  direccion: "emitido",
  folio: "1234",
  fechaEmision: "2026-11-20",
  contraparteNombre: "Constructora Sur SpA",
  neto: 100_000,
  iva: 19_000,
  exento: 0,
  total: 119_000,
  moneda: "CLP",
  estadoPago: "pendiente",
  origen: "mock",
  ...extra,
});

const boleta = (id: string, conRetencion: boolean): Receipt => ({
  ...base(id),
  tipo: "BHE",
  folio: "77",
  fechaEmision: "2026-11-25",
  bruto: 100_000,
  retencion: 15_250,
  liquido: 84_750,
  tasaBp: 1525,
  conRetencion,
  origen: "mock",
});

const rec = (estado: Reconciliation["estado"], objetivos: Reconciliation["objetivos"], movementIds = ["m1"]): Reconciliation => ({
  ...base(`r-${estado}`),
  movementIds,
  objetivos,
  confianza: 80,
  justificacion: ["x"],
  origen: "auto",
  estado,
});

describe("construirCandidatos", () => {
  it("solo cobros enviados, pendientes o pagados, con saldo", () => {
    const c = construirCandidatos({
      cobros: (["borrador", "enviado", "pendiente", "pagado", "rechazado", "reembolsado", "conciliado", "anulado"] as const).map((e) => cobro(e, e, 10_000)),
      documentos: [],
      boletas: [],
      conciliaciones: [],
    });
    expect(c.map((x) => x.id).sort()).toEqual(["enviado", "pagado", "pendiente"]);
    expect(c[0]).toMatchObject({ tipo: "charge", sentido: "por_cobrar", saldo: 10_000, fecha: "2026-12-01", etiqueta: expect.stringMatching(/^cobro KUA-/) });
  });

  it("descuenta lo aplicado en conciliaciones confirmadas (no en propuestas ni rechazadas)", () => {
    const objetivos = [{ tipo: "taxDocument" as const, id: "f1", montoAplicado: 19_000 }];
    const c = construirCandidatos({ cobros: [], documentos: [doc("f1")], boletas: [], conciliaciones: [rec("confirmado", objetivos), rec("propuesto", objetivos), rec("rechazado", objetivos)] });
    expect(c[0]!.saldo).toBe(100_000);
    // Con pagos previos ya no se ofrece el neto como alternativo.
    expect(c[0]!.montoAlternativo).toBeUndefined();
  });

  it("documentos: dirección, neto alternativo, sin notas de crédito, anulados ni otra moneda", () => {
    const c = construirCandidatos({
      cobros: [],
      documentos: [
        doc("emitida"),
        doc("recibida", { direccion: "recibido" }),
        doc("nc", { tipo: { clase: "dte", codigo: 61 } }),
        doc("anulada", { estadoPago: "anulado" }),
        doc("pagada", { estadoPago: "pagado" }),
        doc("usd", { moneda: "USD" }),
      ],
      boletas: [],
      conciliaciones: [],
    });
    expect(c.map((x) => [x.id, x.sentido])).toEqual([
      ["emitida", "por_cobrar"],
      ["recibida", "por_pagar"],
    ]);
    expect(c[0]!.montoAlternativo).toEqual({ monto: 100_000, motivo: "el neto de la factura folio 1234 (el cliente pudo retener el IVA)" });
    expect(c[1]!.etiqueta).toBe("factura recibida folio 1234");
  });

  it("BHE recibida: el líquido es el monto alternativo", () => {
    const [c] = construirCandidatos({
      cobros: [],
      documentos: [doc("bhe", { tipo: { clase: "honorarios", codigo: "BHE" }, direccion: "recibido", neto: 100_000, iva: 0, total: 100_000, fechaEmision: "2026-11-25" })],
      boletas: [],
      conciliaciones: [],
    });
    expect(c!.montoAlternativo?.monto).toBe(84_750);
  });

  it("boletas: líquido si el cliente retiene, bruto si no", () => {
    const c = construirCandidatos({ cobros: [], documentos: [], boletas: [boleta("con", true), boleta("sin", false)], conciliaciones: [] });
    expect(Object.fromEntries(c.map((x) => [x.id, x.saldo]))).toEqual({ con: 84_750, sin: 100_000 });
  });

  it("un documento o boleta que origina un cobro no compite con él", () => {
    const c = construirCandidatos({ cobros: [cobro("c1", "pendiente", 84_750, "rcpt-1"), cobro("c2", "conciliado", 119_000, "f1")], documentos: [doc("f1")], boletas: [boleta("rcpt-1", true)], conciliaciones: [] });
    expect(c.map((x) => x.id)).toEqual(["c1"]);
  });
});

describe("auxiliares", () => {
  it("aplicadoPorObjetivo y paresRechazados", () => {
    const objetivos = [{ tipo: "charge" as const, id: "c1", montoAplicado: 5_000 }];
    expect(aplicadoPorObjetivo([rec("confirmado", objetivos), rec("confirmado", objetivos)]).get("charge:c1")).toBe(10_000);
    expect([...paresRechazados([rec("rechazado", objetivos)])]).toEqual(["m1|charge:c1"]);
  });

  it("patronDesdeNombre normaliza y descarta nombres vacíos", () => {
    expect(patronDesdeNombre("  Constructora  Súr SpA ")).toBe("CONSTRUCTORA SUR SPA");
    expect(patronDesdeNombre("**")).toBeNull();
    expect(patronDesdeNombre(undefined)).toBeNull();
  });

  it("patronDesdeNombre descarta tokens con forma de RUT o con 6 o más dígitos", () => {
    expect(patronDesdeNombre("CONSTRUCTORA SUR SPA 76.123.456-7")).toBe("CONSTRUCTORA SUR SPA");
    expect(patronDesdeNombre("JUAN PEREZ 12345678-K CTA 000123456789")).toBe("JUAN PEREZ CTA");
    expect(patronDesdeNombre("PEDRO SOTO ***-5")).toBe("PEDRO SOTO");
    expect(patronDesdeNombre("INVERSIONES 2 SPA")).toBe("INVERSIONES 2 SPA");
    expect(patronDesdeNombre("12.345.678-5")).toBeNull();
  });

  it("los cobros conciliados (leídos aparte) también sacan de competencia a su documento", () => {
    const c = construirCandidatos({ cobros: [], documentos: [doc("f1"), doc("f2")], boletas: [], conciliaciones: [], origenesConciliados: ["f1"] });
    expect(c.map((x) => x.id)).toEqual(["f2"]);
  });

  it("marca si el cobro ya está pagado (solo esos pueden conciliarse solos)", () => {
    const c = construirCandidatos({ cobros: [cobro("p", "pagado", 1_000), cobro("e", "enviado", 1_000)], documentos: [], boletas: [], conciliaciones: [] });
    expect(Object.fromEntries(c.map((x) => [x.id, x.cobroPagado]))).toEqual({ p: true, e: false });
  });

  it("idConciliacion es determinista y no depende del orden", () => {
    const a = idConciliacion("u1", ["m2", "m1"], [{ tipo: "taxDocument", id: "f2", montoAplicado: 1 }, { tipo: "taxDocument", id: "f1", montoAplicado: 2 }]);
    const b = idConciliacion("u1", ["m1", "m2"], [{ tipo: "taxDocument", id: "f1", montoAplicado: 2 }, { tipo: "taxDocument", id: "f2", montoAplicado: 1 }]);
    expect(a).toBe(b);
    expect(a).toMatch(/^rc-[0-9a-f]{40}$/);
    expect(idConciliacion("u2", ["m1", "m2"], [{ tipo: "taxDocument", id: "f1", montoAplicado: 2 }])).not.toBe(a);
  });
});
