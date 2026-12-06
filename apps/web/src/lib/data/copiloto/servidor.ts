import "server-only";

/**
 * Escrituras y exportación del copiloto (T-25). Las Server Actions de
 * `./acciones` solo delegan aquí (este módulo admite `hoy` fijo para tests).
 *
 * - Bolsa de impuestos: crea o actualiza `savingsGoals/bolsa_impuestos_{uid}`
 *   con su auditoría `ahorro.bolsa_actualizar` en la MISMA transacción. El
 *   motivo lleva solo un código (sin montos ni datos personales). kuadrAI no
 *   mueve plata: la meta la aparta la persona.
 * - Resumen anual: CSV del año en curso, sin datos de terceros, con auditoría
 *   `copiloto.exportar_resumen`.
 * - Límites por usuario en `rateLimits/{uid}`: `exportarResumen` 10/h y
 *   `bolsaImpuestos` 30/h, después de la sesión y antes de leer.
 */
import { COLLECTIONS, SavingsGoalSchema, type SavingsGoal } from "@kuadrai/shared";
import { requerirSesion } from "@/lib/auth/session";
import { leerCabeza, registrarAuditoria, registrarEnTransaccion } from "@/lib/audit/registrar";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { obtenerMisCuentas } from "@/lib/data/mis-cuentas/consultas";
import { evaluarLimite, mensajeEspera, type ReglaLimite } from "@/lib/data/documentos/limite";
import { bolsaSinCambios, calcularBolsa, documentoBolsa, idBolsa } from "./bolsa";
import { RUTA_COPILOTO } from "./consultas";
import { generarCsvResumenAnual, nombreArchivoCsv } from "./csv";

export type ResultadoBolsa =
  | { ok: true; estado: "creada" | "actualizada" | "sin_cambios"; meta: number; mensaje: string }
  | { ok: false; mensaje: string };

export type ResultadoExportar = { ok: true; csv: string; nombreArchivo: string } | { ok: false; mensaje: string };

/** Exportaciones del CSV: 10 por hora (`rateLimits/{uid}.exportarResumen`). */
export const LIMITE_EXPORTAR: ReglaLimite = { max: 10, ventanaMs: 3_600_000 };
export const CAMPO_EXPORTAR = "exportarResumen";
/** Actualizaciones de la bolsa: 30 por hora (`rateLimits/{uid}.bolsaImpuestos`). */
export const LIMITE_BOLSA: ReglaLimite = { max: 30, ventanaMs: 3_600_000 };
export const CAMPO_BOLSA = "bolsaImpuestos";

/**
 * Consume un cupo de `rateLimits/{uid}.{campo}` (merge de SOLO ese campo).
 * Devuelve los ms de espera si no hay cupo; un intento sobre el límite no escribe.
 */
async function consumirCupo(uid: string, campo: string, regla: ReglaLimite): Promise<number> {
  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.rateLimits).doc(uid);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const r = evaluarLimite(snap.exists ? snap.get(campo) : undefined, Date.now(), regla);
    if (!r.permitido) return r.reintentarEnMs;
    tx.set(ref, { [campo]: r.siguiente }, { merge: true });
    return 0;
  });
}

const SIN_ROL = "El copiloto tributario es para quienes boletean honorarios.";

export async function guardarBolsaImpuestos(opciones: { hoy?: string } = {}): Promise<ResultadoBolsa> {
  const { uid } = await requerirSesion(RUTA_COPILOTO);
  const espera = await consumirCupo(uid, CAMPO_BOLSA, LIMITE_BOLSA);
  if (espera > 0) return { ok: false, mensaje: mensajeEspera(espera) };
  const cuentas = await obtenerMisCuentas(uid, opciones);
  if (cuentas.tipo === "sin_rol") return { ok: false, mensaje: SIN_ROL };
  const calculo = calcularBolsa(cuentas.resumen);

  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.savingsGoals).doc(idBolsa(uid));
  return db.runTransaction(async (tx): Promise<ResultadoBolsa> => {
    // Lecturas primero.
    const snap = await tx.get(ref);
    let existente: SavingsGoal | null = null;
    if (snap.exists) {
      const r = SavingsGoalSchema.safeParse({ ...snap.data(), id: snap.id });
      // Un documento ajeno o corrupto con este id nunca se reescribe a ciegas.
      if (!r.success || r.data.ownerUid !== uid) return { ok: false, mensaje: "No pudimos leer tu bolsa de impuestos. Intenta de nuevo más tarde." };
      existente = r.data;
    }
    const nuevo = documentoBolsa(uid, calculo, existente, Date.now());
    if (bolsaSinCambios(existente, nuevo)) {
      return { ok: true, estado: "sin_cambios", meta: nuevo.meta, mensaje: "Tu bolsa de impuestos ya estaba al día." };
    }
    const cabeza = await leerCabeza(tx, uid);

    const estado = existente ? "actualizada" : "creada";
    tx.set(ref, SavingsGoalSchema.parse(nuevo));
    registrarEnTransaccion(
      tx,
      {
        ownerUid: uid,
        actor: { tipo: "usuario", id: uid },
        accion: "ahorro.bolsa_actualizar",
        recurso: { coleccion: COLLECTIONS.savingsGoals, id: ref.id },
        resultado: "ok",
        motivo: estado === "creada" ? "bolsa_impuestos:crear" : "bolsa_impuestos:actualizar",
      },
      cabeza,
    );
    return {
      ok: true,
      estado,
      meta: nuevo.meta,
      mensaje: estado === "creada" ? "Creamos tu bolsa de impuestos. Recuerda: la plata la apartas tú." : "Actualizamos tu bolsa de impuestos. Recuerda: la plata la apartas tú.",
    };
  });
}

export async function exportarResumenAnualCsv(opciones: { hoy?: string } = {}): Promise<ResultadoExportar> {
  const { uid } = await requerirSesion(RUTA_COPILOTO);
  // Antes de leer: sobre el límite no se lee ni se audita.
  const espera = await consumirCupo(uid, CAMPO_EXPORTAR, LIMITE_EXPORTAR);
  if (espera > 0) return { ok: false, mensaje: mensajeEspera(espera) };
  const cuentas = await obtenerMisCuentas(uid, opciones);
  if (cuentas.tipo === "sin_rol") return { ok: false, mensaje: SIN_ROL };
  const { resumen } = cuentas;
  const csv = generarCsvResumenAnual(resumen.boletasDelAnio, resumen.anio);
  await registrarAuditoria({
    ownerUid: uid,
    actor: { tipo: "usuario", id: uid },
    accion: "copiloto.exportar_resumen",
    recurso: { coleccion: COLLECTIONS.receipts, id: `resumen-${resumen.anio}` },
    resultado: "ok",
    motivo: `csv:${resumen.anio}`,
  });
  return { ok: true, csv, nombreArchivo: nombreArchivoCsv(resumen.anio) };
}
