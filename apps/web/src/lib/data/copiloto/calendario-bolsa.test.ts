import { describe, expect, it } from "vitest";
import { clp, siguienteHabil, type Receipt, type SavingsGoal } from "@kuadrai/shared";
import { TEXTO_IMPUTACION_RENTA, resumirCuentas } from "@/lib/data/mis-cuentas/resumen";
import { bolsaSinCambios, calcularBolsa, documentoBolsa, idBolsa } from "./bolsa";
import { MAX_HITOS, MIN_HITOS, calendarioTributario, finDeMes, mesSiguiente } from "./calendario";
import { CASOS_RETENCION, NOTA_SIN_INICIO, casoDe } from "./quien-retiene";

const T0 = 1_780_000_000_000;

function recibo(folio: string, fecha: string, bruto: number, conRetencion: boolean): Receipt {
  const tasaBp = fecha < "2027" ? 1525 : 1600;
  const retencion = Math.round((bruto * tasaBp) / 10000);
  return {
    id: `r-${folio}`,
    ownerUid: "u-yo",
    creadoEn: T0,
    actualizadoEn: T0,
    tipo: "BHE",
    folio,
    fechaEmision: fecha,
    bruto: clp(bruto),
    retencion: clp(retencion),
    liquido: clp(bruto - retencion),
    tasaBp,
    conRetencion,
    origen: "manual",
  };
}

const resumen = (hoy: string, boletas: Receipt[]) => resumirCuentas({ hoy, documentos: [], boletas, obligaciones: [], acuerdos: [], servicios: [] });

describe("bolsa de impuestos (pura)", () => {
  const boletas = [
    recibo("1", "2026-11-10", 200_000, false),
    recibo("2", "2026-11-25", 100_001, false),
    recibo("3", "2026-12-02", 400_000, false),
    recibo("4", "2026-12-03", 1_000_000, true),
    recibo("5", "2026-10-10", 300_000, false),
  ];

  it("meta = PPM de los F29 que aún no vencen (un redondeo por mes)", () => {
    const b = calcularBolsa(resumen("2026-12-05", boletas));
    // Nov: round(300.001 × 15,25 %) = 45.750; Dic: 61.000. Octubre ya venció (F29 el 20-11).
    expect(b.pendientes).toEqual([
      { periodo: "2026-11", vence: "2026-12-21", monto: 45_750 },
      { periodo: "2026-12", vence: "2027-01-20", monto: 61_000 },
    ]);
    expect(b.meta).toBe(106_750);
    expect(b.proximoVencimiento).toBe("2026-12-21");
    expect(b.ppmDelAnio).toBe(45_750 + 61_000 + 45_750);
    expect(b.fuente).toContain("Ley 21.133");
  });

  it("sin boletas sin retención la meta es 0", () => {
    const b = calcularBolsa(resumen("2026-12-05", [recibo("4", "2026-12-03", 1_000_000, true)]));
    expect(b.meta).toBe(0);
    expect(b.proximoVencimiento).toBeUndefined();
  });

  it("documento savingsGoals automático que conserva acumulado y creadoEn", () => {
    const calc = calcularBolsa(resumen("2026-12-05", boletas));
    const nuevo = documentoBolsa("u-yo", calc, null, T0);
    expect(nuevo).toMatchObject({ id: idBolsa("u-yo"), ownerUid: "u-yo", meta: 106_750, acumulado: 0, automatica: "bolsa_impuestos", fechaObjetivo: "2026-12-21" });
    const previo: SavingsGoal = { ...nuevo, creadoEn: 1, acumulado: clp(20_000), meta: clp(5) };
    const actualizado = documentoBolsa("u-yo", calc, previo, T0 + 1);
    expect(actualizado).toMatchObject({ creadoEn: 1, actualizadoEn: T0 + 1, acumulado: 20_000, meta: 106_750 });
    expect(bolsaSinCambios(previo, actualizado)).toBe(false);
    expect(bolsaSinCambios(actualizado, documentoBolsa("u-yo", calc, actualizado, T0 + 2))).toBe(true);
  });
});

