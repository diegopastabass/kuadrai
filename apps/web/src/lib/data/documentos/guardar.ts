import "server-only";

/**
 * Escritura idempotente de documentos y obligaciones del SII, en UNA
 * transacción junto a su evento de auditoría (o todo o nada). Las reglas
 * (dueño, `creadoEn`, `estadoPago`, ids deterministas) viven en el plan puro
 * `./plan-guardado`; aquí solo se lee y se escribe.
 */
import { COLLECTIONS } from "@kuadrai/shared";
import { leerCabeza, registrarEnTransaccion } from "@/lib/audit/registrar";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { evaluarLimite, LIMITES_DOCUMENTOS, type AccionLimitada, type ResultadoLimite } from "./limite";
import type { OrigenSii } from "./consentimiento";
import { exigirConsentimientoEnTx } from "./consentimiento-servidor";
import { planificarGuardado, type ConteoGuardado, type DocumentoAGuardar, type ObligacionAGuardar } from "./plan-guardado";

export type { ConteoGuardado, DocumentoAGuardar, ObligacionAGuardar } from "./plan-guardado";

export async function guardarEnTransaccion(
  uid: string,
  documentos: readonly DocumentoAGuardar[],
  obligaciones: readonly ObligacionAGuardar[],
  auditoria: {
    accion: string;
    recursoId: string;
    motivo: (c: ConteoGuardado) => string;
    /** Origen cuyo consentimiento `sii_archivo` vigente se exige DENTRO de la transacción. */
    consentimiento: OrigenSii;
  },
): Promise<ConteoGuardado> {
  const db = firestoreAdmin();
  const refsDoc = documentos.map((d) => db.collection(COLLECTIONS.taxDocuments).doc(d.id));
  const refsObl = obligaciones.map((o) => db.collection(COLLECTIONS.obligations).doc(o.id));

  return db.runTransaction(async (tx) => {
    // Lecturas primero (regla de las transacciones de Firestore).
    const todos = [...refsDoc, ...refsObl];
    const snaps = todos.length > 0 ? await tx.getAll(...todos) : [];
    // Sin consentimiento vigente del dueño, la transacción aborta sin escribir nada.
    await exigirConsentimientoEnTx(tx, uid, auditoria.consentimiento);
    const cabeza = await leerCabeza(tx, uid);
    const plan = planificarGuardado(uid, documentos, obligaciones, snaps.slice(0, refsDoc.length), snaps.slice(refsDoc.length), Date.now());

    plan.documentos.forEach((d, i) => tx.set(refsDoc[i]!, d));
    plan.obligaciones.forEach((o, i) => tx.set(refsObl[i]!, o));
    registrarEnTransaccion(
      tx,
      {
        ownerUid: uid,
        actor: { tipo: "usuario", id: uid },
        accion: auditoria.accion,
        recurso: { coleccion: COLLECTIONS.taxDocuments, id: auditoria.recursoId },
        resultado: "ok",
        motivo: auditoria.motivo(plan.conteo),
      },
      cabeza,
    );
    return plan.conteo;
  });
}

/**
 * Consume una unidad del límite de frecuencia de `accion` para `uid` en una
 * transacción corta sobre `rateLimits/{uid}` (solo Admin SDK). Escribe con
 * `merge` y solo su propio campo, para no pisar los de otras acciones.
 */
export async function consumirLimite(uid: string, accion: AccionLimitada): Promise<ResultadoLimite> {
  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.rateLimits).doc(uid);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const r = evaluarLimite(snap.exists ? snap.get(accion) : undefined, Date.now(), LIMITES_DOCUMENTOS[accion]);
    if (r.permitido) tx.set(ref, { [accion]: r.siguiente }, { merge: true });
    return r;
  });
}
