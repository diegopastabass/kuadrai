import { describe, expect, it } from "vitest";
import type { Obligation, TaxDocument } from "@kuadrai/shared";
import { agruparObligaciones, clasificarVencimiento, diasHasta, hoySantiago, resumenPendientes, textoPlazo } from "./vencimientos";

const HOY = "2026-12-05";
type O = Pick<Obligation, "vencimiento" | "estado">;
const o = (vencimiento: string, estado: Obligation["estado"] = "pendiente"): O => ({ vencimiento, estado });

describe("clasificarVencimiento", () => {
  it("vencida: pendiente con fecha pasada o marcada como vencida", () => {
    expect(clasificarVencimiento(o("2026-12-04"), HOY)).toBe("vencida");
    expect(clasificarVencimiento(o("2026-12-20", "vencida"), HOY)).toBe("vencida");
  });

  it("próxima: de hoy a hoy + 7 días, ambos incluidos", () => {
    expect(clasificarVencimiento(o(HOY), HOY)).toBe("proxima");
    expect(clasificarVencimiento(o("2026-12-12"), HOY)).toBe("proxima");
    expect(clasificarVencimiento(o("2026-12-13"), HOY)).toBe("futura");
  });

  it("pagada manda aunque la fecha haya pasado", () => {
    expect(clasificarVencimiento(o("2026-01-01", "pagada"), HOY)).toBe("pagada");
  });

  it("cruza meses y años", () => {
    expect(diasHasta("2026-12-28", "2027-01-04")).toBe(7);
    expect(clasificarVencimiento(o("2027-01-04"), "2026-12-28")).toBe("proxima");
    expect(diasHasta("2027-03-01", "2027-02-28")).toBe(-1);
  });
});

describe("agruparObligaciones", () => {
  it("agrupa y ordena de lo más urgente a lo menos", () => {
    const g = agruparObligaciones([o("2026-12-10"), o("2026-11-20"), o("2026-12-06"), o("2027-01-20"), o("2026-10-20", "pagada"), o("2026-11-01", "vencida"), o("2026-11-20", "pagada")], HOY);
    expect(g.vencidas.map((x) => x.vencimiento)).toEqual(["2026-11-01", "2026-11-20"]);
    expect(g.proximas.map((x) => x.vencimiento)).toEqual(["2026-12-06", "2026-12-10"]);
    expect(g.futuras.map((x) => x.vencimiento)).toEqual(["2027-01-20"]);
    expect(g.pagadas.map((x) => x.vencimiento)).toEqual(["2026-11-20", "2026-10-20"]);
  });
});

describe("textoPlazo", () => {
  it("en español de Chile", () => {
    expect(textoPlazo(o(HOY), HOY)).toBe("Vence hoy");
    expect(textoPlazo(o("2026-12-06"), HOY)).toBe("Vence mañana");
    expect(textoPlazo(o("2026-12-20"), HOY)).toBe("Vence en 15 días (20-12-2026)");
    expect(textoPlazo(o("2026-12-04"), HOY)).toBe("Venció ayer");
    expect(textoPlazo(o("2026-11-20"), HOY)).toBe("Venció hace 15 días (20-11-2026)");
    expect(textoPlazo(o("2026-11-20", "pagada"), HOY)).toBe("Pagada (vencía el 20-11-2026)");
  });
});

describe("hoySantiago", () => {
  it("usa la zona de Chile, no UTC", () => {
    // 2026-12-06 02:00 UTC = 2026-12-05 23:00 en Santiago (UTC-3 en verano).
    expect(hoySantiago(Date.UTC(2026, 11, 6, 2, 0))).toBe("2026-12-05");
  });
});

describe("resumenPendientes", () => {
  type D = Pick<TaxDocument, "tipo" | "direccion" | "estadoPago" | "total">;
  const d = (p: Partial<D>): D => ({ tipo: { clase: "dte", codigo: 33 }, direccion: "emitido", estadoPago: "pendiente", total: 1000, ...p });

  it("suma por cobrar y por pagar; ignora pagados, anulados, guías y notas de crédito", () => {
    expect(
      resumenPendientes([
        d({ total: 119_000 }),
        d({ total: 50_000, estadoPago: "pagado_parcial" }),
        d({ total: 9_999, estadoPago: "pagado" }),
        d({ total: 7_777, estadoPago: "anulado" }),
        d({ tipo: { clase: "dte", codigo: 52 }, total: 0 }),
        d({ tipo: { clase: "dte", codigo: 61 }, total: 11_900 }),
        d({ direccion: "recibido", tipo: { clase: "honorarios", codigo: "BHE" }, total: 300_000 }),
      ]),
    ).toEqual({ porCobrar: 169_000, documentosPorCobrar: 2, porPagar: 300_000, documentosPorPagar: 1 });
  });
});
