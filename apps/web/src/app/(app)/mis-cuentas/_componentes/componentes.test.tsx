/**
 * Humo de los componentes de "Mis cuentas": renderizan en el servidor con un
 * resumen sintético, sin jerga suelta y con el texto que pide la ficha.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { TaxDocument } from "@kuadrai/shared";
import { resumirCuentas } from "@/lib/data/mis-cuentas/resumen";
import { BoletasDelAnio } from "./boletas-del-anio";
import { Glosario, glosario } from "./glosario";
import { LoQueViene } from "./lo-que-viene";
import { TarjetasPrincipales } from "./tarjetas-principales";

const bhe = (id: string, folio: string, fecha: string, total: number, extra: Partial<TaxDocument> = {}) =>
  ({
    id,
    ownerUid: "u",
    creadoEn: 0,
    actualizadoEn: 0,
    tipo: { clase: "honorarios", codigo: "BHE" },
    direccion: "emitido",
    folio,
    fechaEmision: fecha,
    contraparteNombre: "Austral SpA",
    neto: total,
    iva: 0,
    exento: 0,
    total,
    moneda: "CLP",
    estadoPago: "pendiente",
    origen: "rcv_archivo",
    ...extra,
  }) as TaxDocument;

const resumen = resumirCuentas({
  hoy: "2026-12-05",
  documentos: [bhe("a", "101", "2026-12-02", 100_000, { contraparteId: "cp-spa" }), bhe("b", "102", "2026-12-03", 200_000, { contraparteId: "cp-persona", contraparteNombre: "María G." })],
  obligaciones: [],
  acuerdos: [],
  servicios: [],
  clientes: [
    { id: "cp-spa", retieneHonorarios: true },
    { id: "cp-persona", retieneHonorarios: false },
  ],
});

describe("componentes de Mis cuentas", () => {
  it("las tres tarjetas muestran sus títulos y montos en CLP", () => {
    const html = renderToStaticMarkup(<TarjetasPrincipales resumen={resumen} />);
    for (const t of ["Ganaste", "Te retuvieron", "Te deben", "$300.000", "$15.250", "$30.500", "k-num"]) expect(html).toContain(t);
  });

  it("lo que viene trae la frase de la Operación Renta", () => {
    const html = renderToStaticMarkup(<LoQueViene pasos={resumen.pasos} hoy={resumen.hoy} />);
    expect(html).toContain("Tus clientes ya retuvieron $15.250 por ti en 2026; en abril el SII lo usa para tu declaración.");
    expect(html).toContain("Operación Renta 2027");
    expect(html).toContain("A cuenta (retenido + PPM): $45.750");
  });

  it("cada boleta dice quién paga la retención", () => {
    const html = renderToStaticMarkup(<BoletasDelAnio boletas={resumen.boletasDelAnio} anio={2026} />);
    expect(html).toContain("Retuvo tu cliente");
    expect(html).toContain("Te toca a ti");
  });

  it("el glosario explica los cinco términos con la tasa de la tabla", () => {
    expect(glosario(2026).map((g) => g.termino)).toEqual(["BHE", "Retención", "PPM", "F29", "Operación Renta"]);
    const g = glosario(2026);
    expect(g[1]!.definicion).toContain("15,25 % en 2026, 16,00 % en 2027");
    expect(g[1]!.definicion).toContain("a cuenta de tus cotizaciones y tu impuesto anual");
    expect(g[1]!.definicion).toContain("empresa, institución pública o contribuyente con contabilidad; si no, la pagas tú como PPM");
    expect(g[3]!.definicion).toContain("vence el día 20 del mes siguiente (o el hábil siguiente); si no, el 12.");
    expect(g[4]!.definicion).toContain("primero para pagar tus cotizaciones previsionales");
    expect(g.map((x) => x.definicion).join(" ")).not.toContain("te devuelve lo que sobró");
    expect(glosario(2028)[1]!.definicion).toContain("17,00 % en 2028)");
    expect(renderToStaticMarkup(<Glosario anio={2026} />)).toContain("Pago provisional mensual");
  });
});
