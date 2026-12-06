/**
 * Puente al cruce puro de boletas (T-19) de `packages/agents/src/honorarios`.
 * Un solo punto de import para la web.
 */
import type { Receipt } from "@kuadrai/shared";
import type { ReglaLimite } from "../documentos/limite";

export {
  acuerdoInequivoco,
  paraGuardar,
  cruzarBoleta,
  GRACIA_EMISION_DIAS,
  textoCantidad,
  type AcuerdoCandidato,
  type AcuerdoCruce,
  type BoletaCruce,
  type EsperadoCruce,
  type RegistroCruce,
  type ResultadoCruce,
  type VinculoBoleta,
} from "@kuadrai/agents";

/** 60 cruces por hora por usuario (`rateLimits/{uid}.cruzarBoleta`). */
export const LIMITE_CRUZAR: ReglaLimite = { max: 60, ventanaMs: 3_600_000 };

/**
 * Fecha de emisión de la boleta previa del mismo acuerdo (para boletas sin período).
 * null = no hay previa; undefined = no se puede determinar (otra boleta el mismo día).
 */
export function ultimaEmisionPrevia(boleta: Pick<Receipt, "id" | "fechaEmision">, otras: readonly Pick<Receipt, "id" | "fechaEmision">[]): string | null | undefined {
  const demas = otras.filter((o) => o.id !== boleta.id);
  if (demas.some((o) => o.fechaEmision === boleta.fechaEmision)) return undefined;
  const previas = demas.map((o) => o.fechaEmision).filter((f) => f < boleta.fechaEmision).sort();
  return previas.length > 0 ? previas[previas.length - 1]! : null;
}
