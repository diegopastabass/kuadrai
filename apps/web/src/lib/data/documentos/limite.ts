/**
 * Límite de frecuencia por usuario (puro, testeable). Ventana fija: `max`
 * acciones por `ventanaMs`. El estado vive en `rateLimits/{uid}`, un campo por
 * acción (`siiSync`, `rcvUpload`) para no chocar con otras tareas.
 */

export interface VentanaLimite {
  ventanaInicio: number;
  n: number;
}

export interface ReglaLimite {
  max: number;
  ventanaMs: number;
}

export const LIMITES_DOCUMENTOS = {
  /** 1 sincronización cada 30 s. */
  siiSync: { max: 1, ventanaMs: 30_000 },
  /** 10 subidas del RCV por hora. */
  rcvUpload: { max: 10, ventanaMs: 3_600_000 },
} as const satisfies Record<string, ReglaLimite>;

export type AccionLimitada = keyof typeof LIMITES_DOCUMENTOS;

export interface ResultadoLimite {
  permitido: boolean;
  /** Estado a guardar (sin cambios si no se permite). */
  siguiente: VentanaLimite;
  /** Ms hasta que se libera la ventana (0 si se permite). */
  reintentarEnMs: number;
}

function esVentana(v: unknown): v is VentanaLimite {
  if (typeof v !== "object" || v === null) return false;
  const { ventanaInicio, n } = v as Record<string, unknown>;
  return typeof ventanaInicio === "number" && Number.isSafeInteger(ventanaInicio) && typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
}

export function evaluarLimite(previo: unknown, ahora: number, regla: ReglaLimite): ResultadoLimite {
  // Sin estado, estado corrupto, ventana vencida o reloj hacia atrás: ventana nueva.
  if (!esVentana(previo) || ahora < previo.ventanaInicio || ahora - previo.ventanaInicio >= regla.ventanaMs) {
    return { permitido: true, siguiente: { ventanaInicio: ahora, n: 1 }, reintentarEnMs: 0 };
  }
  if (previo.n < regla.max) {
    return { permitido: true, siguiente: { ventanaInicio: previo.ventanaInicio, n: previo.n + 1 }, reintentarEnMs: 0 };
  }
  return { permitido: false, siguiente: previo, reintentarEnMs: previo.ventanaInicio + regla.ventanaMs - ahora };
}

/** Mensaje amable en español de Chile. */
export function mensajeEspera(reintentarEnMs: number): string {
  const s = Math.max(1, Math.ceil(reintentarEnMs / 1000));
  if (s < 60) return `Espera un momento: podrás intentarlo de nuevo en ${s} segundos.`;
  const min = Math.ceil(s / 60);
  return `Espera un momento: alcanzaste el máximo por ahora. Podrás intentarlo de nuevo en ${min === 1 ? "1 minuto" : `${min} minutos`}.`;
}
