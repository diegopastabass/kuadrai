import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  calcularMontoRegistro,
  diasHabilesDelPeriodo,
  esFechaValida,
  hoyEnChile,
  resumenAcuerdo,
  tasasPosibles,
  textoRetencionEstimada,
  validarRegistro,
  type AcuerdoReglas,
  type RegistroExistente,
} from "./reglas";

function acuerdo(over: Partial<AcuerdoReglas> = {}): AcuerdoReglas {
  return {
    id: "agr-a",
    freelancerUid: "u-diego",
    tarifa: { unidad: "dia", monto: 85_000 },
    periodo: { desde: "2026-09-01", hasta: "2026-10-31" },
    diasHabilesSolamente: true,
    permiteMedioDia: false,
    permiteHorasExtra: false,
    clienteRetiene: true,
    estado: "activo",
    ...over,
  };
}

function reg(over: Partial<RegistroExistente> = {}): RegistroExistente {
  return { id: "svc-1", agreementId: "agr-a", fecha: "2026-09-21", cantidad: 1, estado: "registrado", ...over };
}

const codigos = (e: { codigo: string }[]) => e.map((x) => x.codigo);

// Reloj fijo: `validarRegistro` usa `hoyEnChile()` por defecto (5-dic-2026, 12:00 en Santiago).
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-05T15:00:00Z"));
});
afterAll(() => {
  vi.useRealTimers();
});

describe("validarRegistro · fechas futuras", () => {
  const largo = acuerdo({ periodo: { desde: "2026-09-01", hasta: "2027-03-31" } });

  it("rechaza un día que aún no llega (con hoy explícito)", () => {
    const errores = validarRegistro(largo, [], { fecha: "2026-12-07", cantidad: 1 }, [], "2026-12-04");
    expect(codigos(errores)).toEqual(["fecha_futura"]);
    expect(errores[0]!.mensaje).toContain("todavía no llega");
  });

  it("acepta hoy mismo y usa hoyEnChile() por defecto", () => {
    expect(validarRegistro(largo, [], { fecha: "2026-12-04", cantidad: 1 }, [], "2026-12-04")).toEqual([]);
    expect(codigos(validarRegistro(largo, [], { fecha: "2026-12-07", cantidad: 1 }))).toEqual(["fecha_futura"]);
    expect(validarRegistro(largo, [], { fecha: "2026-12-04", cantidad: 1 })).toEqual([]);
  });
});

describe("validarRegistro · días hábiles", () => {
  it("rechaza el feriado del 18-sep-2026 y lo dice", () => {
    const errores = validarRegistro(acuerdo(), [], { fecha: "2026-09-18", cantidad: 1 });
    expect(codigos(errores)).toEqual(["dia_no_habil"]);
    expect(errores[0]!.mensaje).toContain("feriado");
  });

  it("rechaza un sábado común (26-sep-2026)", () => {
    const errores = validarRegistro(acuerdo(), [], { fecha: "2026-09-26", cantidad: 1 });
    expect(codigos(errores)).toEqual(["dia_no_habil"]);
    expect(errores[0]!.mensaje).toContain("fin de semana");
  });

  it("acepta un día hábil (lunes 21-sep-2026)", () => {
    expect(validarRegistro(acuerdo(), [], { fecha: "2026-09-21", cantidad: 1 })).toEqual([]);
  });

  it("acepta fines de semana y feriados si el acuerdo es de días corridos", () => {
    const a = acuerdo({ diasHabilesSolamente: false });
    expect(validarRegistro(a, [], { fecha: "2026-09-18", cantidad: 1 })).toEqual([]);
    expect(validarRegistro(a, [], { fecha: "2026-09-26", cantidad: 1 })).toEqual([]);
  });

  it("rechaza fechas que no existen", () => {
    expect(codigos(validarRegistro(acuerdo(), [], { fecha: "2026-02-30", cantidad: 1 }))).toEqual(["fecha_invalida"]);
  });
});

