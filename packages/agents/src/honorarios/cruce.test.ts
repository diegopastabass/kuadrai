import { describe, expect, it } from "vitest";
import { calcularRetencion } from "@kuadrai/shared";
import { acuerdoInequivoco, cruzarBoleta, paraGuardar, type AcuerdoCruce, type BoletaCruce, type RegistroCruce } from "./cruce";

const TARIFA = 85_000;
const acuerdo: AcuerdoCruce = {
  tarifa: { unidad: "dia", monto: TARIFA },
  periodo: { desde: "2026-11-02", hasta: "2026-12-31" },
  clienteRetiene: true,
  requiereBte: false,
};
// Mismo cálculo que `calcularMontoRegistro` en apps/web (lo inyecta el servidor).
const opciones = { montoDe: (c: number) => Math.round(c * TARIFA) };

const dias = (fechas: string[], estado: RegistroCruce["estado"] = "confirmado"): RegistroCruce[] =>
  fechas.map((fecha) => ({ fecha, cantidad: 1, estado }));
const CUATRO = dias(["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"]);

function boleta(bruto: number, extra: Partial<BoletaCruce> = {}): BoletaCruce {
  const fechaEmision = extra.fechaEmision ?? "2026-11-10";
  const tasaBp = extra.tasaBp ?? 1525;
  const r = calcularRetencion(bruto, tasaBp);
  return {
    tipo: "BHE",
    bruto,
    retencion: r.retencion,
    liquido: r.liquido,
    fechaEmision,
    tasaBp,
    conRetencion: true,
    periodo: { desde: "2026-11-02", hasta: "2026-11-06" },
    ...extra,
  };
}

