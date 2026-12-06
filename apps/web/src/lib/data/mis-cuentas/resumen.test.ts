/**
 * Tests de la lógica pura de "Mis cuentas" (T-43) con fechas fijas en
 * America/Santiago: totales del mes y del año, quién paga la retención, lo
 * que le deben, próximos pasos, cambio de año y cambio de tasa 2026 → 2027.
 */
import { describe, expect, it } from "vitest";
import type { Agreement, Obligation, Receipt, ServiceEntry, TaxDocument } from "@kuadrai/shared";
import {
  mesAnterior,
  normalizarBoletas,
  ppmDe,
  TEXTO_IMPUTACION_RENTA,
  proximaOperacionRenta,
  proximosPasos,
  resumirCuentas,
  serviciosSinBoleta,
  textoTasa,
  totalizar,
  type ClienteRetencion,
} from "./resumen";

const YO = "u-diego";
const T0 = 1_780_000_000_000;
const base = (id: string) => ({ id, ownerUid: YO, creadoEn: T0, actualizadoEn: T0 });

function bhe(id: string, folio: string, fecha: string, total: number, extra: Partial<TaxDocument> = {}): TaxDocument {
  return {
    ...base(id),
    tipo: { clase: "honorarios", codigo: "BHE" },
    direccion: "emitido",
    folio,
    fechaEmision: fecha,
    contraparteNombre: "Cliente",
    neto: total,
    iva: 0,
    exento: 0,
    total,
    moneda: "CLP",
    estadoPago: "pagado",
    origen: "mock",
    ...extra,
  } as TaxDocument;
}

function recibo(id: string, folio: string, fecha: string, bruto: number, tasaBp: number, conRetencion: boolean, extra: Partial<Receipt> = {}): Receipt {
  const retencion = Math.round((bruto * tasaBp) / 10000);
  return {
    ...base(id),
    tipo: "BHE",
    folio,
    fechaEmision: fecha,
    bruto,
    retencion,
    liquido: bruto - retencion,
    tasaBp,
    conRetencion,
    origen: "mock",
    ...extra,
  };
}

function acuerdo(id: string, clienteId: string, extra: Partial<Agreement> = {}): Agreement {
  return {
    ...base(id),
    freelancerUid: YO,
    clienteId,
    servicio: "Desarrollo web",
    tarifa: { unidad: "dia", monto: 85_000 },
    periodo: { desde: "2026-01-01", hasta: "2027-12-31" },
    diasHabilesSolamente: true,
    permiteMedioDia: true,
    permiteHorasExtra: false,
    clienteRetiene: true,
    requiereBte: false,
    estado: "activo",
    origen: "manual",
    ...extra,
  };
}

function servicio(id: string, agreementId: string, fecha: string, estado: ServiceEntry["estado"], cantidad = 1): ServiceEntry {
  return { ...base(id), agreementId, fecha, cantidad, estado };
}

function obligacion(id: string, tipo: Obligation["tipo"], vencimiento: string, extra: Partial<Obligation> = {}): Obligation {
  return { ...base(id), tipo, descripcion: `Obligación ${id}`, vencimiento, monto: 10_000, estado: "pendiente", fuente: "test", ...extra };
}

const CLIENTES: ClienteRetencion[] = [
  { id: "cp-spa", retieneHonorarios: true },
  { id: "cp-persona", retieneHonorarios: false },
];

/** Boletas de 2025 y 2026 de un freelancer. */
const DOCS: TaxDocument[] = [
  bhe("d1", "101", "2026-12-02", 100_000, { contraparteId: "cp-spa", contraparteNombre: "Austral SpA", estadoPago: "pendiente" }),
  bhe("d2", "102", "2026-12-03", 200_000, { contraparteId: "cp-persona", contraparteNombre: "María G." }),
  bhe("d3", "90", "2026-11-10", 300_000, { contraparteNombre: "Sin ficha" }),
  bhe("d4", "50", "2025-12-20", 100_000, { contraparteId: "cp-spa" }),
  bhe("d5", "103", "2026-12-01", 999_000, { contraparteId: "cp-spa", estadoPago: "anulado" }),
  { ...bhe("d6", "7", "2026-12-01", 50_000), tipo: { clase: "honorarios", codigo: "BTE" } } as TaxDocument,
  bhe("d7", "8", "2026-12-01", 70_000, { direccion: "recibido" }),
  { ...bhe("d8", "9", "2026-12-01", 119_000), tipo: { clase: "dte", codigo: 33 } } as TaxDocument,
];

