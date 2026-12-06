import { describe, expect, it } from "vitest";
import { asignarCobros, asuntoCobroBoleta, montoACobrar, puedeCobrarBoleta, type BoletaParaCobro, type CobroDeAcuerdo } from "./cobro-boleta";

const boleta = (id: string, fechaEmision: string, liquido: number, extra: Partial<BoletaParaCobro> = {}) => ({
  id,
  fechaEmision,
  creadoEn: 0,
  conRetencion: true,
  liquido,
  bruto: liquido + 1000,
  cruce: { estado: "calza" as const, diferencias: [] },
  ...extra,
});
const cobro = (id: string, monto: number, estado: CobroDeAcuerdo["estado"], creadoEn = 1): CobroDeAcuerdo => ({ id, referencia: `KDR-${id}`, monto, estado, creadoEn });

describe("montoACobrar", () => {
  it("líquido con retención, bruto sin ella", () => {
    expect(montoACobrar({ conRetencion: true, liquido: 216_112, bruto: 255_000 })).toBe(216_112);
    expect(montoACobrar({ conRetencion: false, liquido: 216_112, bruto: 255_000 })).toBe(255_000);
  });
});

describe("asignarCobros y puedeCobrarBoleta", () => {
  it("boleta que calza y sin cobro: se puede cobrar por el líquido", () => {
    const b = boleta("r1", "2026-12-02", 216_112);
    const asig = asignarCobros([b], []);
    expect(puedeCobrarBoleta(b, asig)).toEqual({ ok: true, monto: 216_112 });
  });

  it("un cobro vivo del mismo monto la deja cobrada (no se crea un segundo)", () => {
    const b = boleta("r1", "2026-12-02", 216_112);
    for (const estado of ["borrador", "enviado", "pendiente", "pagado", "conciliado"] as const) {
      const r = puedeCobrarBoleta(b, asignarCobros([b], [cobro("c1", 216_112, estado)]));
      expect(r).toMatchObject({ ok: false, motivo: "ya_cobrada", cobro: { id: "c1" } });
    }
  });

  it("cobros anulados, rechazados o reembolsados no cuentan", () => {
    const b = boleta("r1", "2026-12-02", 216_112);
    for (const estado of ["anulado", "rechazado", "reembolsado"] as const) {
      expect(puedeCobrarBoleta(b, asignarCobros([b], [cobro("c1", 216_112, estado)])).ok).toBe(true);
    }
  });

  it("dos boletas del mismo monto y un cobro: la más antigua queda cobrada y la nueva libre", () => {
    const vieja = boleta("r-vieja", "2026-11-01", 100_000);
    const nueva = boleta("r-nueva", "2026-12-01", 100_000);
    const asig = asignarCobros([nueva, vieja], [cobro("c1", 100_000, "pagado")]);
    expect(puedeCobrarBoleta(vieja, asig).ok).toBe(false);
    expect(puedeCobrarBoleta(nueva, asig)).toEqual({ ok: true, monto: 100_000 });
  });

  it("una boleta vieja que no calza no absorbe el cobro de la que calza (sin duplicar)", () => {
    const vieja = boleta("r-vieja", "2026-11-01", 100_000, { cruce: { estado: "no_calza", diferencias: ["x"] } });
    const buena = boleta("r-buena", "2026-12-01", 100_000);
    const asig = asignarCobros([vieja, buena], [cobro("c1", 100_000, "enviado")]);
    expect(puedeCobrarBoleta(buena, asig)).toMatchObject({ ok: false, motivo: "ya_cobrada" });
  });

  it("un cobro de otro monto no ocupa la boleta", () => {
    const b = boleta("r1", "2026-12-02", 216_112);
    expect(puedeCobrarBoleta(b, asignarCobros([b], [cobro("c1", 108_056, "enviado")])).ok).toBe(true);
  });

  it("boleta que no calza, sin cruzar o sin acuerdo: no se cobra", () => {
    for (const cruce of [{ estado: "no_calza" as const, diferencias: ["x"] }, undefined, { estado: "sin_acuerdo" as const, diferencias: [] }]) {
      const b = { ...boleta("r1", "2026-12-02", 216_112), cruce };
      expect(puedeCobrarBoleta(b, asignarCobros([b], []))).toEqual({ ok: false, motivo: "no_calza" });
    }
  });
});

describe("asuntoCobroBoleta", () => {
  it("incluye servicio y folio, y respeta el máximo de 200", () => {
    expect(asuntoCobroBoleta(" Portal ", { tipo: "BHE", folio: "817" })).toBe("Honorarios Portal · BHE folio 817");
    expect(asuntoCobroBoleta("x".repeat(300), { tipo: "BHE", folio: "1" })).toHaveLength(200);
  });
});
