/**
 * Resumen anual exportable (T-25): CSV para el contador o para revisar la
 * propuesta del SII. Lógica pura.
 *
 * - Separador ";" (Excel en español usa la coma decimal) y BOM UTF-8.
 * - Protegido contra inyección CSV/fórmulas: toda celda de texto que empiece
 *   con = + - @ (o sus variantes de ancho completo, aunque vengan tras espacios
 *   o nulos), tabulación o retorno de carro se prefija con un apóstrofo.
 * - Sin datos de terceros: no lleva nombre ni RUT de clientes, solo folio,
 *   fecha y si el cliente retuvo.
 * - Totales por mes con `totalizar` de Mis cuentas (PPM con `ppmDe`: un
 *   redondeo por mes y tasa, como el F29).
 */
import { FUENTE_PLAZOS, FUENTE_RETENCION, vencimientoF29 } from "@kuadrai/shared";
import { TEXTO_IMPUTACION_RENTA, totalizar, type BoletaResumen } from "@/lib/data/mis-cuentas/resumen";

export const SEPARADOR = ";";
export const BOM = "\uFEFF";

export const ENCABEZADO_MESES = [
  "Mes",
  "Boletas",
  "Bruto",
  "Retenido por clientes",
  "PPM a pagar por ti",
  "Retención por confirmar",
  "Líquido",
  "Vencimiento F29 (por internet)",
] as const;

export const ENCABEZADO_BOLETAS = ["Folio", "Fecha de emisión", "Quién paga la retención", "Tasa", "Bruto", "Retención", "Líquido", "Lo que te transfirió el cliente"] as const;

export const AVISO_CSV = "No es asesoría tributaria; ante dudas, revísalo con tu contador.";

const QUIEN: Record<BoletaResumen["quienRetiene"], string> = {
  cliente: "Tu cliente (retuvo)",
  tu: "Tú (PPM)",
  por_confirmar: "Por confirmar",
};

/**
 * Inicio peligroso: = + - @ (también en ancho completo) tras espacios o nulos
 * iniciales, o una tabulación / retorno de carro al comienzo.
 */
const RE_FORMULA = /^[\s\u0000]*[=+\-@＝＋－＠]|^[\t\r]/;

/** Escapa una celda: neutraliza fórmulas y entrecomilla si hace falta. */
export function celdaCsv(valor: string | number): string {
  let s = typeof valor === "number" ? String(valor) : valor;
  if (typeof valor === "string" && RE_FORMULA.test(s)) s = `'${s}`;
  if (/[";\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

function fila(celdas: readonly (string | number)[]): string {
  return celdas.map(celdaCsv).join(SEPARADOR);
}

function tasa(bp: number): string {
  return `${(bp / 100).toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;
}

/**
 * CSV del año: una fila por mes (enero a diciembre) con su total, y el detalle
 * de cada boleta. `boletas` ya viene filtrado por dueño; se usan solo las del año.
 */
export function generarCsvResumenAnual(boletas: readonly BoletaResumen[], anio: number): string {
  const delAnio = boletas.filter((b) => b.fechaEmision.startsWith(`${anio}-`));
  const lineas: string[] = [];

  lineas.push(fila([`Resumen anual de boletas de honorarios ${anio} (kuadrAI)`]));
  lineas.push(fila(ENCABEZADO_MESES));
  for (let m = 1; m <= 12; m++) {
    const periodo = `${anio}-${String(m).padStart(2, "0")}`;
    const t = totalizar(delAnio.filter((b) => b.fechaEmision.startsWith(`${periodo}-`)));
    lineas.push(fila([periodo, t.cantidadBoletas, t.bruto, t.retenidoPorClientes, t.aPagarPorTi, t.porConfirmar, t.liquido, t.aPagarPorTi > 0 ? vencimientoF29(periodo, true) : ""]));
  }
  const total = totalizar(delAnio);
  lineas.push(fila(["Total", total.cantidadBoletas, total.bruto, total.retenidoPorClientes, total.aPagarPorTi, total.porConfirmar, total.liquido, ""]));
  lineas.push("");

  lineas.push(fila(ENCABEZADO_BOLETAS));
  for (const b of [...delAnio].sort((x, y) => x.fechaEmision.localeCompare(y.fechaEmision) || x.folio.localeCompare(y.folio))) {
    lineas.push(fila([b.folio, b.fechaEmision, QUIEN[b.quienRetiene], tasa(b.tasaBp), b.bruto, b.retencion, b.bruto - b.retencion, b.aRecibir]));
  }
  lineas.push("");

  lineas.push(fila(["Fórmulas: retención = bruto × tasa del año, redondeada al peso; líquido = bruto − retención; PPM del mes = suma del bruto sin retención × tasa, redondeado al peso."]));
  lineas.push(fila([`Fuentes: ${FUENTE_RETENCION}; F29: ${FUENTE_PLAZOS} (día 20 por internet, si no el 12).`]));
  lineas.push(fila([TEXTO_IMPUTACION_RENTA]));
  lineas.push(fila([AVISO_CSV]));

  return BOM + lineas.join("\r\n") + "\r\n";
}

export function nombreArchivoCsv(anio: number): string {
  return `kuadrai-resumen-honorarios-${anio}.csv`;
}
