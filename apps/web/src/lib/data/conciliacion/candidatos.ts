/**
 * Arma la entrada del motor con datos ya leídos y validados (T-14). Puro: sin
 * Firestore, sin sesión; tests en `candidatos.test.ts`.
 *
 * - Saldo = monto del objetivo − lo aplicado en conciliaciones CONFIRMADAS.
 * - Cobros conciliables: enviado, pendiente o pagado (nunca borrador, anulado,
 *   rechazado, reembolsado ni ya conciliado).
 * - Documentos: pendientes o pagados en parte, en CLP y con total > 0; sin notas
 *   de crédito ni guías (no se pagan). Emitidos = por cobrar; recibidos = por pagar.
 * - Boletas (receipts) del usuario: por cobrar, por el líquido si el cliente
 *   retiene o por el bruto si no.
 * - Un documento o boleta que es el origen de un cobro no compite con ese cobro
 *   (es la misma plata): se concilia por el cobro.
 */
import {
  calcularRetencion,
  tasaRetencionBp,
  type BankMovement,
  type Charge,
  type Reconciliation,
  type ReconciliationRule,
  type Receipt,
  type TaxDocument,
} from "@kuadrai/shared";
import { hoySantiago } from "@/lib/data/finanzas-abiertas/vigencia";
import { clavePar, type CandidatoConciliable, type MovimientoConciliable, type ReglaConciliable, type TipoObjetivo } from "./motor";

export const ESTADOS_COBRO_CONCILIABLES: ReadonlySet<Charge["estado"]> = new Set(["enviado", "pendiente", "pagado"]);
/** Cobros que ya representan su documento de origen. */
const ESTADOS_COBRO_VIVOS: ReadonlySet<Charge["estado"]> = new Set(["enviado", "pendiente", "pagado", "conciliado"]);
export const ESTADOS_DOCUMENTO_CONCILIABLES = ["pendiente", "pagado_parcial"] as const satisfies ReadonlyArray<TaxDocument["estadoPago"]>;
/** Notas de crédito y guías de despacho: no se pagan. */
const CODIGOS_NO_PAGABLES: ReadonlySet<number> = new Set([52, 61, 112]);

const NOMBRE_DTE: Record<number, string> = {
  33: "factura",
  34: "factura exenta",
  39: "boleta",
  41: "boleta exenta",
  56: "nota de débito",
  110: "factura de exportación",
  111: "nota de débito de exportación",
};

export const claveObjetivo = (tipo: TipoObjetivo, id: string) => `${tipo}:${id}`;

/** Suma de `montoAplicado` por objetivo en conciliaciones confirmadas. */
export function aplicadoPorObjetivo(conciliaciones: readonly Reconciliation[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of conciliaciones) {
    if (c.estado !== "confirmado") continue;
    for (const o of c.objetivos) out.set(claveObjetivo(o.tipo, o.id), (out.get(claveObjetivo(o.tipo, o.id)) ?? 0) + o.montoAplicado);
  }
  return out;
}

/** Pares movimiento ↔ objetivo que la persona ya rechazó. */
export function paresRechazados(conciliaciones: readonly Reconciliation[]): Set<string> {
  const out = new Set<string>();
  for (const c of conciliaciones) {
    if (c.estado !== "rechazado") continue;
    for (const m of c.movementIds) for (const o of c.objetivos) out.add(clavePar(m, o.tipo, o.id));
  }
  return out;
}

export function etiquetaDocumento(d: TaxDocument): string {
  const base = d.tipo.clase === "dte" ? (NOMBRE_DTE[d.tipo.codigo] ?? "documento") : d.tipo.clase === "honorarios" ? (d.tipo.codigo === "BHE" ? "boleta de honorarios" : "boleta de terceros") : "invoice";
  return `${base}${d.direccion === "recibido" ? " recibida" : ""} folio ${d.folio}`;
}

export function etiquetaBoleta(r: Receipt): string {
  return `${r.tipo === "BHE" ? "boleta de honorarios" : "boleta de terceros"} folio ${r.folio}`;
}

/** Lo que el pagador transfiere por una boleta: el líquido si retiene, el bruto si no. */
export const montoEsperadoBoleta = (r: Receipt) => (r.conRetencion ? r.liquido : r.bruto);

function liquidoHonorarios(total: number, fechaEmision: string): number | null {
  try {
    return calcularRetencion(total, tasaRetencionBp(fechaEmision)).liquido;
  } catch {
    return null;
  }
}

/** Monto alternativo de un documento SIN pagos previos: neto (cliente retuvo el IVA) o líquido (retención de honorarios). */
function alternativoDocumento(d: TaxDocument, etiqueta: string): CandidatoConciliable["montoAlternativo"] {
  if (d.tipo.clase === "dte" && d.iva > 0 && d.direccion === "emitido") {
    return { monto: d.neto + d.exento, motivo: `el neto de la ${etiqueta} (el cliente pudo retener el IVA)` };
  }
  if (d.tipo.clase === "honorarios" && d.tipo.codigo === "BHE") {
    const liquido = liquidoHonorarios(d.total, d.fechaEmision);
    if (liquido !== null && liquido > 0 && liquido < d.total) return { monto: liquido, motivo: `el líquido de la ${etiqueta} (con la retención de honorarios)` };
  }
  return undefined;
}