describe("calendario tributario", () => {
  it("utilidades de mes", () => {
    expect(mesSiguiente("2026-12")).toBe("2027-01");
    expect(finDeMes("2026-12")).toBe("2026-12-31");
    expect(finDeMes("2028-02")).toBe("2028-02-29");
  });

  it("entre 3 y 6 hitos, ordenados, desde hoy, con PPM, F29, fin de mes y renta", () => {
    const hitos = calendarioTributario(resumen("2026-12-05", [recibo("1", "2026-11-10", 200_000, false)]));
    expect(hitos.length).toBeGreaterThanOrEqual(MIN_HITOS);
    expect(hitos.length).toBeLessThanOrEqual(MAX_HITOS);
    expect(hitos.map((h) => h.fecha)).toEqual([...hitos.map((h) => h.fecha)].sort());
    expect(hitos.every((h) => h.fecha >= "2026-12-05" && h.fuente.length > 0)).toBe(true);
    const tipos = hitos.map((h) => h.tipo);
    expect(tipos).toContain("ppm");
    expect(tipos).toContain("fin_mes");
    const ppm = hitos.find((h) => h.tipo === "ppm");
    expect(ppm).toMatchObject({ fecha: "2026-12-21", monto: 30_500 });
    expect(ppm?.detalle).toContain("cotizaciones previsionales (si te corresponden)");
    // F29 de diciembre sin PPM: aviso con la fecha del día 20 (hábil).
    expect(hitos.find((h) => h.id === "f29:2026-12")?.fecha).toBe("2027-01-20");
    // Diciembre: cambio de tasa el 1 de enero.
    expect(hitos.find((h) => h.tipo === "cambio_tasa")?.fecha).toBe("2027-01-01");
  });

  it("incluye la Operación Renta cuando está cerca y no promete devolución", () => {
    const hitos = calendarioTributario(resumen("2027-03-25", [recibo("1", "2026-11-10", 200_000, true)]));
    const renta = hitos.filter((h) => h.tipo === "renta");
    expect(renta.map((h) => h.fecha)).toEqual(["2027-04-01", "2027-04-30"]);
    expect(renta[0]?.detalle).toContain(TEXTO_IMPUTACION_RENTA);
    expect(renta.map((h) => h.detalle).join(" ")).not.toMatch(/te devolver[áa]n/i);
  });

  it("el fin de la Operación Renta pasa al hábil siguiente si el 30 de abril es inhábil", () => {
    // 2028-04-30 es domingo.
    const hitos = calendarioTributario(resumen("2028-04-10", []));
    const fin = hitos.find((h) => h.id === "renta_fin:2028");
    expect(fin?.fecha).toBe(siguienteHabil("2028-04-30"));
    expect((fin?.fecha ?? "") > "2028-04-30").toBe(true);
  });

  it("siempre hay al menos 3 hitos aunque no haya boletas", () => {
    for (const hoy of ["2026-01-15", "2026-04-29", "2026-07-31", "2026-12-31"]) {
      const n = calendarioTributario(resumen(hoy, [])).length;
      expect(n).toBeGreaterThanOrEqual(MIN_HITOS);
      expect(n).toBeLessThanOrEqual(MAX_HITOS);
    }
  });
});

describe("¿quién me retiene?", () => {
  it("cada caso dice si retiene y qué hacer", () => {
    expect(casoDe("empresa").retiene).toBe("si");
    expect(casoDe("institucion_publica").retiene).toBe("si");
    expect(casoDe("con_contabilidad").retiene).toBe("si");
    expect(casoDe("persona_sin_contabilidad").retiene).toBe("no");
    expect(casoDe("persona_sin_contabilidad").queHaces).toContain("PPM");
    expect(casoDe("no_se").retiene).toBe("revisar");
    expect(CASOS_RETENCION.every((c) => c.explicacion && c.queHaces)).toBe(true);
    expect(casoDe("no_se").explicacion).toContain("Si tiene RUT de persona jurídica (empresa), está obligada a retener.");
    expect(NOTA_SIN_INICIO).toContain("si es empresa o lleva contabilidad, puede emitir");
    expect(NOTA_SIN_INICIO).toContain("Revísalo con tu contador.");
  });
});
