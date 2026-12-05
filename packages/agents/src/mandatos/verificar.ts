import type { Mandate } from "@kuadrai/shared";

/**
 * Verificación determinista de una operación contra el mandato (§6.0). El
 * backend la aplica SIEMPRE, aunque el LLM pida otra cosa. El mandato solo
 * permite PREPARAR o ACEPTAR: ejecutar el pago siempre lo hace la persona.
 */
export interface OperacionMandato {
  tipo: Mandate["operaciones"][number];
  contraparteId: string;
  monto: number;
  /** "YYYY-MM-DD" (zona America/Santiago). */
  fecha: string;
}

export type MotivoRechazo =
  | "mandato_no_vigente"
  | "mandato_expirado"
  | "operacion_no_autorizada"
  | "contraparte_no_autorizada"
  | "monto_invalido"
  | "supera_maximo_por_operacion"
  | "supera_maximo_total";

export function verificarMandato(
  mandato: Pick<Mandate, "estado" | "vigenteHasta" | "operaciones" | "contraparteIds" | "maxPorOperacion" | "maxTotal" | "usadoTotal">,
  op: OperacionMandato,
): { ok: true; usadoTotalNuevo: number } | { ok: false; motivos: MotivoRechazo[] } {
  const motivos: MotivoRechazo[] = [];
  if (mandato.estado !== "vigente") motivos.push("mandato_no_vigente");
  if (op.fecha > mandato.vigenteHasta) motivos.push("mandato_expirado");
  if (!mandato.operaciones.includes(op.tipo)) motivos.push("operacion_no_autorizada");
  if (!mandato.contraparteIds.includes(op.contraparteId)) motivos.push("contraparte_no_autorizada");
  if (!Number.isSafeInteger(op.monto) || op.monto <= 0) motivos.push("monto_invalido");
  else {
    if (op.monto > mandato.maxPorOperacion) motivos.push("supera_maximo_por_operacion");
    if (mandato.usadoTotal + op.monto > mandato.maxTotal) motivos.push("supera_maximo_total");
  }
  return motivos.length === 0 ? { ok: true, usadoTotalNuevo: mandato.usadoTotal + op.monto } : { ok: false, motivos };
}