export interface EntradaCandidatos {
  cobros: readonly Charge[];
  documentos: readonly TaxDocument[];
  boletas: readonly Receipt[];
  conciliaciones: readonly Reconciliation[];
  /**
   * Orígenes (`origen.id`) de cobros ya conciliados, leídos aparte para no gastar
   * el tope de cobros en los viejos: su documento o boleta tampoco compite.
   */
  origenesConciliados?: Iterable<string>;
}

export function construirCandidatos(e: EntradaCandidatos): CandidatoConciliable[] {
  const aplicado = aplicadoPorObjetivo(e.conciliaciones);
  const saldoDe = (tipo: TipoObjetivo, id: string, total: number) => total - (aplicado.get(claveObjetivo(tipo, id)) ?? 0);
  const origenesDeCobros = new Set([...e.cobros.filter((c) => ESTADOS_COBRO_VIVOS.has(c.estado)).map((c) => c.origen.id), ...(e.origenesConciliados ?? [])]);
  const out: CandidatoConciliable[] = [];

  for (const c of e.cobros) {
    if (!ESTADOS_COBRO_CONCILIABLES.has(c.estado)) continue;
    const saldo = saldoDe("charge", c.id, c.monto);
    if (saldo <= 0) continue;
    out.push({
      tipo: "charge",
      id: c.id,
      sentido: "por_cobrar",
      saldo,
      fecha: hoySantiago(new Date(c.creadoEn)),
      etiqueta: `cobro ${c.referencia}`,
      referencia: c.referencia,
      nombre: c.pagadorNombre,
      cobroPagado: c.estado === "pagado",
    });
  }

  for (const d of e.documentos) {
    if (!(ESTADOS_DOCUMENTO_CONCILIABLES as readonly string[]).includes(d.estadoPago)) continue;
    if (d.tipo.clase === "dte" && CODIGOS_NO_PAGABLES.has(d.tipo.codigo)) continue;
    if (d.moneda !== "CLP" || d.total <= 0 || origenesDeCobros.has(d.id)) continue;
    const saldo = saldoDe("taxDocument", d.id, d.total);
    if (saldo <= 0) continue;
    const etiqueta = etiquetaDocumento(d);
    const sinPagos = saldo === d.total;
    out.push({
      tipo: "taxDocument",
      id: d.id,
      sentido: d.direccion === "emitido" ? "por_cobrar" : "por_pagar",
      saldo,
      fecha: d.fechaEmision,
      etiqueta,
      rutIndex: d.rutIndex,
      contraparteId: d.contraparteId,
      nombre: d.contraparteNombre,
      montoAlternativo: sinPagos ? alternativoDocumento(d, etiqueta) : undefined,
    });
  }

  for (const r of e.boletas) {
    if (origenesDeCobros.has(r.id)) continue;
    const saldo = saldoDe("receipt", r.id, montoEsperadoBoleta(r));
    if (saldo <= 0) continue;
    out.push({ tipo: "receipt", id: r.id, sentido: "por_cobrar", saldo, fecha: r.fechaEmision, etiqueta: etiquetaBoleta(r) });
  }
  return out;
}

export function movimientoConciliable(m: BankMovement): MovimientoConciliable {
  return { id: m.id, fecha: m.fecha, monto: m.monto, glosa: m.glosaEnmascarada, rutOrigenIndex: m.rutOrigenIndex, nombreOrigen: m.nombreOrigen };
}

export function reglaConciliable(r: ReconciliationRule): ReglaConciliable {
  return { id: r.id, patron: r.patron, contraparteId: r.contraparteId };
}

/** Patrón de una regla a partir del nombre de origen que informa el banco (nunca de la glosa). */
export function patronDesdeNombre(nombreOrigen: string | undefined): string | null {
  if (!nombreOrigen) return null;
  const p = nombreOrigen
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9 .&-]+/g, " ")
    .split(/\s+/)
    // Sin datos personales en la regla: fuera tokens con forma de RUT o de cuenta.
    .filter((t) => /[A-Z0-9]/.test(t) && !pareceRutOCuenta(t))
    .join(" ")
    .slice(0, 200)
    .trim();
  return p.replace(/[^A-Z0-9]/g, "").length >= 3 ? p : null;
}

/** Token con forma de RUT (con o sin puntos, enmascarado o no) o con 6 o más dígitos. */
function pareceRutOCuenta(token: string): boolean {
  const digitos = token.replace(/\D/g, "").length;
  return digitos >= 6 || /\d.*-[0-9K]$|^-[0-9K]$/.test(token);
}