describe("normalizarBoletas", () => {
  it("toma solo BHE emitidas no anuladas y calcula la retención con la tasa del año de emisión", () => {
    const b = normalizarBoletas(DOCS, [], [], CLIENTES);
    expect(b.map((x) => x.folio)).toEqual(["102", "101", "90", "50"]);
    const d1 = b.find((x) => x.folio === "101")!;
    expect(d1).toMatchObject({ tasaBp: 1525, retencion: 15_250, quienRetiene: "cliente", aRecibir: 84_750, pago: "impaga" });
    expect(b.find((x) => x.folio === "102")).toMatchObject({ retencion: 30_500, quienRetiene: "tu", aRecibir: 200_000, pago: "pagada" });
    expect(b.find((x) => x.folio === "90")).toMatchObject({ quienRetiene: "por_confirmar", retencion: 45_750 });
    // 2025: 14,5 %.
    expect(b.find((x) => x.folio === "50")).toMatchObject({ tasaBp: 1450, retencion: 14_500 });
  });

  it("sin contraparte usa el acuerdo con ese cliente; la contraparte manda sobre el acuerdo", () => {
    const docs = [bhe("a", "1", "2026-10-01", 100_000, { contraparteId: "cp-x" }), bhe("b", "2", "2026-10-01", 100_000, { contraparteId: "cp-spa" })];
    const acuerdos = [acuerdo("ag1", "cp-x", { clienteRetiene: false }), acuerdo("ag2", "cp-spa", { clienteRetiene: false })];
    const b = normalizarBoletas(docs, [], acuerdos, CLIENTES);
    expect(b.find((x) => x.folio === "1")!.quienRetiene).toBe("tu");
    expect(b.find((x) => x.folio === "2")!.quienRetiene).toBe("cliente");
  });

  it("acuerdos contradictorios con el mismo cliente dejan la boleta por confirmar", () => {
    const docs = [bhe("a", "1", "2026-10-01", 100_000, { contraparteId: "cp-x" })];
    const acuerdos = [acuerdo("ag1", "cp-x", { clienteRetiene: false }), acuerdo("ag2", "cp-x", { clienteRetiene: true })];
    expect(normalizarBoletas(docs, [], acuerdos)[0]!.quienRetiene).toBe("por_confirmar");
  });

  it("une la boleta de kuadrAI con el documento SII por folio: retención del recibo, pago del documento", () => {
    const docs = [bhe("d1", "101", "2026-12-02", 100_000, { contraparteNombre: "Austral SpA", estadoPago: "pendiente" })];
    const recibos = [recibo("r1", "101", "2026-12-02", 100_000, 1525, true), recibo("r2", "500", "2026-11-20", 850_000, 1525, false)];
    const b = normalizarBoletas(docs, recibos, []);
    expect(b).toHaveLength(2);
    expect(b.find((x) => x.folio === "101")).toMatchObject({ quienRetiene: "cliente", pago: "impaga", cliente: "Austral SpA", aRecibir: 84_750 });
    expect(b.find((x) => x.folio === "500")).toMatchObject({ quienRetiene: "tu", pago: "sin_dato", retencion: 129_625, aRecibir: 850_000 });
  });

  it("descarta fechas fuera de la tabla de retención sin romper", () => {
    expect(normalizarBoletas([bhe("v", "1", "2018-05-01", 100_000)], [], [])).toEqual([]);
  });
});

