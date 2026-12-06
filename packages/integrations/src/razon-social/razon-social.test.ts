import { describe, expect, it, vi } from "vitest";
import { calcularDv, ResultadoRazonSocialSchema } from "@kuadrai/shared";
import {
  AVISO_FANTASIA,
  claveComparacion,
  combinarCandidatos,
  DatosPropiosAdapter,
  FuenteNoConfiguradaError,
  FuenteOficialAdapter,
  normalizarRazonSocial,
  pareceRazonSocial,
  RutInvalidoError,
  validarRut,
  type CandidatoRazonSocial,
  type LectorDatosPropios,
} from "./index";

// RUT sintéticos con DV calculado por módulo 11.
const rut = (cuerpo: number) => `${cuerpo}-${calcularDv(cuerpo)}`;
const RUT_OK = rut(76543210);
const dvMalo = (r: string) => {
  const [c, dv] = r.split("-") as [string, string];
  return `${c}-${dv === "0" ? "1" : "0"}`;
};

describe("pareceRazonSocial", () => {
  it.each([
    "Comercial Austral SpA",
    "COMERCIAL AUSTRAL S.P.A.",
    "Inversiones del Sur S.p.A.",
    "Ferretería Los Andes Ltda.",
    "FERRETERIA LOS ANDES LIMITADA",
    "Transportes Rápidos S.A.",
    "Transportes Rápidos S. A.",
    "Servicios Marta Pérez EIRL",
    "Servicios Marta Pérez E.I.R.L.",
    "Servicios Marta Pérez E. I. R. L.",
    "Sociedad Agrícola El Roble",
    "Pérez y Cía.",
    "Hermanos Soto y Cía. Ltda.",
    "Muñoz Cía.",
  ])("reconoce el sufijo legal en %s", (nombre) => {
    expect(pareceRazonSocial(nombre)).toBe(true);
  });

  it.each(["Panadería La Espiga", "El Rincón de Cami", "Austral", "SpA", "S.A.", "Ltda.", "Saavedra Consultores", "Cía. Teatral"])(
    "%s no parece razón social",
    (nombre) => {
      expect(pareceRazonSocial(nombre)).toBe(false);
    },
  );
});

describe("normalizarRazonSocial", () => {
  it("quita caracteres de ancho cero y controles bidireccionales", () => {
    expect(normalizarRazonSocial("Comercial​ Aus‮tral﻿ SpA")).toBe("COMERCIAL AUSTRAL SPA");
  });
  it("colapsa espacios, quita controles y deja mayúsculas sin inventar palabras", () => {
    expect(normalizarRazonSocial("  Comercial   austral\tSpA  ")).toBe("COMERCIAL AUSTRAL SPA");
    expect(normalizarRazonSocial("Pérez , Soto y Cía .")).toBe("PÉREZ, SOTO Y CÍA.");
    expect(normalizarRazonSocial("Línea\u0000uno\nLtda.")).toBe("LÍNEA UNO LTDA.");
    expect(normalizarRazonSocial("x".repeat(200))).toHaveLength(120);
    expect(normalizarRazonSocial("   ")).toBe("");
  });

  it("la clave de comparación iguala variantes del mismo sufijo", () => {
    expect(claveComparacion("Ferretería Los Andes Limitada")).toBe(claveComparacion("FERRETERIA LOS ANDES LTDA."));
    expect(claveComparacion("Austral S.p.A.")).toBe(claveComparacion("austral spa"));
    expect(claveComparacion("Rápidos S. A.")).toBe(claveComparacion("RAPIDOS S.A."));
    expect(claveComparacion("Austral SpA")).not.toBe(claveComparacion("Austral Ltda."));
  });
});

