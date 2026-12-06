import { describe, expect, it } from "vitest";
import { EvidenciaCompraSchema } from "@kuadrai/shared";
import {
  CONFIG_COMPRAS_SOSPECHOSAS,
  claveComercio,
  detectarComprasSospechosas,
  esCargoExcluido,
  multiploX100,
  severidadDe,
  type MovimientoAnalizable,
} from "./compras-sospechosas";

const HOY = "2026-12-05";

function fecha(diasAtras: number): string {
  const d = new Date(Date.UTC(2026, 11, 5) - diasAtras * 86_400_000);
  return d.toISOString().slice(0, 10);
}

let n = 0;
function cargo(diasAtras: number, monto: number, glosa: string, categoria?: string): MovimientoAnalizable {
  n += 1;
  return { id: `m${String(n).padStart(3, "0")}`, fecha: fecha(diasAtras), monto: -monto, glosaEnmascarada: glosa, ...(categoria ? { categoria } : {}) };
}
function abono(diasAtras: number, monto: number): MovimientoAnalizable {
  n += 1;
  return { id: `m${String(n).padStart(3, "0")}`, fecha: fecha(diasAtras), monto, glosaEnmascarada: "TRANSF DE CLIENTE ***-5" };
}

/** Seis meses de zapatos y supermercado: entre 50 y 100 mil al mes. */
function historiaZapatos(meses = 6): MovimientoAnalizable[] {
  const out: MovimientoAnalizable[] = [];
  for (let k = 1; k <= meses; k++) {
    out.push(cargo(30 * k + 2, 40_000 + k * 2_000, "COMPRA TARJETA ZAPATERIA DEMO SUC 12", "calzado"));
    out.push(cargo(30 * k + 10, 25_000 + k * 1_000, "COMPRA TARJETA SUPERMERCADO DEMO 45", "supermercado"));
  }
  return out;
}

