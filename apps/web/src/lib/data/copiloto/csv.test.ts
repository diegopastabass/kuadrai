import { describe, expect, it } from "vitest";
import { clp } from "@kuadrai/shared";
import type { BoletaResumen } from "@/lib/data/mis-cuentas/resumen";
import { BOM, ENCABEZADO_BOLETAS, ENCABEZADO_MESES, SEPARADOR, celdaCsv, generarCsvResumenAnual, nombreArchivoCsv } from "./csv";

function boleta(folio: string, fecha: string, bruto: number, quienRetiene: BoletaResumen["quienRetiene"], extra: Partial<BoletaResumen> = {}): BoletaResumen {
  const retencion = Math.round((bruto * 1525) / 10000);
  return {
    clave: `BHE:${folio}`,
    folio,
    fechaEmision: fecha,
    cliente: "Austral SpA 76.123.456-0",
    bruto: clp(bruto),
    tasaBp: 1525,
    retencion: clp(retencion),
    quienRetiene,
    aRecibir: clp(quienRetiene === "cliente" ? bruto - retencion : bruto),
    pago: "pagada",
    demo: false,
    ...extra,
  };
}

const lineas = (csv: string) => csv.replace(BOM, "").split("\r\n");

describe("celdaCsv: inyección de fórmulas", () => {
  it.each(["=1+1", "+1", "-1", "@SUMA(A1)", "\tx", "\rx", "=HYPERLINK(\"http://x\")"])("neutraliza %j con apóstrofo", (valor) => {
    const c = celdaCsv(valor);
    expect(c.replace(/^"/, "").startsWith("'")).toBe(true);
  });

  it.each([" =1+1", "  +1", "\u0000=1", "\u0000 @x", "\n-1", "＝1+1", "＋1", "－1", "＠SUMA(A1)", " ＝1"])("neutraliza espacios, nulos y ancho completo: %j", (valor) => {
    expect(celdaCsv(valor).replace(/^"/, "").startsWith("'")).toBe(true);
  });

  it("no toca textos con signos en medio", () => {
    expect(celdaCsv("a=b")).toBe("a=b");
    expect(celdaCsv("Tu cliente (retuvo)")).toBe("Tu cliente (retuvo)");
  });

  it("entrecomilla separadores, comillas y saltos de línea", () => {
    expect(celdaCsv("a;b")).toBe('"a;b"');
    expect(celdaCsv('di "hola"')).toBe('"di ""hola"""');
    expect(celdaCsv("a\nb")).toBe('"a\nb"');
    expect(celdaCsv("\r=1")).toBe(`"'\r=1"`);
  });

  it("deja tal cual textos y números normales", () => {
    expect(celdaCsv("Total")).toBe("Total");
    expect(celdaCsv(152500)).toBe("152500");
  });
});

describe("generarCsvResumenAnual", () => {
  const boletas = [
    boleta("101", "2026-11-03", 100_000, "cliente"),
    boleta("102", "2026-11-20", 200_000, "tu"),
    boleta("103", "2026-12-02", 50_001, "tu"),
    boleta("=cmd|' /C calc'!A0", "2026-12-03", 10_000, "por_confirmar"),
    boleta("900", "2025-12-30", 999_999, "tu"),
  ];
  const csv = generarCsvResumenAnual(boletas, 2026);
  const ls = lineas(csv);

  it("empieza con BOM y usa encabezados en español", () => {
    expect(csv.startsWith(BOM)).toBe(true);
    expect(ls[1]).toBe(ENCABEZADO_MESES.join(SEPARADOR));
    expect(ls).toContain(ENCABEZADO_BOLETAS.join(SEPARADOR));
  });

  it("una fila por mes, con PPM agrupado por mes y vencimiento del F29", () => {
    const nov = ls.find((l) => l.startsWith("2026-11;"));
    // Bruto 300.000; retenido 15.250; PPM round(200.000 × 15,25 %) = 30.500; líquido 254.250; F29 el lunes 21-12 (20 es domingo).
    expect(nov).toBe("2026-11;2;300000;15250;30500;0;254250;2026-12-21");
    const ene = ls.find((l) => l.startsWith("2026-01;"));
    expect(ene).toBe("2026-01;0;0;0;0;0;0;");
    expect(ls.filter((l) => /^2026-\d{2};/.test(l))).toHaveLength(12); // el detalle empieza con el folio
  });

  it("totales del año sin mezclar otros años", () => {
    const total = ls.find((l) => l.startsWith("Total;"));
    expect(total).toBeDefined();
    expect(total?.split(SEPARADOR)[1]).toBe("4");
    expect(total?.split(SEPARADOR)[2]).toBe("360001");
    expect(csv).not.toContain("999999");
  });

  it("neutraliza un folio malicioso y no incluye nombre ni RUT del cliente", () => {
    expect(csv).toContain("'=cmd|' /C calc'!A0");
    expect(ls.some((l) => l.startsWith("=") || l.startsWith("+") || l.startsWith("-") || l.startsWith("@"))).toBe(false);
    expect(csv).not.toContain("Austral");
    expect(csv).not.toMatch(/\d{1,2}\.\d{3}\.\d{3}-[\dkK]/);
  });

  it("incluye fórmula, fuentes y el aviso", () => {
    expect(csv).toContain("Ley 21.133");
    expect(csv).toContain("revísalo con tu contador");
  });

  it("nombre de archivo", () => {
    expect(nombreArchivoCsv(2026)).toBe("kuadrai-resumen-honorarios-2026.csv");
  });
});