describe("combinarCandidatos", () => {
  it("sin candidatos útiles devuelve null", () => {
    expect(combinarCandidatos([])).toBeNull();
    expect(combinarCandidatos([{ nombre: "   ", fuente: "contraparte" }])).toBeNull();
  });

  it("prefiere la razón social sobre el nombre de fantasía y avisa", () => {
    const r = combinarCandidatos([
      { nombre: "Café Don Pepe", fuente: "contraparte" },
      { nombre: "INVERSIONES PEPE LTDA.", fuente: "documento_rcv" },
    ])!;
    expect(r.razonSocial).toBe("INVERSIONES PEPE LTDA.");
    expect(r.fuente).toBe("documento_rcv");
    expect(r.confianza).toBe(70);
    expect(r.avisos.join(" ")).toMatch(/CAFÉ DON PEPE.*fantasía/);
  });

  it("solo un nombre de fantasía: baja la confianza y lo advierte", () => {
    const r = combinarCandidatos([{ nombre: "Café Don Pepe", fuente: "contraparte" }])!;
    expect(r.razonSocial).toBe("CAFÉ DON PEPE");
    expect(r.confianza).toBe(30);
    expect(r.avisos).toEqual([AVISO_FANTASIA]);
  });

  it("coincidencias entre fuentes suben la confianza (con tope de datos propios)", () => {
    const una = combinarCandidatos([{ nombre: "Austral SpA", fuente: "contraparte" }])!;
    const varias = combinarCandidatos([
      { nombre: "Austral SpA", fuente: "contraparte" },
      { nombre: "AUSTRAL S.P.A.", fuente: "documento_rcv" },
      { nombre: "austral spa", fuente: "documento_emitido" },
      { nombre: "AUSTRAL SPA", fuente: "documento_rcv" },
      { nombre: "AUSTRAL SPA", fuente: "documento_rcv" },
      { nombre: "AUSTRAL SPA", fuente: "documento_rcv" },
    ])!;
    expect(una.confianza).toBe(60);
    expect(varias.confianza).toBe(95);
    expect(varias.fuente).toBe("documento_rcv");
    expect(varias.razonSocial).toBe("AUSTRAL S.P.A.");
    expect(varias.avisos).toEqual([]);
  });

  it("avisa y baja la confianza si hay dos razones sociales distintas para el mismo RUT", () => {
    const r = combinarCandidatos([
      { nombre: "Austral SpA", fuente: "contraparte", actualizadoEn: 1 },
      { nombre: "AUSTRAL LIMITADA", fuente: "documento_rcv", actualizadoEn: 2 },
    ])!;
    expect(r.razonSocial).toBe("AUSTRAL LIMITADA");
    expect(r.confianza).toBe(45);
    expect(r.avisos.some((a) => /dos razones sociales distintas/.test(a) && a.includes("AUSTRAL SPA"))).toBe(true);
    expect(ResultadoRazonSocialSchema.safeParse({ rut: RUT_OK, ...r }).success).toBe(true);
  });

  it("los avisos respetan el contrato aunque los nombres sean largos", () => {
    const largo = (s: string) => `${s} ${"X".repeat(110)} SpA`;
    const r = combinarCandidatos([
      { nombre: largo("Uno"), fuente: "contraparte" },
      { nombre: largo("Dos"), fuente: "documento_rcv" },
      { nombre: "Fantasía", fuente: "documento_emitido" },
    ])!;
    expect(ResultadoRazonSocialSchema.safeParse({ rut: RUT_OK, ...r }).success).toBe(true);
  });
});

describe("DatosPropiosAdapter", () => {
  const crear = (candidatos: CandidatoRazonSocial[] = []) => {
    const lector: LectorDatosPropios = { buscarPorRutIndex: vi.fn(async () => candidatos) };
    const indexar = vi.fn((r: string) => `idx(${r})`);
    return { adapter: new DatosPropiosAdapter(lector, indexar), lector, indexar };
  };

  it("RUT con módulo 11 inválido: error de validación sin consultar", async () => {
    const { adapter, lector, indexar } = crear([{ nombre: "X SpA", fuente: "contraparte" }]);
    await expect(adapter.buscar("u1", dvMalo(RUT_OK))).rejects.toBeInstanceOf(RutInvalidoError);
    await expect(adapter.buscar("u1", "no-es-rut")).rejects.toBeInstanceOf(RutInvalidoError);
    expect(lector.buscarPorRutIndex).not.toHaveBeenCalled();
    expect(indexar).not.toHaveBeenCalled();
  });

  it("normaliza el RUT, busca por blind index y devuelve un resultado del contrato", async () => {
    const { adapter, lector } = crear([{ nombre: "Austral SpA", fuente: "contraparte" }]);
    const [c, dv] = RUT_OK.split("-");
    const r = await adapter.buscar("u1", `${c!.slice(0, 2)}.${c!.slice(2, 5)}.${c!.slice(5)}-${dv}`);
    expect(lector.buscarPorRutIndex).toHaveBeenCalledWith("u1", `idx(${RUT_OK})`);
    expect(r).toEqual({ rut: RUT_OK, razonSocial: "AUSTRAL SPA", fuente: "contraparte", confianza: 60, avisos: [] });
  });

  it("sin candidatos devuelve null", async () => {
    expect(await crear().adapter.buscar("u1", RUT_OK)).toBeNull();
  });

  it("validarRut rechaza RUT fuera del formato del contrato", () => {
    expect(() => validarRut(rut(123456))).toThrow(RutInvalidoError);
    expect(validarRut(` ${RUT_OK.toLowerCase()} `.trim())).toBe(RUT_OK);
  });
});

describe("FuenteOficialAdapter", () => {
  it("no está configurado: siempre lanza FuenteNoConfiguradaError", async () => {
    await expect(new FuenteOficialAdapter().buscar("u1", RUT_OK)).rejects.toBeInstanceOf(FuenteNoConfiguradaError);
  });
});
