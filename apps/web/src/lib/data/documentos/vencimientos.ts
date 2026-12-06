/**
 * Lógica pura de deudas y vencimientos (sin Next ni Firebase, testeable).
 * Las fechas son calendario "YYYY-MM-DD" en America/Santiago.
 */
import type { Obligation, TaxDocument } from "@kuadrai/shared";

/** Ventana de "próximo a vencer". */
export const DIAS_PROXIMO = 7;

export type ClaseVencimiento = "vencida" | "proxima" | "futura" | "pagada";

const fmtSantiago = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" });

/** Hoy en Chile continental como "YYYY-MM-DD". */
export function hoySantiago(ms: number): string {
  return fmtSantiago.format(new Date(ms));
}

function aUtc(fecha: string): number {
  const [y, m, d] = fecha.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

/** Días calendario de `hoy` a `fecha` (negativo si ya pasó). */
export function diasHasta(hoy: string, fecha: string): number {
  return Math.round((aUtc(fecha) - aUtc(hoy)) / 86_400_000);
}

/**
 * Vencida: marcada como vencida o pendiente con fecha pasada.
 * Próxima: pendiente que vence entre hoy y hoy + 7 días (incluidos).
 */
export function clasificarVencimiento(o: Pick<Obligation, "vencimiento" | "estado">, hoy: string): ClaseVencimiento {
  if (o.estado === "pagada") return "pagada";
  const dias = diasHasta(hoy, o.vencimiento);
  if (o.estado === "vencida" || dias < 0) return "vencida";
  return dias <= DIAS_PROXIMO ? "proxima" : "futura";
}

export interface ObligacionesAgrupadas<T> {
  vencidas: T[];
  proximas: T[];
  futuras: T[];
  pagadas: T[];
}

/** Agrupa por clase; dentro de cada grupo, de la más urgente a la menos (pagadas: la más reciente primero). */
export function agruparObligaciones<T extends Pick<Obligation, "vencimiento" | "estado">>(obls: readonly T[], hoy: string): ObligacionesAgrupadas<T> {
  const g: ObligacionesAgrupadas<T> = { vencidas: [], proximas: [], futuras: [], pagadas: [] };
  const clave = { vencida: "vencidas", proxima: "proximas", futura: "futuras", pagada: "pagadas" } as const;
  for (const o of obls) g[clave[clasificarVencimiento(o, hoy)]].push(o);
  const asc = (a: T, b: T) => a.vencimiento.localeCompare(b.vencimiento);
  g.vencidas.sort(asc);
  g.proximas.sort(asc);
  g.futuras.sort(asc);
  g.pagadas.sort((a, b) => b.vencimiento.localeCompare(a.vencimiento));
  return g;
}

/** "dd-mm-aaaa", formato habitual en Chile. */
export function formatearFecha(fecha: string): string {
  const [y, m, d] = fecha.split("-");
  return `${d}-${m}-${y}`;
}

/** Texto del plazo en español de Chile. */
export function textoPlazo(o: Pick<Obligation, "vencimiento" | "estado">, hoy: string): string {
  if (o.estado === "pagada") return `Pagada (vencía el ${formatearFecha(o.vencimiento)})`;
  const dias = diasHasta(hoy, o.vencimiento);
  if (dias === 0) return "Vence hoy";
  if (dias === 1) return "Vence mañana";
  if (dias > 1) return `Vence en ${dias} días (${formatearFecha(o.vencimiento)})`;
  if (dias === -1) return "Venció ayer";
  return `Venció hace ${-dias} días (${formatearFecha(o.vencimiento)})`;
}

export type GrupoOrigen = "demo" | "archivo" | "otros";

/** Grupo de origen de un documento: la demo y tus archivos del SII se muestran por separado. */
export function grupoOrigen(origen: TaxDocument["origen"]): GrupoOrigen {
  if (origen === "mock") return "demo";
  if (origen === "rcv_archivo") return "archivo";
  return "otros";
}

export type ResumenPorOrigen = Record<GrupoOrigen, ResumenPendientes>;

export function resumenPorOrigen(docs: readonly Pick<TaxDocument, "tipo" | "direccion" | "estadoPago" | "total" | "origen">[]): ResumenPorOrigen {
  return {
    demo: resumenPendientes(docs.filter((d) => grupoOrigen(d.origen) === "demo")),
    archivo: resumenPendientes(docs.filter((d) => grupoOrigen(d.origen) === "archivo")),
    otros: resumenPendientes(docs.filter((d) => grupoOrigen(d.origen) === "otros")),
  };
}

export interface ResumenPendientes {
  porCobrar: number;
  documentosPorCobrar: number;
  porPagar: number;
  documentosPorPagar: number;
}

/**
 * Totales de documentos impagos (pendientes o con pago parcial, por su total).
 * Excluye guías de despacho (52) y notas de crédito (61), que no generan cobro.
 */
export function resumenPendientes(docs: readonly Pick<TaxDocument, "tipo" | "direccion" | "estadoPago" | "total">[]): ResumenPendientes {
  const r: ResumenPendientes = { porCobrar: 0, documentosPorCobrar: 0, porPagar: 0, documentosPorPagar: 0 };
  for (const d of docs) {
    if (d.estadoPago !== "pendiente" && d.estadoPago !== "pagado_parcial") continue;
    if (d.tipo.clase === "dte" && (d.tipo.codigo === 52 || d.tipo.codigo === 61 || d.tipo.codigo === 112)) continue;
    if (d.direccion === "emitido") {
      r.porCobrar += d.total;
      r.documentosPorCobrar += 1;
    } else {
      r.porPagar += d.total;
      r.documentosPorPagar += 1;
    }
  }
  return r;
}
