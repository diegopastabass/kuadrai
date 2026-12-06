/**
 * Reglas puras de la confirmación del cliente (§6.3, T-18). Sin Firebase ni
 * Next: el servidor las corre DENTRO de la transacción con lo que leyó en ella.
 */
import type { Confirmation, ServiceEntry } from "@kuadrai/shared";

export type EstadoLink = "vigente" | "usado" | "expirado";

/** Un link sirve una sola vez y hasta `expiraEn` (excluido). */
export function estadoLink(conf: Pick<Confirmation, "usadoEn" | "decision" | "expiraEn">, ahora: number): EstadoLink {
  if (conf.usadoEn !== undefined || conf.decision !== "pendiente") return "usado";
  if (ahora >= conf.expiraEn) return "expirado";
  return "vigente";
}

export const MENSAJES_LINK: Record<Exclude<EstadoLink, "vigente"> | "invalido", string> = {
  invalido: "Este link no es válido. Pídele a quien te lo envió que genere uno nuevo.",
  usado: "Este link ya se usó: la respuesta quedó registrada. Si necesitas cambiar algo, pídele un link nuevo a quien te lo envió.",
  expirado: "Este link venció. Pídele a quien te lo envió que genere uno nuevo.",
};

type EntradaConf = Pick<ServiceEntry, "id" | "ownerUid" | "agreementId" | "estado" | "confirmationId">;

/**
 * Registros que la confirmación todavía puede decidir: los que lista, del mismo
 * dueño y acuerdo, en estado "enviado" y que siguen apuntando a ESTA
 * confirmación (si el freelancer reenvió el día con otro link, este ya no lo toca).
 */
export function registrosVigentes<T extends EntradaConf>(conf: Pick<Confirmation, "id" | "ownerUid" | "agreementId" | "entryIds">, registros: readonly T[]): T[] {
  const ids = new Set(conf.entryIds);
  return registros.filter(
    (r) => ids.has(r.id) && r.ownerUid === conf.ownerUid && r.agreementId === conf.agreementId && r.estado === "enviado" && r.confirmationId === conf.id,
  );
}

export type DecisionCliente = { tipo: "confirmar"; entryIds: readonly string[] } | { tipo: "objetar" };

export type PlanDecision =
  | { ok: true; decision: "confirmado" | "objetado"; confirmados: string[]; objetados: string[] }
  | { ok: false; codigo: "sin_registros" | "registro_ajeno"; mensaje: string };

/**
 * Confirmar todo o una parte (lo no marcado queda objetado), u objetar todo.
 * Solo se pueden confirmar registros vigentes de esta confirmación.
 */
export function planificarDecision(vigentes: readonly Pick<ServiceEntry, "id">[], decision: DecisionCliente): PlanDecision {
  if (vigentes.length === 0) {
    return { ok: false, codigo: "sin_registros", mensaje: "Ya no quedan días por responder en este link. Pídele uno nuevo a quien te lo envió." };
  }
  const ids = vigentes.map((r) => r.id);
  if (decision.tipo === "objetar") return { ok: true, decision: "objetado", confirmados: [], objetados: ids };

  const elegidos = new Set(decision.entryIds);
  if ([...elegidos].some((id) => !ids.includes(id))) {
    return { ok: false, codigo: "registro_ajeno", mensaje: "Algunos días ya no están en este link. Recarga la página y vuelve a elegir." };
  }
  const confirmados = ids.filter((id) => elegidos.has(id));
  const objetados = ids.filter((id) => !elegidos.has(id));
  if (confirmados.length === 0) return { ok: true, decision: "objetado", confirmados: [], objetados };
  return { ok: true, decision: "confirmado", confirmados, objetados };
}
