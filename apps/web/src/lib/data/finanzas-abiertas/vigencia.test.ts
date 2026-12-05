import { describe, expect, it } from "vitest";
import { AlcanceOpenFinanceSchema, VigenciaConsentimientoSchema } from "@kuadrai/shared";
import { ClaveFinalidadSchema, ConsentIdSchema, FINALIDADES } from "./catalogo";
import {
  ETIQUETAS_ALCANCE,
  ETIQUETAS_VIGENCIA,
  calcularVigenteHasta,
  esUnUso,
  estadoEfectivo,
  etiquetaAlcance,
  formatearFecha,
  hoySantiago,
  sumarMeses,
} from "./vigencia";

describe("calcularVigenteHasta", () => {
  const hoy = "2026-12-05";

  it("un solo uso vale ese mismo día", () => {
    expect(calcularVigenteHasta("un_uso", hoy)).toBe(hoy);
  });

  it("días y meses calendario", () => {
    expect(calcularVigenteHasta("7d", hoy)).toBe("2026-12-12");
    expect(calcularVigenteHasta("1m", hoy)).toBe("2027-01-05");
    expect(calcularVigenteHasta("3m", hoy)).toBe("2027-03-05");
    expect(calcularVigenteHasta("6m", hoy)).toBe("2027-06-05");
    expect(calcularVigenteHasta("12m", hoy)).toBe("2027-12-05");
    expect(calcularVigenteHasta("36m", hoy)).toBe("2029-12-05");
  });

  it("ajusta fin de mes y años bisiestos", () => {
    expect(calcularVigenteHasta("1m", "2027-01-31")).toBe("2027-02-28");
    expect(calcularVigenteHasta("1m", "2028-01-31")).toBe("2028-02-29");
    expect(calcularVigenteHasta("7d", "2026-12-28")).toBe("2027-01-04");
  });

  it("ninguna vigencia supera 36 meses", () => {
    for (const v of VigenciaConsentimientoSchema.options) {
      expect(calcularVigenteHasta(v, hoy) <= sumarMeses(hoy, 36)).toBe(true);
    }
  });

  it("rechaza fechas mal formadas", () => {
    expect(() => calcularVigenteHasta("1m", "05-12-2026")).toThrow(RangeError);
  });
});

describe("estadoEfectivo", () => {
  const hoy = "2026-12-05";

  it("autorizado vigente sigue autorizado (incluido el último día)", () => {
    expect(estadoEfectivo({ estado: "autorizado", vigenteHasta: "2026-12-05" }, hoy)).toBe("autorizado");
    expect(estadoEfectivo({ estado: "autorizado", vigenteHasta: "2027-01-01" }, hoy)).toBe("autorizado");
  });

  it("autorizado con vigencia pasada es expirado", () => {
    expect(estadoEfectivo({ estado: "autorizado", vigenteHasta: "2026-12-04" }, hoy)).toBe("expirado");
  });

  it("revocado y rechazado no cambian con la fecha", () => {
    expect(estadoEfectivo({ estado: "revocado", vigenteHasta: "2026-01-01" }, hoy)).toBe("revocado");
    expect(estadoEfectivo({ estado: "rechazado", vigenteHasta: "2026-01-01" }, hoy)).toBe("rechazado");
  });
});

describe("etiquetas y catálogo", () => {
  it("cada alcance del port tiene su categoría de la NCG 569", () => {
    for (const a of AlcanceOpenFinanceSchema.options) {
      expect(ETIQUETAS_ALCANCE[a].categoria.length).toBeGreaterThan(0);
    }
    expect(etiquetaAlcance("saldos")).toBe("Productos vigentes y saldos");
    expect(etiquetaAlcance("transacciones")).toBe("Transacciones");
    expect(etiquetaAlcance("titular")).toBe("Identificación");
    expect(etiquetaAlcance("otro")).toBe("otro");
  });

  it("cada vigencia permitida tiene etiqueta", () => {
    expect(Object.keys(ETIQUETAS_VIGENCIA).sort()).toEqual([...VigenciaConsentimientoSchema.options].sort());
  });

  it("la finalidad es un catálogo cerrado", () => {
    expect(ClaveFinalidadSchema.safeParse("conciliar").success).toBe(true);
    expect(ClaveFinalidadSchema.safeParse("vender mis datos").success).toBe(false);
    for (const texto of Object.values(FINALIDADES)) expect(texto.length).toBeLessThanOrEqual(500);
  });

  it("formatea fechas y calcula hoy en Santiago", () => {
    expect(formatearFecha("2027-03-05")).toBe("05-03-2027");
    expect(hoySantiago(new Date("2026-12-06T02:00:00Z"))).toBe("2026-12-05");
  });
});

describe("esUnUso", () => {
  // 2026-12-05 12:00 en Santiago.
  const otorgadoEn = Date.parse("2026-12-05T15:00:00Z");

  it("vence el mismo día en que se otorgó", () => {
    expect(esUnUso({ otorgadoEn, vigenteHasta: "2026-12-05" })).toBe(true);
  });

  it("cualquier otra vigencia no es de un solo uso", () => {
    expect(esUnUso({ otorgadoEn, vigenteHasta: "2026-12-12" })).toBe(false);
    expect(esUnUso({ otorgadoEn: undefined, vigenteHasta: "2026-12-05" })).toBe(false);
  });
});

describe("ConsentIdSchema", () => {
  it("acepta solo of- + UUID en minúsculas", () => {
    expect(ConsentIdSchema.safeParse("of-3f2b8c1e-9a4d-4e7f-8b21-0c5d6e7f8a9b").success).toBe(true);
    for (const malo of ["", "consent-camila-cartola", "of-../audit/x", "of-3f2b8c1e/9a4d-4e7f-8b21-0c5d6e7f8a9b", "OF-3F2B8C1E-9A4D-4E7F-8B21-0C5D6E7F8A9B", "of-3f2b8c1e-9a4d-4e7f-8b21-0c5d6e7f8a9b/x"]) {
      expect(ConsentIdSchema.safeParse(malo).success).toBe(false);
    }
  });
});