describe("cruzarBoleta", () => {
  it("calza cuando la boleta cobra lo confirmado con la retención del año", () => {
    const r = cruzarBoleta(boleta(4 * TARIFA), acuerdo, CUATRO, opciones);
    expect(r).toMatchObject({ estado: "calza", diferencias: [] });
    expect(r.esperado).toMatchObject({ cantidadConfirmada: 4, brutoConfirmado: 340_000, tasaBp: 1525, anio: 2026, conRetencion: true, retencion: 51_850 });
  });

  it("día de más: diferencia exacta en días y pesos", () => {
    const r = cruzarBoleta(boleta(5 * TARIFA), acuerdo, CUATRO, opciones);
    expect(r.estado).toBe("no_calza");
    expect(r.diferencias).toEqual(["La boleta cobra 5 días ($425.000) y el cliente confirmó 4 días ($340.000): diferencia de 1 día, $85.000."]);
  });

  it("día de menos y medio día", () => {
    const r = cruzarBoleta(boleta(3.5 * TARIFA), acuerdo, CUATRO, opciones);
    expect(r.diferencias).toEqual(["La boleta cobra 3,5 días ($297.500) y el cliente confirmó 4 días ($340.000): diferencia de 0,5 días, $42.500."]);
  });

  it("otro monto que no es múltiplo de la tarifa", () => {
    const r = cruzarBoleta(boleta(350_000), acuerdo, CUATRO, opciones);
    expect(r.estado).toBe("no_calza");
    expect(r.diferencias).toEqual([
      "La boleta cobra $350.000 y el cliente confirmó 4 días ($340.000): diferencia de $10.000, que no corresponde a la tarifa de $85.000 por día.",
    ]);
  });

  it("otro período: la boleta cubre días sin confirmaciones", () => {
    const r = cruzarBoleta(boleta(4 * TARIFA, { periodo: { desde: "2026-12-01", hasta: "2026-12-04" }, fechaEmision: "2026-12-07" }), acuerdo, CUATRO, opciones);
    expect(r.estado).toBe("no_calza");
    expect(r.diferencias).toContain("La boleta cubre del 01-12-2026 al 04-12-2026, pero los días confirmados son del 02-11-2026 al 05-11-2026: es otro período.");
    expect(r.diferencias).toContain("La boleta cobra 4 días ($340.000) y el cliente no ha confirmado días en ese período.");
  });

  it("período fuera del acuerdo", () => {
    const r = cruzarBoleta(boleta(4 * TARIFA, { periodo: { desde: "2026-10-28", hasta: "2026-11-06" } }), acuerdo, CUATRO, opciones);
    expect(r.diferencias[0]).toBe("La boleta es del período 28-10-2026 al 06-11-2026 y el acuerdo va del 02-11-2026 al 31-12-2026: hay días fuera del acuerdo.");
  });

  it("sin período y sin boleta previa: cuenta lo confirmado hasta la fecha de emisión", () => {
    const r = cruzarBoleta(boleta(2 * TARIFA, { periodo: undefined, fechaEmision: "2026-11-03" }), acuerdo, CUATRO, { ...opciones, ultimaEmisionPrevia: null });
    expect(r.estado).toBe("calza");
  });

  it("dos boletas sin período en el mismo acuerdo: la segunda cubre solo lo posterior a la primera", () => {
    const primera = boleta(2 * TARIFA, { periodo: undefined, fechaEmision: "2026-11-03" });
    const segunda = boleta(2 * TARIFA, { periodo: undefined, fechaEmision: "2026-11-06" });
    expect(cruzarBoleta(primera, acuerdo, CUATRO, { ...opciones, ultimaEmisionPrevia: null }).estado).toBe("calza");
    const r = cruzarBoleta(segunda, acuerdo, CUATRO, { ...opciones, ultimaEmisionPrevia: "2026-11-03" });
    expect(r).toMatchObject({ estado: "calza", esperado: { cantidadConfirmada: 2 } });
    // Sin descontar la primera, la segunda parecería cobrar de menos: eso es lo que se evita.
    const mal = cruzarBoleta(segunda, acuerdo, CUATRO, { ...opciones, ultimaEmisionPrevia: null });
    expect(mal.estado).toBe("no_calza");
  });

  it("sin período y sin poder saber la boleta previa: revisar, nunca no_calza por monto", () => {
    const r = cruzarBoleta(boleta(5 * TARIFA, { periodo: undefined }), acuerdo, CUATRO, opciones);
    expect(r.estado).toBe("revisar");
    expect(r.diferencias).toEqual([]);
    expect(r.porRevisar[0]).toMatch(/^No podemos saber qué días cubre esta boleta/);
    expect(paraGuardar(r)).toEqual({ estado: "no_calza", diferencias: r.porRevisar });
  });

  it("solo cuentan los confirmados; los pendientes del período son aviso", () => {
    const registros = [...CUATRO, ...dias(["2026-11-06"], "enviado"), ...dias(["2026-11-09"], "objetado")];
    const r = cruzarBoleta(boleta(4 * TARIFA), acuerdo, registros, opciones);
    expect(r.estado).toBe("calza");
    expect(r.avisos).toEqual(["Hay 1 registro de ese período que el cliente aún no confirma."]);
  });

  it("retención mal aplicada: monto distinto al de la tasa del año", () => {
    const b = { ...boleta(4 * TARIFA), retencion: 50_000, liquido: 290_000 };
    const r = cruzarBoleta(b, acuerdo, CUATRO, opciones);
    expect(r.diferencias).toEqual([
      "La retención de la boleta es $50.000 y con 15,25 % sobre $340.000 debería ser $51.850: diferencia de $1.850.",
    ]);
  });

  it("retención con la tasa de otro año", () => {
    const r = cruzarBoleta(boleta(4 * TARIFA, { tasaBp: 1450 }), acuerdo, CUATRO, opciones);
    expect(r.diferencias).toContain("La boleta usa una tasa de 14,50 % y la de 2026 es 15,25 % (Ley 21.133).");
    expect(r.diferencias).toContain("La retención de la boleta es $49.300 y con 15,25 % sobre $340.000 debería ser $51.850: diferencia de $2.550.");
  });

  it("con retención cuando el cliente no retiene (persona natural)", () => {
    const r = cruzarBoleta(boleta(4 * TARIFA), { ...acuerdo, clienteRetiene: false }, CUATRO, opciones);
    expect(r.estado).toBe("no_calza");
    expect(r.diferencias[0]).toMatch(/^La boleta viene con retención, pero el cliente no retiene/);
    expect(r.diferencias[0]).toMatch(/paga ese porcentaje como PPM en su F29\.$/);
    expect(r.esperado?.retencion).toBe(0);
  });

  it("sin retención cuando el cliente retiene", () => {
    const r = cruzarBoleta({ ...boleta(4 * TARIFA), conRetencion: false }, acuerdo, CUATRO, opciones);
    expect(r.diferencias).toEqual([
      "La boleta viene sin retención, pero según los datos del cliente, debería retener (persona jurídica o con contabilidad, o es BTE): debería ir con retención.",
    ]);
  });

  it("sin retención y cliente persona natural: calza", () => {
    const b = { ...boleta(4 * TARIFA), conRetencion: false };
    expect(cruzarBoleta(b, { ...acuerdo, clienteRetiene: false }, CUATRO, opciones).estado).toBe("calza");
  });

  it("líquido que no cuadra con bruto menos retención", () => {
    const r = cruzarBoleta({ ...boleta(4 * TARIFA), liquido: 290_000 }, acuerdo, CUATRO, opciones);
    expect(r.diferencias).toEqual(["El líquido no cuadra: $340.000 menos $51.850 da $288.150 y la boleta dice $290.000."]);
  });

  it.each([
    // 3 días × $85.000 = $255.000: el .5 se redondea al peso hacia arriba.
    ["2026-11-10", 1525, 38_888],
    ["2027-03-10", 1600, 40_800],
    ["2028-03-10", 1700, 43_350],
    ["2030-03-10", 1700, 43_350],
  ])("redondeo al peso con la tasa del año %s", (fechaEmision, tasaBp, retencion) => {
    const ac = { ...acuerdo, periodo: { desde: "2026-11-02", hasta: "2030-12-31" } };
    const b = boleta(3 * TARIFA, { fechaEmision, tasaBp, periodo: { desde: "2026-11-02", hasta: "2026-11-04" } });
    expect(b.retencion).toBe(retencion);
    const r = cruzarBoleta(b, ac, CUATRO.slice(0, 3), opciones);
    expect(r).toMatchObject({ estado: "calza", esperado: { tasaBp, retencion } });
    // Un peso de diferencia ya no calza.
    expect(cruzarBoleta({ ...b, retencion: retencion - 1, liquido: b.liquido + 1 }, ac, CUATRO.slice(0, 3), opciones).estado).toBe("no_calza");
  });

  it("BTE con cliente que retiene: aviso y diferencia si llega una BHE", () => {
    const bte = { ...acuerdo, requiereBte: true };
    const ok = cruzarBoleta({ ...boleta(4 * TARIFA), tipo: "BTE" }, bte, CUATRO, opciones);
    expect(ok.estado).toBe("calza");
    expect(ok.avisos[0]).toMatch(/^Este acuerdo requiere BTE/);
    const mal = cruzarBoleta(boleta(4 * TARIFA), bte, CUATRO, opciones);
    expect(mal.diferencias[0]).toBe(
      "La boleta es BHE, pero el acuerdo indica que el prestador no tiene inicio de actividades. Si ya lo tiene, actualiza su perfil; si no, corresponde una BTE que emite el cliente.",
    );
  });

  it("sin inicio de actividades y cliente que no retiene: revisar con el contador, nunca calza", () => {
    const raro = { ...acuerdo, requiereBte: true, clienteRetiene: false };
    const r = cruzarBoleta({ ...boleta(4 * TARIFA), tipo: "BTE" }, raro, CUATRO, opciones);
    expect(r.estado).toBe("revisar");
    expect(r.porRevisar).toEqual([
      "El prestador no tiene inicio de actividades y el cliente no retiene: no está claro quién puede emitir la boleta. Revísalo con tu contador.",
    ]);
  });

  it("BTE en un acuerdo que no la requiere", () => {
    const r = cruzarBoleta({ ...boleta(4 * TARIFA), tipo: "BTE" }, acuerdo, CUATRO, opciones);
    expect(r.diferencias[0]).toMatch(/^La boleta es BTE, pero el acuerdo indica/);
  });

  it("horas: diferencia en horas", () => {
    const porHora: AcuerdoCruce = { ...acuerdo, tarifa: { unidad: "hora", monto: 20_000 } };
    const registros: RegistroCruce[] = [
      { fecha: "2026-11-02", cantidad: 4, estado: "confirmado" },
      { fecha: "2026-11-03", cantidad: 4, estado: "confirmado" },
    ];
    const r = cruzarBoleta(boleta(210_000), porHora, registros, { montoDe: (c) => Math.round(c * 20_000) });
    expect(r.diferencias).toEqual(["La boleta cobra 10,5 horas ($210.000) y el cliente confirmó 8 horas ($160.000): diferencia de 2,5 horas, $50.000."]);
  });

  it("proyecto: compara con el precio pactado solo con todos los hitos confirmados", () => {
    const proyecto: AcuerdoCruce = { ...acuerdo, tarifa: { unidad: "proyecto", monto: 600_000 } };
    const hito: RegistroCruce[] = [{ fecha: "2026-11-04", cantidad: 1, estado: "confirmado" }];
    const montoDe = (c: number) => Math.round(c * 600_000);
    expect(cruzarBoleta(boleta(600_000), proyecto, hito, { montoDe }).estado).toBe("calza");
    const conPendientes: RegistroCruce[] = [...hito, { fecha: "2026-11-20", cantidad: 1, estado: "enviado" }, { fecha: "2026-11-25", cantidad: 1, estado: "registrado" }];
    const r = cruzarBoleta(boleta(600_000), proyecto, conPendientes, { montoDe });
    expect(r).toMatchObject({ estado: "revisar", porRevisar: ["Quedan 2 hitos sin confirmar; revísalo antes de pagar."], esperado: { brutoConfirmado: 0 } });
    expect(cruzarBoleta(boleta(650_000), proyecto, hito, { montoDe }).diferencias).toEqual([
      "La boleta cobra $650.000 y el precio pactado del proyecto es $600.000: diferencia de $50.000.",
    ]);
    expect(cruzarBoleta(boleta(600_000), proyecto, [], { montoDe }).diferencias).toEqual(["La boleta cobra $600.000 y el cliente aún no confirma hitos del proyecto."]);
  });

  it("sin acuerdo", () => {
    const r = cruzarBoleta(boleta(340_000), null, [], opciones);
    expect(r.estado).toBe("sin_acuerdo");
    expect(r.diferencias).toHaveLength(1);
    expect(r.esperado).toBeNull();
  });

  it("fecha anterior a 2019: diferencia legible, no un error", () => {
    const b = boleta(4 * TARIFA, { fechaEmision: "2018-12-10", tasaBp: 1000 });
    const r = cruzarBoleta(b, { ...acuerdo, periodo: { desde: "2018-01-01", hasta: "2026-12-31" } }, CUATRO, opciones);
    expect(r.estado).toBe("no_calza");
    expect(r.diferencias).toContain("La boleta tiene fecha de emisión 10-12-2018, fuera de la tabla de retención (desde 2019, Ley 21.133): revisa la fecha.");
    expect(r.esperado).toMatchObject({ tasaBp: null, retencion: 0 });
  });

  it("textos de máximo 300 caracteres y sin datos personales", () => {
    const b = { ...boleta(351_234, { tasaBp: 1000, periodo: { desde: "2026-10-01", hasta: "2026-10-31" } }), tipo: "BTE" as const, liquido: 1 };
    const r = cruzarBoleta(b, acuerdo, CUATRO, opciones);
    expect(r.diferencias.length).toBeGreaterThan(3);
    for (const d of r.diferencias) expect(d.length).toBeLessThanOrEqual(300);
  });
});