describe("validarRegistro · medio día", () => {
  it("permite 0,5 si el acuerdo lo permite", () => {
    expect(validarRegistro(acuerdo({ permiteMedioDia: true }), [], { fecha: "2026-09-21", cantidad: 0.5 })).toEqual([]);
  });

  it("rechaza 0,5 si el acuerdo no lo permite", () => {
    expect(codigos(validarRegistro(acuerdo(), [], { fecha: "2026-09-21", cantidad: 0.5 }))).toEqual(["medio_dia_no_permitido"]);
  });

  it("rechaza otras fracciones de día", () => {
    expect(codigos(validarRegistro(acuerdo({ permiteMedioDia: true }), [], { fecha: "2026-09-21", cantidad: 0.75 }))).toEqual(["cantidad_invalida"]);
  });
});

describe("validarRegistro · período y estado", () => {
  it("rechaza antes y después del período", () => {
    expect(codigos(validarRegistro(acuerdo(), [], { fecha: "2026-08-31", cantidad: 1 }))).toEqual(["fuera_de_periodo"]);
    expect(codigos(validarRegistro(acuerdo(), [], { fecha: "2026-11-02", cantidad: 1 }))).toEqual(["fuera_de_periodo"]);
  });

  it("acepta los bordes del período", () => {
    expect(validarRegistro(acuerdo(), [], { fecha: "2026-09-01", cantidad: 1 })).toEqual([]);
    expect(validarRegistro(acuerdo({ periodo: { desde: "2026-09-01", hasta: "2026-09-30" } }), [], { fecha: "2026-09-30", cantidad: 1 })).toEqual([]);
  });

  it("rechaza registrar en un acuerdo cerrado", () => {
    expect(codigos(validarRegistro(acuerdo({ estado: "cerrado" }), [], { fecha: "2026-09-21", cantidad: 1 }))).toContain("acuerdo_no_activo");
  });
});

describe("validarRegistro · duplicados y solapes", () => {
  it("rechaza el mismo día dos veces en el mismo acuerdo", () => {
    expect(codigos(validarRegistro(acuerdo(), [reg()], { fecha: "2026-09-21", cantidad: 1 }))).toEqual(["duplicado"]);
  });

  it("un registro objetado no bloquea volver a registrar el día", () => {
    expect(validarRegistro(acuerdo(), [reg({ estado: "objetado" })], { fecha: "2026-09-21", cantidad: 1 })).toEqual([]);
  });

  it("rechaza un día completo si otro acuerdo activo ya tiene el día completo", () => {
    const otro = acuerdo({ id: "agr-b" });
    const errores = validarRegistro(acuerdo(), [reg({ agreementId: "agr-b" })], { fecha: "2026-09-21", cantidad: 1 }, [otro]);
    expect(codigos(errores)).toEqual(["solape_entre_acuerdos"]);
  });

  it("permite dos medios días en acuerdos distintos (suman 1)", () => {
    const a = acuerdo({ permiteMedioDia: true });
    const otro = acuerdo({ id: "agr-b", permiteMedioDia: true });
    expect(validarRegistro(a, [reg({ agreementId: "agr-b", cantidad: 0.5 })], { fecha: "2026-09-21", cantidad: 0.5 }, [otro])).toEqual([]);
  });

  it("ignora otros acuerdos que no están activos o son de otro freelancer", () => {
    const cerrado = acuerdo({ id: "agr-b", estado: "cerrado" });
    const ajeno = acuerdo({ id: "agr-c", freelancerUid: "u-otra" });
    const existentes = [reg({ agreementId: "agr-b" }), reg({ id: "svc-2", agreementId: "agr-c" })];
    expect(validarRegistro(acuerdo(), existentes, { fecha: "2026-09-21", cantidad: 1 }, [cerrado, ajeno])).toEqual([]);
  });

  it("cruza día con horas: 1 día (8 h) + 4 h vale, 1 día + 17 h no", () => {
    const porHora = acuerdo({ id: "agr-h", tarifa: { unidad: "hora", monto: 15_000 }, permiteHorasExtra: true });
    const existentes = [reg({ agreementId: "agr-a", cantidad: 1 })];
    expect(validarRegistro(porHora, existentes, { fecha: "2026-09-21", cantidad: 4 }, [acuerdo()])).toEqual([]);
    expect(codigos(validarRegistro(porHora, existentes, { fecha: "2026-09-21", cantidad: 17 }, [acuerdo()]))).toEqual(["solape_entre_acuerdos"]);
  });
});