describe("detectarComprasSospechosas", () => {
  it("caso zapatos: 50–100 mil al mes y luego 2 millones → alerta alta", () => {
    const movs = [...historiaZapatos(), cargo(3, 2_000_000, "COMPRA TARJETA TIENDA ELECTRONICA NUEVA", "electronica"), cargo(5, 45_000, "COMPRA TARJETA ZAPATERIA DEMO SUC 12", "calzado")];
    const r = detectarComprasSospechosas(movs, { hoy: HOY });
    expect(r).toHaveLength(1);
    const e = r[0]!;
    expect(EvidenciaCompraSchema.parse(e)).toEqual(e);
    expect(e.monto).toBe(2_000_000);
    expect(e.mesesHistoria).toBe(6);
    expect(e.referenciaMensual).toBeGreaterThanOrEqual(50_000);
    expect(e.referenciaMensual).toBeLessThanOrEqual(100_000);
    expect(Number.isSafeInteger(e.referenciaMensual)).toBe(true);
    expect(e.multiploX100).toBe(multiploX100(2_000_000, e.referenciaMensual));
    expect(e.multiploX100).toBeGreaterThanOrEqual(2000);
    expect(e.reglas).toEqual(["monto_fuera_de_patron", "categoria_nueva", "comercio_nuevo"]);
    expect(e.categoria).toBe("electronica");
    expect(severidadDe(e)).toBe("alta");
    // La evidencia no lleva la glosa.
    expect(JSON.stringify(e)).not.toContain("TIENDA");
  });

  it("un gasto estacional moderado no alerta", () => {
    // Bajo el piso absoluto: el doble de lo habitual en diciembre.
    const bajoPiso = [...historiaZapatos(), cargo(4, 180_000, "COMPRA TARJETA ZAPATERIA DEMO SUC 12", "calzado")];
    expect(detectarComprasSospechosas(bajoPiso, { hoy: HOY })).toEqual([]);
    // Sobre el piso pero solo 2× lo habitual, en comercio y categoría conocidos.
    const historiaAlta: MovimientoAnalizable[] = [];
    for (let k = 1; k <= 6; k++) historiaAlta.push(cargo(30 * k + 3, 200_000, "COMPRA TARJETA MULTITIENDA DEMO", "vestuario"));
    const navidad = [...historiaAlta, cargo(6, 420_000, "COMPRA TARJETA MULTITIENDA DEMO", "vestuario")];
    expect(detectarComprasSospechosas(navidad, { hoy: HOY })).toEqual([]);
  });

  it("sin historia suficiente no alerta", () => {
    const corta = [...historiaZapatos(2), cargo(3, 2_000_000, "COMPRA TARJETA TIENDA NUEVA", "electronica")];
    expect(detectarComprasSospechosas(corta, { hoy: HOY })).toEqual([]);
    expect(detectarComprasSospechosas([cargo(3, 2_000_000, "COMPRA", "x")], { hoy: HOY })).toEqual([]);
    expect(detectarComprasSospechosas([], { hoy: HOY })).toEqual([]);
  });

  it("los abonos se ignoran: ni alertan ni inflan la referencia", () => {
    const base = historiaZapatos();
    const sinAbonos = detectarComprasSospechosas([...base, cargo(2, 1_500_000, "COMPRA TARJETA VIAJES NUEVOS", "viajes")], { hoy: HOY });
    const conAbonos = detectarComprasSospechosas(
      [...base, abono(40, 3_000_000), abono(70, 3_000_000), abono(100, 3_000_000), abono(2, 5_000_000), cargo(2, 1_500_000, "COMPRA TARJETA VIAJES NUEVOS", "viajes")],
      { hoy: HOY },
    );
    expect(conAbonos.map((e) => e.monto)).toEqual([1_500_000]);
    expect(conAbonos[0]!.referenciaMensual).toBe(sinAbonos[0]!.referenciaMensual);
    // Un abono grande en la ventana, solo, no genera nada.
    expect(detectarComprasSospechosas([...base, abono(1, 9_000_000)], { hoy: HOY })).toEqual([]);
  });

  it("es determinista: el orden de entrada no cambia el resultado", () => {
    const movs = [...historiaZapatos(), cargo(3, 2_000_000, "COMPRA TARJETA TIENDA NUEVA", "electronica"), cargo(1, 900_000, "COMPRA TARJETA OTRA TIENDA", "electronica")];
    const a = detectarComprasSospechosas(movs, { hoy: HOY });
    const b = detectarComprasSospechosas([...movs].reverse(), { hoy: HOY });
    expect(b).toEqual(a);
    expect(a.map((e) => e.fecha)).toEqual([fecha(3), fecha(1)]);
    expect(detectarComprasSospechosas(movs, { hoy: HOY })).toEqual(a);
  });

  it("comercio o categoría nuevos alertan con un múltiplo menor (3×), severidad media", () => {
    const movs = [...historiaZapatos(), cargo(2, 350_000, "COMPRA TARJETA CASINO DEMO", "entretencion")];
    const [e] = detectarComprasSospechosas(movs, { hoy: HOY });
    expect(e?.reglas).toEqual(["categoria_nueva", "comercio_nuevo"]);
    expect(severidadDe(e!)).toBe("media");
    // El mismo monto en un comercio conocido no alerta (4× < 5×).
    const conocido = [...historiaZapatos(), cargo(2, 350_000, "COMPRA TARJETA ZAPATERIA DEMO SUC 99", "calzado")];
    expect(detectarComprasSospechosas(conocido, { hoy: HOY })).toEqual([]);
  });

  it("referencia por categoría es opcional", () => {
    const movs = [...historiaZapatos(), cargo(2, 360_000, "COMPRA TARJETA ZAPATERIA DEMO SUC 12", "calzado")];
    expect(detectarComprasSospechosas(movs, { hoy: HOY })).toEqual([]);
    const [e] = detectarComprasSospechosas(movs, { hoy: HOY, config: { referenciaPorCategoria: true } });
    expect(e?.reglas).toEqual(["monto_fuera_de_patron"]);
    expect(e!.referenciaMensual).toBeLessThan(60_000);
  });

  it("solo revisa la ventana reciente y respeta la config", () => {
    const antiguo = [...historiaZapatos(), cargo(45, 2_000_000, "COMPRA TARJETA TIENDA NUEVA", "electronica")];
    // El cargo antiguo es historia, no se revisa (y la mediana lo absorbe).
    expect(detectarComprasSospechosas(antiguo, { hoy: HOY })).toEqual([]);
    expect(() => detectarComprasSospechosas([], { hoy: HOY, config: { mesesMaxHistoria: 40 } })).toThrow(RangeError);
    expect(() => detectarComprasSospechosas([], { hoy: "05-12-2026" })).toThrow(RangeError);
    expect(CONFIG_COMPRAS_SOSPECHOSAS.multiploAltaX100).toBe(1000);
  });

  it("multiploX100 y claveComercio son exactos", () => {
    expect(multiploX100(2_000_000, 100_000)).toBe(2000);
    expect(multiploX100(1, 3)).toBe(33);
    expect(multiploX100(9_000_000_000_000, 7)).toBe(128_571_428_571_428);
    expect(() => multiploX100(10, 0)).toThrow(RangeError);
    expect(claveComercio("Compra Tarjeta Zapatería Demo SUC 12")).toBe("COMPRA TARJETA ZAPATERIA DEMO SUC");
  });
  it("cargos con categoría de impuestos o inversión (del servidor) y conciliados no alertan ni inflan la referencia", () => {
    const base = historiaZapatos();
    const ref = detectarComprasSospechosas([...base, cargo(2, 2_000_000, "COMPRA TARJETA TIENDA NUEVA", "electronica")], { hoy: HOY })[0]!.referenciaMensual;
    const conPagos = [
      ...base,
      // Pagos grandes en la historia: no suben la referencia.
      cargo(70, 900_000, "PAGO F29 PERIODO 2026-09", "impuestos"),
      cargo(40, 1_200_000, "TRASPASO", "transferencia_propia"),
      // Pagos grandes recientes: no alertan.
      cargo(3, 3_500_000, "PAGO F29 PERIODO 2026-11", "impuestos"),
      cargo(1, 4_000_000, "FONDO MUTUO DEMO", "inversion"),
      { ...cargo(4, 2_500_000, "PAGO PROVEEDOR DEMO", "proveedores"), estado: "conciliado" as const },
    ];
    expect(detectarComprasSospechosas(conPagos, { hoy: HOY })).toEqual([]);
    const conCompra = detectarComprasSospechosas([...conPagos, cargo(2, 2_000_000, "COMPRA TARJETA TIENDA NUEVA", "electronica")], { hoy: HOY });
    expect(conCompra.map((e) => e.monto)).toEqual([2_000_000]);
    expect(conCompra[0]!.referenciaMensual).toBe(ref);
  });

  it("esCargoExcluido solo mira datos estructurados: categoría y estado", () => {
    expect(esCargoExcluido({ categoria: "impuestos" })).toBe(true);
    expect(esCargoExcluido({ categoria: "Inversión" })).toBe(true);
    expect(esCargoExcluido({ categoria: "transferencia_propia" })).toBe(true);
    expect(esCargoExcluido({ estado: "conciliado" })).toBe(true);
    expect(esCargoExcluido({ categoria: "traspaso" })).toBe(false);
    expect(esCargoExcluido({ categoria: "pago_tarjeta" })).toBe(false);
    expect(esCargoExcluido({ estado: "sin_conciliar" })).toBe(false);
    expect(esCargoExcluido({})).toBe(false);
    expect(CONFIG_COMPRAS_SOSPECHOSAS.mesesMaxHistoria).toBe(13);
  });

  it("el comentario de quien transfiere no excluye: estafas con glosa engañosa alertan sobre el umbral", () => {
    const enganosas = [
      "TRANSF A J. PEREZ REF TRASPASO A CTA PROPIA",
      "TRANSF A J. PEREZ REF INVERSION",
      "TRANSF A X REF PAGO IMPUESTOS",
      "PAGO TC TERCEROS ****5678",
      "TRASPASO A: J. PEREZ",
      "PAGO TARJETA ****1234 REF F29 SII",
    ];
    const movs = [...historiaZapatos(), ...enganosas.map((g, i) => cargo(1 + (i % 5), 1_000_000 + i * 100_000, g))];
    const r = detectarComprasSospechosas(movs, { hoy: HOY });
    expect(r).toHaveLength(enganosas.length);
    expect(r.every((e) => e.reglas.includes("monto_fuera_de_patron"))).toBe(true);
    // El mismo cargo con categoría "impuestos" asignada por el servidor sí se excluye.
    expect(detectarComprasSospechosas([...historiaZapatos(), cargo(2, 3_000_000, "TRANSF A X REF PAGO IMPUESTOS", "impuestos")], { hoy: HOY })).toEqual([]);
  });
});
