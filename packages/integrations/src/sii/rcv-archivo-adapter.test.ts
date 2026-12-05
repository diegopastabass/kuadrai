import { describe, expect, it } from "vitest";
import { calcularDv } from "@kuadrai/shared";
import { ArchivoCsvError, esCeldaPeligrosa, parsearCsv } from "./csv";
import { parsearFechaRcv, parsearMontoRcv, RcvArchivoAdapter } from "./rcv-archivo-adapter";

/** RUT sintético válido (módulo 11) a partir de un cuerpo ficticio. */
const rut = (cuerpo: number) => `${cuerpo}-${calcularDv(cuerpo)}`;
const RUT_A = rut(77_100_200);
const RUT_B = rut(76_543_210);

const ENCABEZADO = "Nro;Tipo Doc;Tipo Compra;RUT Proveedor;Razon Social;Folio;Fecha Docto;Monto Exento;Monto Neto;Monto IVA Recuperable;Monto Total";
const fila = (n: number, tipo: string, r: string, razon: string, folio: string, fecha: string, exento: string, neto: string, iva: string, total: string) =>
  [n, tipo, "Del Giro", r, razon, folio, fecha, exento, neto, iva, total].join(";");

const csv = (...filas: string[]) => [ENCABEZADO, ...filas].join("\r\n");

describe("parsearCsv", () => {
  it("tolera BOM, comillas con separador, comillas escapadas, saltos de línea citados y LF/CRLF", () => {
    const texto = '﻿a;b;c\r\n"x;1";"dijo ""hola""";"línea\nnueva"\n\n3;;fin';
    expect(parsearCsv(texto)).toEqual([
      ["a", "b", "c"],
      ["x;1", 'dijo "hola"', "línea\nnueva"],
      ["3", "", "fin"],
    ]);
  });

  it("rechaza comillas sin cerrar o texto después de la comilla de cierre", () => {
    expect(() => parsearCsv('a;b\n"abierta;2')).toThrow(ArchivoCsvError);
    expect(() => parsearCsv('a;b\n"x"y;2')).toThrow(ArchivoCsvError);
  });

  it("rechaza archivos enormes, con demasiadas filas o vacíos", () => {
    expect(() => parsearCsv("a;b\n" + "x".repeat(600 * 1024))).toThrow(expect.objectContaining({ codigo: "archivo_muy_grande" }));
    const muchas = ["a;b", ...Array.from({ length: 11 }, (_, i) => `${i};x`)].join("\n");
    expect(() => parsearCsv(muchas, { maxFilas: 10 })).toThrow(expect.objectContaining({ codigo: "demasiadas_filas" }));
    expect(() => parsearCsv("﻿\r\n\n")).toThrow(expect.objectContaining({ codigo: "vacio" }));
    expect(() => parsearCsv("a;" + "b".repeat(501))).toThrow(expect.objectContaining({ codigo: "formato_invalido" }));
  });

  it("detecta celdas con fórmula (= + - @, tab, CR)", () => {
    for (const c of ["=1+1", "+56", "-2", "@SUM(A1)", " =cmd", "\t=1", "\r=1", "\u0001=HYPERLINK(1)", "​@SUM(A1)", "﻿+1", "\u0085-1"]) expect(esCeldaPeligrosa(c), JSON.stringify(c)).toBe(true);
    for (const c of ["Ferretería", "12345", "", "a=b"]) expect(esCeldaPeligrosa(c)).toBe(false);
  });
});

