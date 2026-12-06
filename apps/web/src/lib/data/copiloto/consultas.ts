import "server-only";

/**
 * Lecturas del copiloto tributario (patrón DAL, T-25). Se apoya en
 * `obtenerMisCuentas` (que ya llama `requerirSesion`, contrasta el uid y lee
 * solo documentos del dueño) y agrega la meta guardada de la bolsa de impuestos.
 */
import { COLLECTIONS, SavingsGoalSchema, type SavingsGoal } from "@kuadrai/shared";
import { requerirSesion } from "@/lib/auth/session";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { AccesoDenegado, obtenerMisCuentas } from "@/lib/data/mis-cuentas/consultas";
import type { ResumenMisCuentas } from "@/lib/data/mis-cuentas/resumen";
import { calcularBolsa, idBolsa, type CalculoBolsa } from "./bolsa";
import { calendarioTributario, type Hito } from "./calendario";

export const RUTA_COPILOTO = "/copiloto";

export type CopilotoDelUsuario =
  | { tipo: "sin_rol" }
  | {
      tipo: "ok";
      resumen: ResumenMisCuentas;
      truncado: boolean;
      bolsa: CalculoBolsa;
      /** Meta guardada en `savingsGoals`, si la persona ya la creó. */
      bolsaGuardada: SavingsGoal | null;
      calendario: Hito[];
    };

/** Lee la bolsa del dueño; descarta un documento inválido o de otro dueño. */
export async function leerBolsa(uid: string): Promise<SavingsGoal | null> {
  const snap = await firestoreAdmin().collection(COLLECTIONS.savingsGoals).doc(idBolsa(uid)).get();
  if (!snap.exists) return null;
  const r = SavingsGoalSchema.safeParse({ ...snap.data(), id: snap.id });
  return r.success && r.data.ownerUid === uid && r.data.automatica === "bolsa_impuestos" ? r.data : null;
}

/**
 * Todo lo que muestra /copiloto para el usuario de la sesión.
 * @param uid uid que afirma el caller; debe ser el de la sesión.
 */
export async function obtenerCopiloto(uid: string, opciones: { hoy?: string } = {}): Promise<CopilotoDelUsuario> {
  const sesion = await requerirSesion(RUTA_COPILOTO);
  if (sesion.uid !== uid) throw new AccesoDenegado();
  const cuentas = await obtenerMisCuentas(sesion.uid, opciones);
  if (cuentas.tipo === "sin_rol") return { tipo: "sin_rol" };
  const bolsaGuardada = await leerBolsa(sesion.uid);
  return {
    tipo: "ok",
    resumen: cuentas.resumen,
    truncado: cuentas.truncado,
    bolsa: calcularBolsa(cuentas.resumen),
    bolsaGuardada,
    calendario: calendarioTributario(cuentas.resumen),
  };
}
