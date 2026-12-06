import "server-only";

/**
 * Escritura idempotente de documentos y obligaciones del SII, en UNA
 * transacción junto a su evento de auditoría (o todo o nada). Las reglas
 * (dueño, `creadoEn`, `estadoPago`, ids deterministas) viven en el plan puro
 * `./plan-guardado`; aquí solo se lee y se escribe.
 */
import { COLLECTIONS, type Receipt } from "@kuadrai/shared";
import { leerCabeza, registrarEnTransaccion } from "@/lib/audit/registrar";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { evaluarLimite, LIMITES_DOCUMENTOS, type AccionLimitada, type ResultadoLimite } from "./limite";
import type { OrigenSii } from "./consentimiento";
import { exigirConsentimientoEnTx } from "./consentimiento-servidor";
import { ConflictoDeDuenoError, planificarGuardado, type ConteoGuardado, type DocumentoAGuardar, type ObligacionAGuardar } from "./plan-guardado";

export type { ConteoGuardado, DocumentoAGuardar, ObligacionAGuardar } from "./plan-guardado";

/** Conteo del guardado; `boletasNuevas` solo aparece si se pidieron boletas (T-46). */
export type ConteoConBoletas = ConteoGuardado & { boletasNuevas?: number };

/**
 * `boletas` (T-46): `receipts` ya planificadas por `planificarBoletas`. Se crean
 * SOLO si no existen (nunca se reescribe una boleta: conserva cruce, acuerdo y
 * `actualizadoEn`); un id de otro dueño aborta todo con `ConflictoDeDuenoError`.
 */
export async function guardarEnTransaccion(
  uid: string,
  documentos: readonly DocumentoAGuardar[],
  obligaciones: readonly ObligacionAGuardar[],
  auditoria: {
    accion: string;
    recursoId: string;
    motivo: (c: ConteoConBoletas) => string;
    /** Origen cuyo consentimiento `sii_archivo` vigente se exige DENTRO de la transacción. */
    consentimiento: OrigenSii;
  },
  boletas: readonly Receipt[] = [],
): Promise<ConteoConBoletas> {
  const db = firestoreAdmin();
  const refsDoc = documentos.map((d) => db.collection(COLLECTIONS.taxDocuments).doc(d.id));
  const refsObl = obligaciones.map((o) => db.collection(COLLECTIONS.obligations).doc(o.id));
  const refsBol = boletas.map((b) => db.collection(COLLECTIONS.receipts).doc(b.id));

  return db.runTransaction(async (tx) => {
    // Lecturas primero (regla de las transacciones de Firestore).
    const todos = [...refsDoc, ...refsObl, ...refsBol];
    const snaps = todos.length > 0 ? await tx.getAll(...todos) : [];
    // Sin consentimiento vigente del dueño, la transacción aborta sin escribir nada.
    await exigirConsentimientoEnTx(tx, uid, auditoria.consentimiento);
    const cabeza = await leerCabeza(tx, uid);
    const finObl = refsDoc.length + refsObl.length;
    const plan = planificarGuardado(uid, documentos, obligaciones, snaps.slice(0, refsDoc.length), snaps.slice(refsDoc.length, finObl), Date.now());
    const previasBol = snaps.slice(finObl);
    for (const s of previasBol) if (s?.exists && s.get("ownerUid") !== uid) throw new ConflictoDeDuenoError();
    const conteo: ConteoConBoletas = { ...plan.conteo };
    if (boletas.length > 0) conteo.boletasNuevas = 0;

    plan.documentos.forEach((d, i) => tx.set(refsDoc[i]!, d));
    plan.obligaciones.forEach((o, i) => tx.set(refsObl[i]!, o));
    boletas.forEach((b, i) => {
      if (previasBol[i]?.exists || b.ownerUid !== uid) return;
      tx.create(refsBol[i]!, b);
      conteo.boletasNuevas = (conteo.boletasNuevas ?? 0) + 1;
    });
    registrarEnTransaccion(
      tx,
      {
        ownerUid: uid,
        actor: { tipo: "usuario", id: uid },
        accion: auditoria.accion,
        recurso: { coleccion: COLLECTIONS.taxDocuments, id: auditoria.recursoId },
        resultado: "ok",
        motivo: auditoria.motivo(conteo),
      },
      cabeza,
    );
    return conteo;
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