describe("validarRegistro · horas", () => {
  const porHora = acuerdo({ tarifa: { unidad: "hora", monto: 15_000 } });

  it("acepta hasta 8 horas sin horas extra", () => {
    expect(validarRegistro(porHora, [], { fecha: "2026-09-21", cantidad: 8 })).toEqual([]);
    expect(validarRegistro(porHora, [], { fecha: "2026-09-21", cantidad: 1.5 })).toEqual([]);
  });

  it("rechaza más de 8 horas si no se permiten horas extra", () => {
    expect(codigos(validarRegistro(porHora, [], { fecha: "2026-09-21", cantidad: 9 }))).toEqual(["horas_extra_no_permitidas"]);
  });

  it("acepta más de 8 horas con horas extra, nunca más de 24", () => {
    const extra = acuerdo({ tarifa: { unidad: "hora", monto: 15_000 }, permiteHorasExtra: true });
    expect(validarRegistro(extra, [], { fecha: "2026-09-21", cantidad: 10 })).toEqual([]);
    expect(codigos(validarRegistro(extra, [], { fecha: "2026-09-21", cantidad: 25 }))).toEqual(["horas_fuera_de_rango"]);
  });

  it("rechaza cero o negativo", () => {
    expect(codigos(validarRegistro(porHora, [], { fecha: "2026-09-21", cantidad: 0 }))).toEqual(["cantidad_invalida"]);
    expect(codigos(validarRegistro(porHora, [], { fecha: "2026-09-21", cantidad: -1 }))).toEqual(["cantidad_invalida"]);
  });
});

describe("validarRegistro · proyecto", () => {
  const proyecto = acuerdo({ tarifa: { unidad: "proyecto", monto: 600_000 } });

  it("exige el hito", () => {
    expect(codigos(validarRegistro(proyecto, [], { fecha: "2026-09-21", cantidad: 1 }))).toEqual(["hito_obligatorio"]);
    expect(codigos(validarRegistro(proyecto, [], { fecha: "2026-09-21", cantidad: 1, hito: "   " }))).toEqual(["hito_obligatorio"]);
  });

  it("acepta un hito y otro distinto el mismo día, pero no el mismo repetido", () => {
    expect(validarRegistro(proyecto, [], { fecha: "2026-09-21", cantidad: 1, hito: "Maqueta" })).toEqual([]);
    const existentes = [reg({ hito: "Maqueta" })];
    expect(validarRegistro(proyecto, existentes, { fecha: "2026-09-21", cantidad: 1, hito: "Home publicada" })).toEqual([]);
    expect(codigos(validarRegistro(proyecto, existentes, { fecha: "2026-09-21", cantidad: 1, hito: "maqueta" }))).toEqual(["duplicado"]);
  });
});

describe("calcularMontoRegistro", () => {
  it("multiplica y redondea a peso entero", () => {
    expect(calcularMontoRegistro(acuerdo(), 1)).toBe(85_000);
    expect(calcularMontoRegistro(acuerdo(), 0.5)).toBe(42_500);
    expect(calcularMontoRegistro(acuerdo({ tarifa: { unidad: "dia", monto: 33_333 } }), 0.5)).toBe(16_667);
    expect(calcularMontoRegistro(acuerdo({ tarifa: { unidad: "hora", monto: 12_345 } }), 1.25)).toBe(15_431);
    expect(Number.isInteger(calcularMontoRegistro(acuerdo({ tarifa: { unidad: "hora", monto: 9_999 } }), 2.75))).toBe(true);
  });
});