describe("RcvArchivoAdapter", () => {
  it("mapea las columnas [NO VERIFICADO] y devuelve el RUT aparte, nunca en el documento", async () => {
    const adapter = new RcvArchivoAdapter(
      csv(
        fila(1, "33", RUT_A, "Distribuidora Quillay SpA", "1201", "15/10/2026", "0", "100.000", "19.000", "119.000"),
        fila(2, "34", `"${RUT_B.replace(/^(\d{2})(\d{3})(\d{3})/, "$1.$2.$3")}"`, '"Arriendos ""Maitén"" SpA"', "88", "2026-10-20", "50000", "0", "0", "50000"),
      ),
      { direccion: "recibido" },
    );
    const r = adapter.procesar();
    expect(r.errores).toEqual([]);
    expect(r.totalFilas).toBe(2);
    expect(r.filas[0]).toMatchObject({
      fila: 1,
      rutContraparte: RUT_A,
      documento: { tipo: { clase: "dte", codigo: 33 }, direccion: "recibido", folio: "1201", fechaEmision: "2026-10-15", neto: 100_000, iva: 19_000, exento: 0, total: 119_000, estadoPago: "pendiente", origen: "rcv_archivo" },
    });
    expect(r.filas[1]?.rutContraparte).toBe(RUT_B);
    expect(r.filas[1]?.documento.contraparteNombre).toBe('Arriendos "Maitén" SpA');
    for (const f of r.filas) expect(JSON.stringify(f.documento)).not.toContain(f.rutContraparte.split("-")[0]);

    const docs = await adapter.listarDocumentos({ uid: "u1", desde: "2026-10-16", hasta: "2026-10-31", direccion: "todos" });
    expect(docs.map((d) => d.folio)).toEqual(["88"]);
    expect(await adapter.listarObligaciones({ uid: "u1", desde: "2026-01-01", hasta: "2026-12-31", direccion: "todos" })).toEqual([]);
  });

  it("acepta bytes con BOM y Windows-1252", () => {
    const utf8 = new TextEncoder().encode("﻿" + csv(fila(1, "33", RUT_A, "Ñandú Ltda.", "1", "01/11/2026", "", "1000", "190", "1190")));
    expect(new RcvArchivoAdapter(utf8, { direccion: "emitido" }).procesar().filas[0]?.documento.contraparteNombre).toBe("Ñandú Ltda.");
    const latin1 = Uint8Array.from(Buffer.from(csv(fila(1, "33", RUT_A, "Ñandú Ltda.", "1", "01/11/2026", "", "1000", "190", "1190")), "latin1"));
    expect(new RcvArchivoAdapter(latin1, { direccion: "emitido" }).procesar().filas[0]?.documento.contraparteNombre).toBe("Ñandú Ltda.");
  });

  it("filas maliciosas: rechaza fórmulas y RUT inválidos con errores por fila SIN datos", () => {
    const r = new RcvArchivoAdapter(
      csv(
        fila(1, "33", RUT_A, '=HYPERLINK("http://malo.example","clic")', "1", "01/10/2026", "0", "1000", "190", "1190"),
        fila(2, "33", RUT_A, "Proveedor", "2", "01/10/2026", "0", "1000", "190", "@SUM(A1:A9)"),
        fila(3, "33", "12345678-9", "Proveedor", "3", "01/10/2026", "0", "1000", "190", "1190"),
        fila(4, "33", "+56912345678", "Proveedor", "4", "01/10/2026", "0", "1000", "190", "1190"),
        fila(5, "33", RUT_A, "Proveedor", "5", "01/10/2026", "0", "-1000", "190", "1190"),
        fila(6, "46", RUT_A, "Proveedor", "6", "01/10/2026", "0", "1000", "190", "1190"),
        fila(7, "33", RUT_A, "Proveedor", "7", "31/02/2026", "0", "1000", "190", "1190"),
        fila(8, "33", RUT_A, "Proveedor", "8", "01/10/2026", "0", "1.5", "190", "1190"),
        fila(9, "33", RUT_A, "Proveedor", "9A", "01/10/2026", "0", "1000", "190", "1190"),
        "10;33",
        // Bypass M1: caracteres de control o invisibles delante de la fórmula.
        fila(11, "33", RUT_A, "\u0001=HYPERLINK(1)", "11", "01/10/2026", "0", "1000", "190", "1190"),
        fila(12, "33", RUT_A, "\u0002\u0003​@SUM(A1)", "12", "01/10/2026", "0", "1000", "190", "1190"),
        // B3: total vacío.
        fila(13, "33", RUT_A, "Proveedor", "13", "01/10/2026", "0", "1000", "190", ""),
        fila(14, "33", RUT_A, "Proveedor sano", "14", "01/10/2026", "0", "1000", "190", "1190"),
      ),
      { direccion: "recibido" },
    ).procesar();
    expect(r.filas.map((f) => f.fila)).toEqual([14]);
    expect(r.filas[0]?.documento.contraparteNombre).toBe("Proveedor sano");
    expect(r.errores).toEqual([
      { fila: 1, codigo: "celda_peligrosa", campo: "razonSocial" },
      { fila: 2, codigo: "celda_peligrosa", campo: "montoTotal" },
      { fila: 3, codigo: "rut_invalido", campo: "rut" },
      { fila: 4, codigo: "celda_peligrosa", campo: "rut" },
      { fila: 5, codigo: "celda_peligrosa", campo: "montoNeto" },
      { fila: 6, codigo: "tipo_no_soportado", campo: "tipoDoc" },
      { fila: 7, codigo: "fecha_invalida", campo: "fecha" },
      { fila: 8, codigo: "monto_invalido", campo: "montoNeto" },
      { fila: 9, codigo: "folio_invalido", campo: "folio" },
      { fila: 10, codigo: "columnas_incompletas" },
      { fila: 11, codigo: "celda_peligrosa", campo: "razonSocial" },
      { fila: 12, codigo: "celda_peligrosa", campo: "razonSocial" },
      { fila: 13, codigo: "monto_invalido", campo: "montoTotal" },
    ]);
    // Los errores no filtran nada del archivo.
    const serializado = JSON.stringify(r.errores);
    for (const prohibido of ["HYPERLINK", "SUM", "12345678", "56912345678", "Proveedor"]) expect(serializado).not.toContain(prohibido);
  });

  it("rechaza archivos enormes antes de parsear, encabezados con fórmula y columnas faltantes", () => {
    const enorme = new Uint8Array(600 * 1024).fill(0x41);
    expect(() => new RcvArchivoAdapter(enorme, { direccion: "recibido" })).toThrow(expect.objectContaining({ codigo: "archivo_muy_grande" }));
    expect(() => new RcvArchivoAdapter("=cmd;Tipo Doc\n1;33", { direccion: "recibido" }).procesar()).toThrow(expect.objectContaining({ codigo: "formato_invalido" }));
    expect(() => new RcvArchivoAdapter("Folio;Monto Total\n1;100", { direccion: "recibido" }).procesar()).toThrow(expect.objectContaining({ codigo: "columnas_faltantes" }));
    const muchas = csv(...Array.from({ length: 6 }, (_, i) => fila(i + 1, "33", RUT_A, "P", String(i + 1), "01/10/2026", "0", "1", "0", "1")));
    expect(() => new RcvArchivoAdapter(muchas, { direccion: "recibido", limites: { maxFilas: 5 } }).procesar()).toThrow(expect.objectContaining({ codigo: "demasiadas_filas" }));
  });

  it("parsers de fecha y monto", () => {
    expect(parsearFechaRcv("5/1/2026")).toBe("2026-01-05");
    expect(parsearFechaRcv("2026-13-01")).toBeNull();
    expect(parsearMontoRcv("1.234.567")).toBe(1_234_567);
    expect(parsearMontoRcv("")).toBe(0);
    expect(parsearMontoRcv("12,5")).toBeNull();
    expect(parsearMontoRcv("1.23")).toBeNull();
  });
});
