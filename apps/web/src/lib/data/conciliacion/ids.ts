import { createHash } from "node:crypto";

/**
 * Ids deterministas (T-14): proponer dos veces lo mismo no duplica.
 * El orden de movimientos y objetivos no cambia el id.
 */
export function idConciliacion(ownerUid: string, movementIds: readonly string[], objetivos: ReadonlyArray<{ tipo: string; id: string; montoAplicado: number }>): string {
  const movs = [...movementIds].sort().join(",");
  const objs = objetivos.map((o) => `${o.tipo}:${o.id}:${o.montoAplicado}`).sort().join(",");
  return `rc-${createHash("sha256").update(`${ownerUid}\u0000${movs}\u0000${objs}`).digest("hex").slice(0, 40)}`;
}

/** Una regla por dueño, patrón y contraparte. */
export function idRegla(ownerUid: string, patron: string, contraparteId: string): string {
  return `rr-${createHash("sha256").update(`${ownerUid}\u0000${patron}\u0000${contraparteId}`).digest("hex").slice(0, 40)}`;
}
