/**
 * "Cobrar esta boleta" (freelancer): lógica pura, sin Firebase ni Next.
 *
 * Un cobro de un acuerdo (`charges.origen = { tipo: "acuerdo", id }`) no guarda
 * a qué boleta corresponde: el pago preparado de la pyme lo asocia por monto
 * (`lib/data/pagos/preparar.ts`, `montoEsperado`). Aquí se usa la misma regla
 * para saber qué boletas ya tienen cobro y no crear dos por la misma:
 *
 * - Monto a cobrar: el líquido si la boleta lleva retención; si no, el bruto.
 * - Cobros vivos (todo menos anulado, rechazado o reembolsado) se reparten entre
 *   las boletas del acuerdo con su mismo monto: primero las que calzan (como
 *   `elegirBoleta` de preparar.ts) y, dentro de eso, de la más antigua a la más
 *   nueva (boletas por fecha de emisión, cobros por fecha de creación). Así una
 *   boleta vieja que no calza no "absorbe" el cobro de la que sí calza.
 * - Una boleta se puede cobrar solo si calza con lo confirmado y no le tocó cobro.
 */
import type { Charge, Receipt } from "@kuadrai/shared";

/** Estados de cobro que ya no respaldan una boleta (se puede volver a cobrar). */
export const ESTADOS_COBRO_CANCELADO: ReadonlySet<Charge["estado"]> = new Set(["anulado", "rechazado", "reembolsado"]);

/** Lo que paga el cliente por la boleta: con retención, el líquido; sin ella, el bruto. */
export function montoACobrar(boleta: Pick<Receipt, "conRetencion" | "liquido" | "bruto">): number {
  return boleta.conRetencion ? boleta.liquido : boleta.bruto;
}

export type BoletaParaCobro = Pick<Receipt, "id" | "fechaEmision" | "creadoEn" | "conRetencion" | "liquido" | "bruto" | "cruce">;
export type CobroDeAcuerdo = Pick<Charge, "id" | "referencia" | "monto" | "estado" | "creadoEn">;

/** receiptId → cobro vivo que la respalda (o `null` si no tiene). */
export function asignarCobros(boletas: readonly BoletaParaCobro[], cobros: readonly CobroDeAcuerdo[]): Map<string, CobroDeAcuerdo | null> {
  const asignacion = new Map<string, CobroDeAcuerdo | null>(boletas.map((b) => [b.id, null]));
  const vivos = cobros.filter((c) => !ESTADOS_COBRO_CANCELADO.has(c.estado)).sort((a, b) => a.creadoEn - b.creadoEn || a.id.localeCompare(b.id));
  const calza = (b: BoletaParaCobro) => (b.cruce?.estado === "calza" ? 0 : 1);
  const antiguas = [...boletas].sort((a, b) => calza(a) - calza(b) || a.fechaEmision.localeCompare(b.fechaEmision) || a.creadoEn - b.creadoEn || a.id.localeCompare(b.id));
  for (const c of vivos) {
    const libre = antiguas.find((b) => montoACobrar(b) === c.monto && asignacion.get(b.id) === null);
    if (libre) asignacion.set(libre.id, c);
  }
  return asignacion;
}

export type MotivoNoCobrable = "no_calza" | "ya_cobrada";

/** ¿Se puede crear un cobro por esta boleta? Exige cruce "calza" y que no tenga cobro vivo. */
export function puedeCobrarBoleta(
  boleta: BoletaParaCobro,
  asignacion: ReadonlyMap<string, CobroDeAcuerdo | null>,
): { ok: true; monto: number } | { ok: false; motivo: MotivoNoCobrable; cobro?: CobroDeAcuerdo } {
  const cobro = asignacion.get(boleta.id) ?? null;
  if (cobro) return { ok: false, motivo: "ya_cobrada", cobro };
  if (boleta.cruce?.estado !== "calza") return { ok: false, motivo: "no_calza" };
  return { ok: true, monto: montoACobrar(boleta) };
}

/** Asunto del cobro (máx. 200, como `ChargeSchema.asunto`). Sin RUT ni datos de contacto. */
export function asuntoCobroBoleta(servicio: string, boleta: Pick<Receipt, "tipo" | "folio">): string {
  return `Honorarios ${servicio.trim()} · ${boleta.tipo} folio ${boleta.folio}`.slice(0, 200);
}