describe("ppmDe", () => {
  it("calcula el PPM del mes sobre la suma de brutos (un redondeo), no sumando redondeos", () => {
    const docs = [
      bhe("p1", "1", "2026-10-01", 100_003, { contraparteId: "cp-persona" }),
      bhe("p2", "2", "2026-10-02", 100_003, { contraparteId: "cp-persona" }),
      bhe("p3", "3", "2026-11-02", 100_003, { contraparteId: "cp-persona" }),
      bhe("c1", "4", "2026-10-03", 100_003, { contraparteId: "cp-spa" }),
    ];
    const b = normalizarBoletas(docs, [], [], CLIENTES);
    // Cada boleta redondea a 15.250; octubre junto: 200.006 × 15,25 % = 30.500,9 → 30.501. Noviembre aparte: 15.250.
    expect(ppmDe(b.filter((x) => x.fechaEmision.startsWith("2026-10")))).toBe(30_501);
    expect(ppmDe(b)).toBe(30_501 + 15_250);
    expect(totalizar(b).aPagarPorTi).toBe(30_501 + 15_250);
    expect(proximosPasos("2026-11-05", b, [], { bruto: 0 as never, cantidad: 0 }).find((p) => p.id === "ppm:2026-10")!.monto).toBe(30_501);
  });
});

describe("totalizar", () => {
  it("separa lo que retuvo el cliente, lo que pagas tú y lo por confirmar; el líquido descuenta todo", () => {
    const t = totalizar(normalizarBoletas(DOCS, [], [], CLIENTES).filter((b) => b.fechaEmision.startsWith("2026-")));
    expect(t).toEqual({ bruto: 600_000, retenidoPorClientes: 15_250, aPagarPorTi: 30_500, porConfirmar: 45_750, liquido: 508_500, cantidadBoletas: 3 });
  });

  it("sin boletas, todo en cero", () => {
    expect(totalizar([])).toEqual({ bruto: 0, retenidoPorClientes: 0, aPagarPorTi: 0, porConfirmar: 0, liquido: 0, cantidadBoletas: 0 });
  });
});

describe("serviciosSinBoleta", () => {
  const ag = acuerdo("ag-dia", "cp-spa");
  const agProyecto = acuerdo("ag-proy", "cp-persona", { tarifa: { unidad: "proyecto", monto: 500_000 }, clienteRetiene: false });
  const agCancelado = acuerdo("ag-cancel", "cp-spa", { estado: "cancelado" });
  const servicios = [
    servicio("s1", "ag-dia", "2026-11-02", "confirmado"),
    servicio("s2", "ag-dia", "2026-11-03", "confirmado"),
    servicio("s3", "ag-dia", "2026-11-04", "confirmado"),
    servicio("s4", "ag-dia", "2026-11-05", "registrado"),
    servicio("s5", "ag-dia", "2026-11-06", "objetado"),
    servicio("p1", "ag-proy", "2026-11-10", "confirmado"),
    servicio("c1", "ag-cancel", "2026-11-10", "confirmado"),
  ];
  const recibos = [recibo("r1", "300", "2026-11-20", 170_000, 1525, true, { agreementId: "ag-dia", periodo: { desde: "2026-11-02", hasta: "2026-11-03" } })];

  it("cuenta solo confirmados que ninguna boleta del acuerdo cubre, con la tasa de hoy", () => {
    const r = serviciosSinBoleta([ag, agProyecto, agCancelado], servicios, recibos, "2026-12-05");
    // 1 día × 85.000 (retiene 15,25 % → 12.963) + proyecto 500.000 sin retención.
    expect(r).toEqual({ bruto: 585_000, aRecibir: 72_037 + 500_000, cantidad: 2, tasaBp: 1525 });
  });

  it("proyecto con hitos pendientes o con boleta no cuenta", () => {
    const conPendiente = [...servicios, servicio("p2", "ag-proy", "2026-11-11", "enviado")];
    expect(serviciosSinBoleta([agProyecto], conPendiente, [], "2026-12-05").bruto).toBe(0);
    const conBoleta = [recibo("r9", "301", "2026-11-20", 500_000, 1525, false, { agreementId: "ag-proy" })];
    expect(serviciosSinBoleta([agProyecto], servicios, conBoleta, "2026-12-05").bruto).toBe(0);
  });

  it("en enero de 2027 lo por boletear se estima con 16 %", () => {
    const r = serviciosSinBoleta([ag], [servicio("s1", "ag-dia", "2026-12-30", "confirmado")], [], "2027-01-04");
    expect(r.tasaBp).toBe(1600);
    expect(r.aRecibir).toBe(85_000 - 13_600);
  });
});

