/**
 * Lógica pura de filtros del listado de documentos (sin Next ni Firebase, testeable).
 * Los filtros llegan por `searchParams`: todo valor inválido se descarta en
 * silencio (nunca se refleja tal cual en la UI ni llega a la consulta).
 */
import { z } from "zod";
import type { TaxDocument } from "@kuadrai/shared";

export const TIPOS_FILTRO = [
  "dte-33",
  "dte-34",
  "dte-39",
  "dte-41",
  "dte-52",
  "dte-56",
  "dte-61",
  "dte-110",
  "dte-111",
  "dte-112",
  "BHE",
  "BTE",
  "invoice_extranjera",
] as const;
export type TipoFiltro = (typeof TIPOS_FILTRO)[number];

export const DIRECCIONES = ["emitido", "recibido"] as const;
export const ESTADOS_PAGO = ["pendiente", "pagado_parcial", "pagado", "anulado"] as const;
export const ORIGENES = ["mock", "rcv_archivo", "ocr", "manual"] as const;

const FechaFiltro = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((f) => {
    const [y, m, d] = f.split("-").map(Number) as [number, number, number];
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  });

export const FiltrosDocumentosSchema = z.object({
  tipo: z.enum(TIPOS_FILTRO).optional(),
  direccion: z.enum(DIRECCIONES).optional(),
  desde: FechaFiltro.optional(),
  hasta: FechaFiltro.optional(),
  estadoPago: z.enum(ESTADOS_PAGO).optional(),
  origen: z.enum(ORIGENES).optional(),
});
export type FiltrosDocumentos = z.infer<typeof FiltrosDocumentosSchema>;

type SearchParams = Record<string, string | string[] | undefined>;

/** Lee los filtros de `searchParams` campo a campo: lo inválido se ignora. */
export function parsearFiltros(sp: SearchParams): FiltrosDocumentos {
  const filtros: FiltrosDocumentos = {};
  const campos = FiltrosDocumentosSchema.shape;
  for (const clave of Object.keys(campos) as (keyof FiltrosDocumentos)[]) {
    const crudo = sp[clave];
    const valor = Array.isArray(crudo) ? crudo[0] : crudo;
    if (valor === undefined || valor === "") continue;
    const r = campos[clave].safeParse(valor);
    if (r.success && r.data !== undefined) (filtros as Record<string, string>)[clave] = r.data;
  }
  // Rango al revés: se invierte en vez de devolver una lista vacía sin explicación.
  if (filtros.desde && filtros.hasta && filtros.desde > filtros.hasta) {
    [filtros.desde, filtros.hasta] = [filtros.hasta, filtros.desde];
  }
  return filtros;
}

/** Serializa los filtros a query string (orden estable, sin vacíos). */
export function aQueryString(f: FiltrosDocumentos): string {
  const p = new URLSearchParams();
  for (const clave of ["tipo", "direccion", "desde", "hasta", "estadoPago", "origen"] as const) {
    const v = f[clave];
    if (v) p.set(clave, v);
  }
  return p.toString();
}

export function claveTipo(tipo: TaxDocument["tipo"]): TipoFiltro {
  if (tipo.clase === "dte") return `dte-${tipo.codigo}`;
  if (tipo.clase === "honorarios") return tipo.codigo;
  return "invoice_extranjera";
}

export function hayFiltros(f: FiltrosDocumentos): boolean {
  return Object.values(f).some((v) => v !== undefined);
}

type DocFiltrable = Pick<TaxDocument, "tipo" | "direccion" | "fechaEmision" | "estadoPago" | "folio"> & Partial<Pick<TaxDocument, "origen">>;

/** Aplica los filtros y ordena por fecha de emisión descendente (desempate por folio). */
export function filtrarDocumentos<T extends DocFiltrable>(docs: readonly T[], f: FiltrosDocumentos): T[] {
  return docs
    .filter(
      (d) =>
        (!f.tipo || claveTipo(d.tipo) === f.tipo) &&
        (!f.direccion || d.direccion === f.direccion) &&
        (!f.estadoPago || d.estadoPago === f.estadoPago) &&
        (!f.origen || d.origen === f.origen) &&
        (!f.desde || d.fechaEmision >= f.desde) &&
        (!f.hasta || d.fechaEmision <= f.hasta),
    )
    .sort((a, b) => (a.fechaEmision === b.fechaEmision ? b.folio.localeCompare(a.folio) : b.fechaEmision.localeCompare(a.fechaEmision)));
}