describe("resumenAcuerdo", () => {
  const registros = [
    { cantidad: 1, estado: "confirmado" as const },
    { cantidad: 1, estado: "confirmado" as const },
    { cantidad: 0.5, estado: "enviado" as const },
    { cantidad: 1, estado: "registrado" as const },
    { cantidad: 1, estado: "objetado" as const },
  ];

  it("con retención (cliente retiene, 2026 = 1525 bp)", () => {
    const r = resumenAcuerdo(acuerdo(), registros, "2026-12-05");
    expect(r.confirmado).toBe(2);
    expect(r.porConfirmar).toBe(1.5);
    expect(r.porEstado.objetado).toBe(1);
    expect(r.brutoEstimado).toBe(297_500);
    expect(r.brutoConfirmado).toBe(170_000);
    expect(r.tasaBp).toBe(1525);
    expect(r.retencion).toBe(45_369); // round(297.500 × 0,1525) = 45.368,75 → 45.369
    expect(r.liquido).toBe(297_500 - 45_369);
    expect(r.montoAApartar).toBe(0);
  });

  it("sin retención (persona natural): líquido = bruto y aparta para el PPM", () => {
    const r = resumenAcuerdo(acuerdo({ clienteRetiene: false }), [{ cantidad: 100_000 / 85_000, estado: "confirmado" }], "2026-06-01");
    expect(r.brutoEstimado).toBe(100_000);
    expect(r.retencion).toBe(0);
    expect(r.liquido).toBe(100_000);
    expect(r.montoAApartar).toBe(15_250); // ejemplo SII 2026
  });

  it("usa la tasa del año de hoy (2027 = 1600 bp)", () => {
    expect(resumenAcuerdo(acuerdo(), registros, "2027-01-04").tasaBp).toBe(1600);
  });

  it("en proyecto el bruto es el precio pactado", () => {
    const r = resumenAcuerdo(acuerdo({ tarifa: { unidad: "proyecto", monto: 600_000 } }), [{ cantidad: 1, estado: "registrado" }], "2026-12-05");
    expect(r.brutoEstimado).toBe(600_000);
    expect(r.brutoConfirmado).toBe(0);
    expect(r.retencion).toBe(91_500);
  });
});

describe("diasHabilesDelPeriodo y fechas", () => {
  it("salta fines de semana y el 18 y 19 de septiembre de 2026", () => {
    expect(diasHabilesDelPeriodo("2026-09-14", "2026-09-20")).toEqual(["2026-09-14", "2026-09-15", "2026-09-16", "2026-09-17"]);
  });

  it("devuelve vacío si el período está al revés y falla con fechas inválidas", () => {
    expect(diasHabilesDelPeriodo("2026-09-20", "2026-09-14")).toEqual([]);
    expect(() => diasHabilesDelPeriodo("2026-13-01", "2026-12-31")).toThrow();
  });

  it("valida fechas de calendario y calcula hoy en Chile", () => {
    expect(esFechaValida("2028-02-29")).toBe(true);
    expect(esFechaValida("2026-02-29")).toBe(false);
    // 02:00 UTC del 1 de enero = 23:00 del 31 de diciembre en Santiago (UTC−3 en verano).
    expect(hoyEnChile(new Date("2027-01-01T02:00:00Z"))).toBe("2026-12-31");
  });
});

describe("tasasPosibles y textoRetencionEstimada (retención estimada)", () => {
  it("lejos de fin de año y período dentro del año: solo la tasa del año", () => {
    expect(tasasPosibles("2026-06-10", { hasta: "2026-10-31" })).toEqual([{ anio: 2026, tasaBp: 1525 }]);
  });

  it("período que cruza de año o pocos días para fin de año: ambas tasas", () => {
    expect(tasasPosibles("2026-06-10", { hasta: "2027-01-31" })).toEqual([
      { anio: 2026, tasaBp: 1525 },
      { anio: 2027, tasaBp: 1600 },
    ]);
    expect(tasasPosibles("2026-11-16")).toHaveLength(2); // 45 días al 31-12
    expect(tasasPosibles("2026-11-15")).toHaveLength(1);
    expect(tasasPosibles("2027-12-20")).toEqual([
      { anio: 2027, tasaBp: 1600 },
      { anio: 2028, tasaBp: 1700 },
    ]);
  });

  it("texto con la tasa del año de emisión y la siguiente, redondeado al peso", () => {
    expect(textoRetencionEstimada(297_500 as never, [{ anio: 2026, tasaBp: 1525 }, { anio: 2027, tasaBp: 1600 }])).toBe(
      "Retención estimada: $45.369 (15,25 % si la boleta se emite en 2026; en 2027 es 16 %)",
    );
    expect(textoRetencionEstimada(100_000 as never, [{ anio: 2026, tasaBp: 1525 }])).toBe("Retención estimada: $15.250 (15,25 % si la boleta se emite en 2026)");
  });
});
