import "server-only";
/**
 * Consultas de "Entender mi plata" para Server Components (T-47). Deudas no
 * lee la cartola ni necesita consentimiento: se puede llamar en el render.
 */
import { obtenerDeudas } from "./servidor";
import type { VistaDeudas } from "./tipos";

/**
 * Deudas del usuario de la sesión.
 * @param uid uid que afirma el caller; debe ser el de la sesión (si no, lanza).
 */
export async function obtenerMisDeudas(uid: string): Promise<VistaDeudas> {
  return obtenerDeudas({ uid });
}