describe("acuerdoInequivoco", () => {
  const a = (id: string, desde: string, hasta: string, extra: Partial<{ estado: "activo" | "cerrado" | "cancelado" | "borrador"; requiereBte: boolean }> = {}) => ({
    id,
    periodo: { desde, hasta },
    estado: extra.estado ?? ("activo" as const),
    requiereBte: extra.requiereBte ?? false,
  });
  const b = { tipo: "BHE" as const, fechaEmision: "2026-11-10", periodo: { desde: "2026-11-02", hasta: "2026-11-06" } };

  it("vincula cuando hay un solo acuerdo que contiene el período", () => {
    expect(acuerdoInequivoco(b, [a("agr-1", "2026-11-01", "2026-12-31"), a("agr-2", "2026-01-01", "2026-03-31")])).toEqual({ tipo: "unico", agreementId: "agr-1" });
  });

  it("no vincula si hay dos candidatos o ninguno", () => {
    expect(acuerdoInequivoco(b, [a("agr-1", "2026-11-01", "2026-12-31"), a("agr-2", "2026-10-01", "2026-11-30")])).toEqual({ tipo: "varios", n: 2 });
    expect(acuerdoInequivoco(b, [a("agr-2", "2026-01-01", "2026-03-31")])).toEqual({ tipo: "ninguno" });
  });

  it("ignora cancelados y borradores, y exige que calce BTE ↔ requiereBte", () => {
    const acuerdos = [a("agr-1", "2026-11-01", "2026-12-31", { estado: "cancelado" }), a("agr-2", "2026-11-01", "2026-12-31", { requiereBte: true })];
    expect(acuerdoInequivoco(b, acuerdos)).toEqual({ tipo: "ninguno" });
    expect(acuerdoInequivoco({ ...b, tipo: "BTE" }, acuerdos)).toEqual({ tipo: "unico", agreementId: "agr-2" });
  });

  it("sin período usa la fecha de emisión con gracia después del fin del acuerdo", () => {
    const sinPeriodo = { tipo: "BHE" as const, fechaEmision: "2027-01-15" };
    expect(acuerdoInequivoco(sinPeriodo, [a("agr-1", "2026-11-01", "2026-12-31", { estado: "cerrado" })])).toEqual({ tipo: "unico", agreementId: "agr-1" });
    expect(acuerdoInequivoco({ ...sinPeriodo, fechaEmision: "2027-04-15" }, [a("agr-1", "2026-11-01", "2026-12-31")])).toEqual({ tipo: "ninguno" });
  });
});
