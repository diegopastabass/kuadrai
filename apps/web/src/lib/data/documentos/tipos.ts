/** Resultado de las Server Actions de documentos (lo que ve la UI; sin datos del archivo). */
export interface EstadoAccionDocumentos {
  ok: boolean;
  mensaje: string;
  detalles?: string[];
}

/** Tamaño máximo del CSV del RCV: bajo el tope de 1 MB del cuerpo de las Server Actions. */
export const MAX_BYTES_RCV = 512 * 1024;
/** Filas máximas por archivo: caben en una sola transacción junto a la auditoría. */
export const MAX_FILAS_RCV = 400;
/** Meses hacia atrás que trae "Sincronizar con SII (demo)" (incluye el mes actual). */
export const MESES_SINCRONIZACION = 3;
