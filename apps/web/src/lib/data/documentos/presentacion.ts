/**
 * Formato de documentos y obligaciones para la UI (puro, testeable). El
 * servidor entrega filas ya formateadas: el cliente no recibe documentos crudos.
 */
import { CODIGOS_DTE, clp, formatearClp, type Obligation, type TaxDocument } from "@kuadrai/shared";
import { claveTipo, type TipoFiltro } from "./filtros";
import { clasificarVencimiento, formatearFecha, textoPlazo, type ClaseVencimiento } from "./vencimientos";

export const ETIQUETA_TIPO: Record<TipoFiltro, string> = {
  "dte-33": `33 · ${CODIGOS_DTE[33]}`,
  "dte-34": `34 · ${CODIGOS_DTE[34]}`,
  "dte-39": `39 · ${CODIGOS_DTE[39]}`,
  "dte-41": `41 · ${CODIGOS_DTE[41]}`,
  "dte-52": `52 · ${CODIGOS_DTE[52]}`,
  "dte-56": `56 · ${CODIGOS_DTE[56]}`,
  "dte-61": `61 · ${CODIGOS_DTE[61]}`,
  "dte-110": `110 · ${CODIGOS_DTE[110]}`,
  "dte-111": `111 · ${CODIGOS_DTE[111]}`,
  "dte-112": `112 · ${CODIGOS_DTE[112]}`,
  BHE: "Boleta de Honorarios Electrónica (BHE)",
  BTE: "Boleta de Prestación de Servicios de Terceros (BTE)",
  invoice_extranjera: "Invoice de proveedor extranjero",
};

export const ETIQUETA_DIRECCION: Record<TaxDocument["direccion"], string> = {
  emitido: "Emitido",
  recibido: "Recibido",
};

export type ColorEstado = "green" | "yellow" | "orange" | "red" | "gray";

export const ESTADO_PAGO: Record<TaxDocument["estadoPago"], { etiqueta: string; color: ColorEstado }> = {
  pendiente: { etiqueta: "Pendiente", color: "yellow" },
  pagado_parcial: { etiqueta: "Pago parcial", color: "orange" },
  pagado: { etiqueta: "Pagado", color: "green" },
  anulado: { etiqueta: "Anulado", color: "gray" },
};

export const ETIQUETA_OBLIGACION: Record<Obligation["tipo"], string> = {
  F29: "F29 (IVA mensual)",
  giro: "Giro",
  renta_F22: "Renta (F22)",
  ppm: "PPM",
  retencion: "Retención de honorarios",
  otro: "Otra obligación",
};

export const CLASE_VENCIMIENTO: Record<ClaseVencimiento, { etiqueta: string; color: ColorEstado }> = {
  vencida: { etiqueta: "Vencida", color: "red" },
  proxima: { etiqueta: "Vence pronto", color: "orange" },
  futura: { etiqueta: "Al día", color: "gray" },
  pagada: { etiqueta: "Pagada", color: "green" },
};

/** Etiqueta del origen: la demo se nombra siempre como tal. */
export const ETIQUETA_ORIGEN: Record<TaxDocument["origen"], string> = {
  mock: "Datos de demostración",
  rcv_archivo: "Tu archivo del SII",
  ocr: "Documento escaneado",
  manual: "Ingreso manual",
};

export interface FilaDocumento extends Record<string, unknown> {
  id: string;
  origen: string;
  esDemo: boolean;
  fecha: string;
  tipo: string;
  folio: string;
  contraparte: string;
  direccion: string;
  total: string;
  /** Monto original y tipo de cambio con su fuente (documentos en moneda extranjera). */
  detalleMoneda?: string;
  estado: string;
  colorEstado: ColorEstado;
  avisos: string[];
}

/** Decimal en texto ("948.37") → "948,37" sin pasar por float. */
function decimalEsCl(valor: string): string {
  const [ent, dec] = valor.split(".");
  const entero = (ent ?? "0").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return dec ? `${entero},${dec}` : entero;
}

/** Unidades menores (centavos) → "USD 1.234,56" con aritmética entera. */
function montoOriginal(minor: number, moneda: string): string {
  const signo = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  return `${moneda} ${signo}${decimalEsCl(`${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`)}`;
}

export function aFilaDocumento(doc: TaxDocument, avisos: string[] = []): FilaDocumento {
  const estado = ESTADO_PAGO[doc.estadoPago];
  const fila: FilaDocumento = {
    id: doc.id,
    origen: ETIQUETA_ORIGEN[doc.origen],
    esDemo: doc.origen === "mock",
    fecha: formatearFecha(doc.fechaEmision),
    tipo: ETIQUETA_TIPO[claveTipo(doc.tipo)],
    folio: doc.folio,
    contraparte: doc.contraparteNombre || "Sin nombre",
    direccion: ETIQUETA_DIRECCION[doc.direccion],
    total: formatearClp(clp(doc.total)),
    estado: estado.etiqueta,
    colorEstado: estado.color,
    avisos,
  };
  if (doc.moneda !== "CLP" && doc.montoMonedaOriginalMinor !== undefined) {
    const tc = doc.tipoCambio;
    fila.detalleMoneda = tc
      ? `${montoOriginal(doc.montoMonedaOriginalMinor, doc.moneda)} · tipo de cambio ${decimalEsCl(tc.valor)} del ${formatearFecha(tc.fecha)} (${tc.fuente})`
      : montoOriginal(doc.montoMonedaOriginalMinor, doc.moneda);
  }
  return fila;
}

export interface FilaObligacion {
  id: string;
  tipo: string;
  descripcion: string;
  monto: string;
  plazo: string;
  clase: ClaseVencimiento;
  etiquetaClase: string;
  colorClase: ColorEstado;
  fuente: string;
}

export function aFilaObligacion(o: Obligation, hoy: string): FilaObligacion {
  const clase = clasificarVencimiento(o, hoy);
  return {
    id: o.id,
    tipo: ETIQUETA_OBLIGACION[o.tipo],
    descripcion: o.descripcion,
    monto: o.monto > 0 ? formatearClp(clp(o.monto)) : "Monto por estimar",
    plazo: textoPlazo(o, hoy),
    clase,
    etiquetaClase: CLASE_VENCIMIENTO[clase].etiqueta,
    colorClase: CLASE_VENCIMIENTO[clase].color,
    fuente: o.fuente,
  };
}