describe("proximaOperacionRenta y mesAnterior", () => {
  it("hasta el 30 de abril es la de este año; desde el 1 de mayo, la del siguiente", () => {
    expect(proximaOperacionRenta("2026-04-30")).toEqual({ anioDeclaracion: 2026, anioComercial: 2025, desde: "2026-04-01", hasta: "2026-04-30" });
    expect(proximaOperacionRenta("2026-05-01")).toMatchObject({ anioDeclaracion: 2027, anioComercial: 2026 });
    expect(proximaOperacionRenta("2026-12-31")).toMatchObject({ anioDeclaracion: 2027, anioComercial: 2026 });
    expect(proximaOperacionRenta("2027-01-01")).toMatchObject({ anioDeclaracion: 2027, anioComercial: 2026 });
  });

  it("mes anterior cruza el año", () => {
    expect(mesAnterior("2027-01")).toBe("2026-12");
    expect(mesAnterior("2026-10")).toBe("2026-09");
  });

  it("formatea la tasa en español", () => {
    expect(textoTasa(1525)).toBe("15,25 %");
    expect(textoTasa(1600)).toBe("16,00 %");
  });
});

describe("proximosPasos", () => {
  const boletas = normalizarBoletas(DOCS, [], [], CLIENTES);

  it("en diciembre de 2026: PPM del mes, Operación Renta 2027 con lo retenido y aviso de la tasa 2027", () => {
    const pasos = proximosPasos("2026-12-05", boletas, [], { bruto: 0 as never, cantidad: 0 });
    const ppm = pasos.find((p) => p.tipo === "ppm")!;
    expect(ppm).toMatchObject({ id: "ppm:2026-12", monto: 30_500, fecha: "2027-01-20", urgencia: "futura" });
    const renta = pasos.find((p) => p.tipo === "renta")!;
    expect(renta).toMatchObject({ titulo: "Operación Renta 2027", fecha: "2027-04-30", monto: 15_250 + 30_500 });
    expect(renta.detalle).toContain("Tus clientes ya retuvieron $15.250 por ti en 2026; en abril el SII lo usa para tu declaración.");
    expect(renta.detalle).toContain("$30.500 de PPM");
    expect(renta.detalle).toContain(TEXTO_IMPUTACION_RENTA);
    expect(renta.detalle).toContain("primero para pagar tus cotizaciones previsionales");
    expect(renta.detalle).not.toContain("te devuelve la diferencia");
    expect(renta.etiquetaMonto).toBe("A cuenta (retenido + PPM)");
    expect(ppm.detalle).toContain("a cuenta de tus cotizaciones y tu impuesto anual");
    expect(ppm.detalle).toContain("declaras y pagas por internet; si no, vence el día 12");
    const tasa = pasos.find((p) => p.tipo === "cambio_tasa")!;
    expect(tasa.titulo).toBe("Desde el 1 de enero la retención sube a 16,00 %");
    // Ordenados por fecha.
    expect(pasos.map((p) => p.tipo)).toEqual(["cambio_tasa", "ppm", "renta"]);
  });

  it("no duplica el PPM si ya hay F29 del período; omite las pagadas y funde la renta_F22", () => {
    const obls = [
      obligacion("f29-dic", "F29", "2027-01-20", { periodo: "2026-12" }),
      obligacion("vieja", "F29", "2026-10-20", { periodo: "2026-09", estado: "pagada" }),
      obligacion("giro", "giro", "2026-11-30", { estado: "vencida" }),
      obligacion("f22", "renta_F22", "2027-04-30", { monto: 0 }),
    ];
    const pasos = proximosPasos("2026-12-05", boletas, obls, { bruto: 0 as never, cantidad: 0 });
    expect(pasos.some((p) => p.tipo === "ppm")).toBe(false);
    expect(pasos.some((p) => p.id === "obl:vieja" || p.id === "obl:f22")).toBe(false);
    expect(pasos.find((p) => p.id === "obl:giro")).toMatchObject({ urgencia: "vencida", fecha: "2026-11-30" });
    expect(pasos.find((p) => p.id === "obl:f29-dic")).toMatchObject({ titulo: "Declara tu F29 de diciembre de 2026", urgencia: "futura" });
    expect(pasos[0]!.id).toBe("obl:giro");
  });

  it("cambio de año: en enero de 2027 sigue el PPM de diciembre de 2026 y la renta cubre 2026", () => {
    const docs = [...DOCS, bhe("d9", "104", "2027-01-10", 100_000, { contraparteId: "cp-spa" })];
    const pasos = proximosPasos("2027-01-15", normalizarBoletas(docs, [], [], CLIENTES), [], { bruto: 0 as never, cantidad: 0 });
    expect(pasos.find((p) => p.tipo === "ppm")).toMatchObject({ id: "ppm:2026-12", fecha: "2027-01-20", urgencia: "proxima" });
    expect(pasos.find((p) => p.tipo === "renta")!.detalle).toContain("$15.250 por ti en 2026");
    expect(pasos.some((p) => p.tipo === "cambio_tasa")).toBe(false);
  });

  it("después del plazo del F29 ya no propone ese PPM", () => {
    const pasos = proximosPasos("2027-01-21", boletas, [], { bruto: 0 as never, cantidad: 0 });
    expect(pasos.some((p) => p.id === "ppm:2026-12")).toBe(false);
  });

  it("sin retenciones del año comercial, la renta igual aparece con texto neutro; los servicios sin boleta van al final", () => {
    const pasos = proximosPasos("2026-06-01", [], [], { bruto: 85_000 as never, cantidad: 1 });
    expect(pasos.map((p) => p.tipo)).toEqual(["renta", "boletear"]);
    expect(pasos[0]!.detalle).toContain("En abril el SII junta lo que ganaste en 2026");
    expect(pasos[0]!.monto).toBeUndefined();
    expect(pasos[1]!.titulo).toBe("Emite tu boleta por $85.000");
    expect(pasos[1]!.detalle).toContain("en el momento del pago, a más tardar 90 días después");
    expect(pasos[1]!.detalle).not.toContain("1 de enero");
  });

  it("en diciembre, lo pendiente sin boleta avisa la tasa del 1 de enero (desde la tabla)", () => {
    const dic26 = proximosPasos("2026-12-05", [], [], { bruto: 85_000 as never, cantidad: 1 }).find((p) => p.tipo === "boletear")!;
    expect(dic26.detalle).toContain("Si la emites desde el 1 de enero, retiene 16 %.");
    const dic27 = proximosPasos("2027-12-05", [], [], { bruto: 85_000 as never, cantidad: 1 }).find((p) => p.tipo === "boletear")!;
    expect(dic27.detalle).toContain("retiene 17 %.");
    const dic28 = proximosPasos("2028-12-05", [], [], { bruto: 85_000 as never, cantidad: 1 }).find((p) => p.tipo === "boletear")!;
    expect(dic28.detalle).not.toContain("1 de enero");
  });

  it("en diciembre de 2028 no avisa cambio de tasa (se mantiene en 17 %)", () => {
    const pasos = proximosPasos("2028-12-10", [], [], { bruto: 0 as never, cantidad: 0 });
    expect(pasos.some((p) => p.tipo === "cambio_tasa")).toBe(false);
  });
});

