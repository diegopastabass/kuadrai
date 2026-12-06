import { describe, expect, it } from "vitest";
import { armarDeudas, type EntradaDeudas } from "./deudas";

const HOY = "2026-12-06";
const saldo = (s: number, enCurso = 0) => ({ saldoLibreta: s, abonadoPorLink: 0, saldo: s, enCurso, disponibleParaLink: Math.max(0, s - enCurso) });
const vacia: EntradaDeudas = { hoy: HOY, libretas: [], cobros: [], obligaciones: [], documentosRecibidos: [] };
const doc = (id: string, sobre: Partial<EntradaDeudas["documentosRecibidos"][number]> = {}): EntradaDeudas["documentosRecibidos"][number] => ({
  id, tipo: { clase: "dte", codigo: 33 }, direccion: "recibido", folio: id, fechaEmision: "2026-11-01", contraparteNombre: "Proveedor", total: 10_000, estadoPago: "pendiente", origen: "manual", ...sobre,
});

describe("armarDeudas", () => {
  it("sin datos: vacío, sin avisos de impuestos", () => {
    const r = armarDeudas(vacia);
    expect(r).toMatchObject({ meDeben: { items: [], total: 0, sinMonto: 0 }, debo: { items: [], total: 0, sinMonto: 0 }, truncado: false });
    expect(r.avisos).toHaveLength(1);
  });

  it("fiado: saldo positivo me deben, negativo debo (saldo a favor), cero no aparece; saldo no confiable se avisa", () => {
    const r = armarDeudas({
      ...vacia,
      libretas: [
        { id: "a", clienteNombre: "Ana", saldo: saldo(8_000, 3_000), saldoConfiable: false },
        { id: "b", clienteNombre: "Bea", saldo: saldo(-2_000), saldoConfiable: true },
        { id: "c", clienteNombre: "Caro", saldo: saldo(0), saldoConfiable: true },
      ],
    });
    expect(r.meDeben.items).toHaveLength(1);
    expect(r.meDeben.items[0]).toMatchObject({ tipo: "fiado", monto: 8_000, estado: "sin_fecha" });
    expect(r.meDeben.items[0]!.detalle).toContain("link de cobro abierto");
    expect(r.meDeben.items[0]!.detalle).toContain("puede no estar al día");
    expect(r.debo.items).toEqual([expect.objectContaining({ tipo: "fiado_a_favor", monto: 2_000 })]);
  });

  it("cobros: solo enviados o pendientes, no los de fiado (ya están en la libreta) ni montos inválidos", () => {
    const c = (id: string, estado: string, tipo = "manual", monto = 1_000) => ({ id, referencia: `R-${id}`, monto, asunto: id, estado, origen: { tipo, id: "x" }, creadoEn: 0 }) as EntradaDeudas["cobros"][number];
    const r = armarDeudas({ ...vacia, cobros: [c("e", "enviado"), c("p", "pendiente"), c("f", "pendiente", "fiado"), c("g", "pagado"), c("b", "borrador"), c("n", "pendiente", "manual", 1.5)] });
    expect(r.meDeben.items.map((i) => i.id).sort()).toEqual(["cobro:e", "cobro:p"]);
  });

  it("documentos recibidos: notas de crédito y guías no son deuda; parcial avisa; emitidos y pagados no cuentan", () => {
    const r = armarDeudas({
      ...vacia,
      documentosRecibidos: [
        doc("f1"),
        doc("nc", { tipo: { clase: "dte", codigo: 61 } }),
        doc("gd", { tipo: { clase: "dte", codigo: 52 } }),
        doc("par", { estadoPago: "pagado_parcial", fechaEmision: "2026-11-20" }),
        doc("pag", { estadoPago: "pagado" }),
        doc("emi", { direccion: "emitido" }),
        doc("bhe", { tipo: { clase: "honorarios", codigo: "BHE" }, fechaEmision: "2026-12-01" }),
        doc("cero", { total: 0 }),
        doc("malfecha", { fechaEmision: "01-11-2026" }),
      ],
    });
    expect(r.debo.items.map((i) => i.id)).toEqual(["documento:f1", "documento:par", "documento:bhe"]);
    expect(r.debo.items[0]).toMatchObject({ vencimiento: "2026-12-01", estado: "vencida", vencimientoEstimado: true });
    expect(r.debo.items[1]!.detalle).toContain("lo pendiente puede ser menor");
    expect(r.debo.items[2]!.titulo).toBe("Boleta de honorarios bhe de Proveedor");
    // La Ley 21.131 regula facturas: la boleta de honorarios no tiene plazo legal fijo.
    expect(r.debo.items[0]!.detalle).toContain("desde que la recibiste (Ley 21.131)");
    expect(r.debo.items[2]).toMatchObject({ vencimiento: null, vencimientoEstimado: false, estado: "sin_fecha" });
    expect(r.debo.items[2]!.detalle).not.toContain("21.131");
  });

  it("invoice extranjera: sin plazo legal fijo ni cita a la Ley 21.131", () => {
    const r = armarDeudas({ ...vacia, documentosRecibidos: [doc("inv", { tipo: { clase: "invoice_extranjera" } })] });
    expect(r.debo.items[0]).toMatchObject({ vencimiento: null, estado: "sin_fecha" });
    expect(r.debo.items[0]!.detalle).toContain("Sin plazo legal fijo");
  });

  it("obligaciones: pagadas fuera; monto 0 = por confirmar (no suma); vencida vs por vencer", () => {
    const o = (id: string, vencimiento: string, monto: number, estado: "pendiente" | "pagada" | "vencida" = "pendiente") => ({ id, tipo: "F29" as const, descripcion: "IVA", periodo: "2026-11", vencimiento, monto, estado });
    const r = armarDeudas({ ...vacia, obligaciones: [o("a", "2026-12-20", 5_000), o("b", "2026-12-05", 0), o("c", "2026-12-06", 1_000), o("d", "2026-12-01", 9_000, "pagada")] });
    expect(r.debo.items.map((i) => [i.id, i.estado, i.monto])).toEqual([
      ["obligacion:b", "vencida", null],
      ["obligacion:c", "por_vencer", 1_000], // vence hoy: todavía no está vencida
      ["obligacion:a", "por_vencer", 5_000],
    ]);
    expect(r.debo.total).toBe(6_000);
    expect(r.debo.sinMonto).toBe(1);
    expect(r.debo.items[0]!.detalle).toContain("revísalo con tu contador");
    expect(r.avisos.join(" ")).toContain("contador");
  });

  it("PPM del copiloto con monto y fecha; renta sin monto; otros pasos se ignoran", () => {
    const r = armarDeudas({
      ...vacia,
      pasosTributarios: [
        { id: "ppm:2026-11", tipo: "ppm", titulo: "Paga $15.250 de PPM en tu F29", detalle: "", fecha: "2026-12-21", monto: 15_250 as never, urgencia: "pronto" as never },
        { id: "renta:2027", tipo: "renta", titulo: "Operación Renta 2027", detalle: "", fecha: "2027-04-30", monto: 99_000 as never, urgencia: "info" },
        { id: "boletear:x", tipo: "boletear", titulo: "Boletea", detalle: "", urgencia: "info" },
      ],
    });
    expect(r.debo.items.map((i) => [i.tipo, i.monto, i.vencimiento])).toEqual([
      ["ppm", 15_250, "2026-12-21"],
      ["renta", null, "2027-04-30"],
    ]);
  });

  it("orden: por fecha, sin fecha al final; empates por monto mayor y luego id; totales enteros", () => {
    const o = (id: string, vencimiento: string, monto: number) => ({ id, tipo: "otro" as const, descripcion: "x", vencimiento, monto, estado: "pendiente" as const });
    const r = armarDeudas({
      ...vacia,
      obligaciones: [o("z", "2026-12-10", 1_000), o("y", "2026-12-10", 5_000), o("x", "2026-12-10", 5_000), o("w", "2026-12-08", 1)],
      libretas: [{ id: "l", clienteNombre: "L", saldo: saldo(-999_999), saldoConfiable: true }],
    });
    expect(r.debo.items.map((i) => i.id)).toEqual(["obligacion:w", "obligacion:x", "obligacion:y", "obligacion:z", "fiado:l"]);
    expect(Number.isSafeInteger(r.debo.total)).toBe(true);
    expect(r.debo.total).toBe(1 + 5_000 + 5_000 + 1_000 + 999_999);
  });
});
