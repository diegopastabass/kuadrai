import { describe, expect, it } from "vitest";
import type { TaxDocument } from "@kuadrai/shared";
import { aQueryString, claveTipo, filtrarDocumentos, hayFiltros, parsearFiltros } from "./filtros";
import { idDocumentoSii, idObligacionSii } from "./ids";
import { aFilaDocumento } from "./presentacion";

type Doc = Pick<TaxDocument, "tipo" | "direccion" | "fechaEmision" | "estadoPago" | "folio">;
const doc = (p: Partial<Doc>): Doc => ({ tipo: { clase: "dte", codigo: 33 }, direccion: "emitido", fechaEmision: "2026-11-10", estadoPago: "pendiente", folio: "1", ...p });

describe("parsearFiltros", () => {
  it("acepta valores válidos y descarta los inválidos sin fallar", () => {
    expect(
      parsearFiltros({ tipo: "BHE", direccion: "recibido", desde: "2026-10-01", hasta: "2026-10-31", estadoPago: "pagado" }),
    ).toEqual({ tipo: "BHE", direccion: "recibido", desde: "2026-10-01", hasta: "2026-10-31", estadoPago: "pagado" });
    expect(parsearFiltros({ tipo: "<script>", direccion: "ambos", desde: "2026-02-30", hasta: "ayer", estadoPago: "" })).toEqual({});
  });

  it("toma el primer valor si viene repetido e invierte un rango al revés", () => {
    expect(parsearFiltros({ tipo: ["dte-61", "BHE"], desde: "2026-12-01", hasta: "2026-01-01" })).toEqual({ tipo: "dte-61", desde: "2026-01-01", hasta: "2026-12-01" });
  });

  it("serializa en orden estable y sabe si hay filtros", () => {
    expect(aQueryString({ estadoPago: "pendiente", tipo: "dte-33" })).toBe("tipo=dte-33&estadoPago=pendiente");
    expect(hayFiltros({})).toBe(false);
    expect(hayFiltros({ direccion: "emitido" })).toBe(true);
  });
});

describe("filtrarDocumentos", () => {
  const docs: Doc[] = [
    doc({ folio: "1", fechaEmision: "2026-10-05" }),
    doc({ folio: "2", fechaEmision: "2026-11-20", tipo: { clase: "honorarios", codigo: "BHE" }, direccion: "recibido", estadoPago: "pagado" }),
    doc({ folio: "3", fechaEmision: "2026-11-20", tipo: { clase: "invoice_extranjera" }, direccion: "recibido" }),
    doc({ folio: "4", fechaEmision: "2026-09-30", tipo: { clase: "dte", codigo: 61 }, estadoPago: "anulado" }),
  ];

  it("sin filtros ordena por fecha descendente con desempate por folio", () => {
    expect(filtrarDocumentos(docs, {}).map((d) => d.folio)).toEqual(["3", "2", "1", "4"]);
  });

  it("filtra por tipo, dirección, estado de pago y rango de fechas (incluidos los bordes)", () => {
    expect(filtrarDocumentos(docs, { tipo: "BHE" }).map((d) => d.folio)).toEqual(["2"]);
    expect(filtrarDocumentos(docs, { tipo: "invoice_extranjera" }).map((d) => d.folio)).toEqual(["3"]);
    expect(filtrarDocumentos(docs, { direccion: "emitido" }).map((d) => d.folio)).toEqual(["1", "4"]);
    expect(filtrarDocumentos(docs, { estadoPago: "pendiente" }).map((d) => d.folio)).toEqual(["3", "1"]);
    expect(filtrarDocumentos(docs, { desde: "2026-10-05", hasta: "2026-11-19" }).map((d) => d.folio)).toEqual(["1"]);
    expect(filtrarDocumentos(docs, { direccion: "recibido", estadoPago: "anulado" })).toEqual([]);
  });

  it("claveTipo cubre las tres clases", () => {
    expect(claveTipo({ clase: "dte", codigo: 110 })).toBe("dte-110");
    expect(claveTipo({ clase: "honorarios", codigo: "BTE" })).toBe("BTE");
    expect(claveTipo({ clase: "invoice_extranjera" })).toBe("invoice_extranjera");
  });
});

describe("ids deterministas y presentación", () => {
  const d = { origen: "mock" as const, tipo: { clase: "dte" as const, codigo: 33 as const }, direccion: "emitido" as const, folio: "1201" };

  it("mismo documento y mismo uid → mismo id; cambia con uid, folio o discriminador, y no expone datos", () => {
    const id = idDocumentoSii("u1", d);
    expect(idDocumentoSii("u1", d)).toBe(id);
    expect(idDocumentoSii("u2", d)).not.toBe(id);
    expect(idDocumentoSii("u1", { ...d, folio: "1202" })).not.toBe(id);
    expect(idDocumentoSii("u1", d, "abc")).not.toBe(id);
    expect(id).toMatch(/^mock-[0-9a-f]{32}$/);
    expect(id).not.toContain("1201");
    expect(idObligacionSii("u1", "mock", { tipo: "F29", periodo: "2026-10", vencimiento: "2026-11-20" })).toBe(
      idObligacionSii("u1", "mock", { tipo: "F29", periodo: "2026-10", vencimiento: "2026-11-20" }),
    );
  });

  it("formatea CLP, fecha chilena y moneda extranjera sin float", () => {
    const fila = aFilaDocumento(
      {
        id: "x",
        ownerUid: "u1",
        creadoEn: 0,
        actualizadoEn: 0,
        tipo: { clase: "invoice_extranjera" },
        direccion: "recibido",
        folio: "INV-1",
        fechaEmision: "2026-11-03",
        contraparteNombre: "Proveedor de software",
        neto: 47_419,
        iva: 0,
        exento: 0,
        total: 47_419,
        moneda: "USD",
        montoMonedaOriginalMinor: 5_000,
        tipoCambio: { valor: "948.37", fecha: "2026-11-03", fuente: "Banco Central (demo)" },
        estadoPago: "pendiente",
        origen: "mock",
      },
      ["a revisar con el contador"],
    );
    expect(fila.fecha).toBe("03-11-2026");
    expect(fila.total).toMatch(/^\$\s?47\.419$/);
    expect(fila.detalleMoneda).toBe("USD 50,00 · tipo de cambio 948,37 del 03-11-2026 (Banco Central (demo))");
    expect(fila.estado).toBe("Pendiente");
    expect(fila.avisos).toEqual(["a revisar con el contador"]);
  });
});