describe("resumirCuentas", () => {
  const acuerdos = [acuerdo("ag-dia", "cp-spa")];
  const servicios = [servicio("s1", "ag-dia", "2026-11-04", "confirmado")];

  it("diciembre de 2026: mes, año, por cobrar y renta", () => {
    const r = resumirCuentas({ hoy: "2026-12-05", documentos: DOCS, obligaciones: [], acuerdos, servicios, clientes: CLIENTES });
    expect(r.mes).toBe("2026-12");
    expect(r.anio).toBe(2026);
    expect(r.tasaBpHoy).toBe(1525);
    expect(r.delMes).toEqual({ bruto: 300_000, retenidoPorClientes: 15_250, aPagarPorTi: 30_500, porConfirmar: 0, liquido: 254_250, cantidadBoletas: 2 });
    expect(r.delAnio.bruto).toBe(600_000);
    expect(r.boletasDelAnio.map((b) => b.folio)).toEqual(["102", "101", "90"]);
    expect(r.porCobrar).toEqual({
      boletasImpagas: 84_750,
      cantidadBoletasImpagas: 1,
      hayPagosParciales: false,
      serviciosSinBoletaBruto: 85_000,
      serviciosSinBoletaARecibir: 72_037,
      cantidadServiciosSinBoleta: 1,
      total: 84_750 + 72_037,
    });
    expect(r.renta).toMatchObject({ anioDeclaracion: 2027, anioComercial: 2026, retenidoPorClientes: 15_250, ppmPorTi: 30_500 });
  });

  it("enero de 2027: el mes y el año arrancan de cero con la tasa nueva; la renta sigue mirando 2026", () => {
    const docs = [...DOCS, bhe("d9", "104", "2027-01-10", 100_000, { contraparteId: "cp-spa" })];
    const r = resumirCuentas({ hoy: "2027-01-15", documentos: docs, obligaciones: [], acuerdos: [], servicios: [], clientes: CLIENTES });
    expect(r.tasaBpHoy).toBe(1600);
    expect(r.delMes).toMatchObject({ bruto: 100_000, retenidoPorClientes: 16_000, liquido: 84_000, cantidadBoletas: 1 });
    expect(r.delAnio.bruto).toBe(100_000);
    expect(r.renta).toMatchObject({ anioDeclaracion: 2027, anioComercial: 2026, retenidoPorClientes: 15_250 });
  });

  it("una boleta con fecha posterior a hoy no cuenta como ganada; una con pago parcial se marca", () => {
    const docs = [bhe("f", "1", "2026-12-20", 100_000), bhe("p", "2", "2026-12-01", 100_000, { contraparteId: "cp-spa", estadoPago: "pagado_parcial" })];
    const r = resumirCuentas({ hoy: "2026-12-05", documentos: docs, obligaciones: [], acuerdos: [], servicios: [], clientes: CLIENTES });
    expect(r.delMes.bruto).toBe(100_000);
    expect(r.porCobrar).toMatchObject({ boletasImpagas: 84_750, hayPagosParciales: true });
  });

  it("la demo nunca se suma con tus datos: con una boleta real, las de demo quedan fuera", () => {
    const docs = [bhe("m", "1", "2026-12-01", 100_000), bhe("r", "2", "2026-12-02", 200_000, { origen: "rcv_archivo" })];
    const r = resumirCuentas({ hoy: "2026-12-05", documentos: docs, obligaciones: [], acuerdos: [], servicios: [] });
    expect(r).toMatchObject({ origen: "tus_datos", demoOmitidas: 1 });
    expect(r.delMes.bruto).toBe(200_000);
    const soloDemo = resumirCuentas({ hoy: "2026-12-05", documentos: [docs[0]!], obligaciones: [], acuerdos: [], servicios: [] });
    expect(soloDemo).toMatchObject({ origen: "demo", demoOmitidas: 0 });
    expect(soloDemo.delMes.bruto).toBe(100_000);
  });

  it("sin datos: todo en cero y aun así explica la Operación Renta", () => {
    const r = resumirCuentas({ hoy: "2026-12-05", documentos: [], obligaciones: [], acuerdos: [], servicios: [] });
    expect(r.origen).toBe("sin_datos");
    expect(r.delAnio.bruto).toBe(0);
    expect(r.porCobrar.total).toBe(0);
    expect(r.pasos.map((p) => p.tipo)).toEqual(["cambio_tasa", "renta"]);
  });
});
