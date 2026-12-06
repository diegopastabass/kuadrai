"use server";

import "server-only";
import { refresh } from "next/cache";
import {
  AgreementSchema,
  COLLECTIONS,
  CounterpartySchema,
  ReceiptSchema,
  ReconciliationRuleSchema,
  ReconciliationSchema,
  TaxDocumentSchema,
  type BankMovement,
  type Reconciliation,
  type ReconciliationRule,
} from "@kuadrai/shared";
import type { Transaction } from "firebase-admin/firestore";
import { requerirSesion } from "@/lib/auth/session";
import { leerCabeza } from "@/lib/audit/registrar";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { mensajeEspera } from "@/lib/data/documentos/limite";
import { patronDesdeNombre } from "./candidatos";
import {
  ConfirmarConciliacionSchema,
  GuardarReglaSchema,
  RechazarConciliacionSchema,
  RUTA_CONCILIACION,
  type ResultadoConciliacion,
} from "./esquemas";
import { idRegla } from "./ids";
import {
  actorUsuario,
  auditar,
  consumirCupo,
  escribirConfirmacion,
  leerMovimientos,
  motivoPlan,
  planearConfirmacion,
  proponer,
  type MotivoFallo,
} from "./servidor";

/**
 * Server Actions de conciliación (T-14). Cada una: sesión → Zod estricto →
 * límite de frecuencia → transacción con lectura del recurso (mismo resultado si
 * no existe o es de otra persona) → cambio + auditoría juntos.
 */

const col = (nombre: string) => firestoreAdmin().collection(nombre);

const NO_ENCONTRADA: ResultadoConciliacion = { ok: false, mensaje: "No encontramos esa conciliación." };

const MENSAJE_FALLO: Record<MotivoFallo, string> = {
  movimiento_no_disponible: "Ese movimiento ya no está disponible para conciliar (quizás ya lo cuadraste).",
  objetivo_no_disponible: "Uno de los documentos o cobros ya no está disponible.",
  objetivo_no_conciliable: "Uno de los documentos o cobros ya no se puede conciliar (está anulado, rechazado o ya pagado).",
  direccion_no_calza: "El movimiento no va en la dirección del documento (un abono paga lo que te deben; un cargo, lo que debes).",
  sobre_saldo: "Con esta conciliación se pagaría más que el saldo del documento o cobro. Revísala.",
  sobre_movimiento: "Los montos aplicados superan lo que suman los movimientos.",
  auto_no_permitido: "Esta conciliación necesita tu confirmación.",
};

async function leerConciliacionPropia(tx: Transaction, uid: string, id: string): Promise<Reconciliation | null> {
  const snap = await tx.get(col(COLLECTIONS.reconciliations).doc(id));
  const r = ReconciliationSchema.safeParse({ ...snap.data(), id: snap.id });
  if (!snap.exists || !r.success || r.data.ownerUid !== uid) return null;
  return r.data;
}

async function cupoAccion(uid: string): Promise<ResultadoConciliacion | null> {
  const espera = await consumirCupo(uid, "conciliacionAccion");
  return espera > 0 ? { ok: false, mensaje: mensajeEspera(espera) } : null;
}

const PENDIENTES: ReadonlySet<BankMovement["estado"]> = new Set(["sin_conciliar", "propuesto"]);

// ---------------------------------------------------------------- Buscar coincidencias

export async function buscarCoincidencias(): Promise<ResultadoConciliacion> {
  const { uid } = await requerirSesion(RUTA_CONCILIACION);
  const espera = await consumirCupo(uid, "conciliacionProponer");
  if (espera > 0) return { ok: false, mensaje: mensajeEspera(espera) };

  const r = await proponer(uid);
  if (r.nuevas + r.automaticas > 0) refresh();
  if (r.propuestas === 0) return { ok: true, mensaje: "Revisamos tus movimientos pendientes: no encontramos coincidencias nuevas." };
  if (r.nuevas + r.automaticas === 0) return { ok: true, mensaje: "No hay coincidencias nuevas desde la última revisión." };
  const partes: string[] = [];
  if (r.automaticas > 0) partes.push(r.automaticas === 1 ? "1 se cuadró sola (calzaba casi con certeza)" : `${r.automaticas} se cuadraron solas (calzaban casi con certeza)`);
  if (r.nuevas > 0) partes.push(r.nuevas === 1 ? "1 queda para que la revises" : `${r.nuevas} quedan para que las revises`);
  return { ok: true, mensaje: `Encontramos coincidencias: ${partes.join(" y ")}.` };
}

// ---------------------------------------------------------------- Confirmar

export async function confirmar(entrada: unknown): Promise<ResultadoConciliacion> {
  const { uid } = await requerirSesion(RUTA_CONCILIACION);
  const r = ConfirmarConciliacionSchema.safeParse(entrada);
  if (!r.success) return NO_ENCONTRADA;
  const limitado = await cupoAccion(uid);
  if (limitado) return limitado;
  const { reconciliationId } = r.data;

  const resultado = await firestoreAdmin().runTransaction(async (tx): Promise<ResultadoConciliacion> => {
    const rec = await leerConciliacionPropia(tx, uid, reconciliationId);
    if (!rec) return NO_ENCONTRADA;
    if (rec.estado !== "propuesto") return { ok: false, mensaje: "Esta conciliación ya fue revisada." };
    const movs = await leerMovimientos(tx, uid, rec.movementIds, PENDIENTES);
    if (!movs.ok) return { ok: false, mensaje: MENSAJE_FALLO[movs.motivo] };
    const plan = await planearConfirmacion(tx, uid, rec, movs.valor);
    if (!plan.ok) return { ok: false, mensaje: MENSAJE_FALLO[plan.motivo] };
    const cabeza = await leerCabeza(tx, uid);

    const ahora = Date.now();
    tx.set(col(COLLECTIONS.reconciliations).doc(rec.id), ReconciliationSchema.parse({ ...rec, actualizadoEn: ahora, estado: "confirmado" } satisfies Reconciliation));
    escribirConfirmacion(tx, plan.valor, ahora);
    auditar(tx, cabeza, [
      {
        ownerUid: uid,
        actor: actorUsuario(uid),
        accion: "conciliacion.confirmar",
        recurso: { coleccion: COLLECTIONS.reconciliations, id: rec.id },
        resultado: "ok",
        motivo: `auto=0;confianza=${rec.confianza};${motivoPlan(plan.valor)}`,
      },
    ]);
    return { ok: true, mensaje: "Listo, quedó cuadrado." };
  });

  if (resultado.ok) refresh();
  return resultado;
}

// ---------------------------------------------------------------- Rechazar

export async function rechazar(entrada: unknown): Promise<ResultadoConciliacion> {
  const { uid } = await requerirSesion(RUTA_CONCILIACION);
  const r = RechazarConciliacionSchema.safeParse(entrada);
  if (!r.success) return NO_ENCONTRADA;
  const limitado = await cupoAccion(uid);
  if (limitado) return limitado;
  const { reconciliationId } = r.data;

  const resultado = await firestoreAdmin().runTransaction(async (tx): Promise<ResultadoConciliacion> => {
    const rec = await leerConciliacionPropia(tx, uid, reconciliationId);
    if (!rec) return NO_ENCONTRADA;
    if (rec.estado !== "propuesto") return { ok: false, mensaje: "Esta conciliación ya fue revisada." };
    const snaps = await tx.getAll(...rec.movementIds.map((id) => col(COLLECTIONS.bankMovements).doc(id)));
    const cabeza = await leerCabeza(tx, uid);

    const ahora = Date.now();
    tx.set(col(COLLECTIONS.reconciliations).doc(rec.id), ReconciliationSchema.parse({ ...rec, actualizadoEn: ahora, estado: "rechazado" } satisfies Reconciliation));
    // El movimiento vuelve a quedar pendiente (este par no se vuelve a proponer).
    let liberados = 0;
    for (const s of snaps) {
      if (s.exists && s.get("ownerUid") === uid && s.get("estado") === "propuesto") {
        tx.update(col(COLLECTIONS.bankMovements).doc(s.id), { estado: "sin_conciliar", actualizadoEn: ahora });
        liberados++;
      }
    }
    auditar(tx, cabeza, [
      {
        ownerUid: uid,
        actor: actorUsuario(uid),
        accion: "conciliacion.rechazar",
        recurso: { coleccion: COLLECTIONS.reconciliations, id: rec.id },
        resultado: "ok",
        motivo: `confianza=${rec.confianza};movimientosLiberados=${liberados}`,
      },
    ]);
    return { ok: true, mensaje: "Rechazada. No te volveremos a proponer esta coincidencia." };
  });

  if (resultado.ok) refresh();
  return resultado;
}

// ---------------------------------------------------------------- Recordar regla

/** Contraparte de la conciliación: la del primer documento que la tenga, o el cliente del acuerdo de la boleta. */
async function contraparteDe(tx: Transaction, uid: string, rec: Reconciliation): Promise<string | null> {
  for (const o of rec.objetivos) {
    if (o.tipo === "taxDocument") {
      const s = await tx.get(col(COLLECTIONS.taxDocuments).doc(o.id));
      const d = TaxDocumentSchema.safeParse({ ...s.data(), id: s.id });
      if (s.exists && d.success && d.data.ownerUid === uid && d.data.contraparteId) return d.data.contraparteId;
    } else if (o.tipo === "receipt") {
      const s = await tx.get(col(COLLECTIONS.receipts).doc(o.id));
      const b = ReceiptSchema.safeParse({ ...s.data(), id: s.id });
      if (!s.exists || !b.success || b.data.ownerUid !== uid || !b.data.agreementId) continue;
      const a = await tx.get(col(COLLECTIONS.agreements).doc(b.data.agreementId));
      const ag = AgreementSchema.safeParse({ ...a.data(), id: a.id });
      if (a.exists && ag.success && ag.data.ownerUid === uid) return ag.data.clienteId;
    }
  }
  return null;
}

export async function guardarRegla(entrada: unknown): Promise<ResultadoConciliacion> {
  const { uid } = await requerirSesion(RUTA_CONCILIACION);
  const r = GuardarReglaSchema.safeParse(entrada);
  if (!r.success) return NO_ENCONTRADA;
  const limitado = await cupoAccion(uid);
  if (limitado) return limitado;
  const { reconciliationId } = r.data;

  const resultado = await guardarReglaEnTransaccion(uid, reconciliationId);
  if (resultado.ok) refresh();
  return resultado;
}

async function guardarReglaEnTransaccion(uid: string, reconciliationId: string): Promise<ResultadoConciliacion> {
  try {
    return await firestoreAdmin().runTransaction(async (tx): Promise<ResultadoConciliacion> => {
      const rec = await leerConciliacionPropia(tx, uid, reconciliationId);
      if (!rec) return NO_ENCONTRADA;
      // Solo desde conciliaciones que la persona (o el motor con certeza) ya confirmó.
      if (rec.estado !== "confirmado") return { ok: false, mensaje: "Confirma la conciliación antes de recordar su regla." };

      const movSnaps = await tx.getAll(...rec.movementIds.map((id) => col(COLLECTIONS.bankMovements).doc(id)));
      // El patrón sale del nombre de origen que informa el banco, nunca de la glosa.
      let patron: string | null = null;
      for (const s of movSnaps) {
        if (!s.exists || s.get("ownerUid") !== uid) continue;
        const nombre = s.get("nombreOrigen");
        patron = patronDesdeNombre(typeof nombre === "string" ? nombre : undefined);
        if (patron) break;
      }
      if (!patron) return { ok: false, mensaje: "Este movimiento no trae el nombre de quien pagó: no podemos recordar una regla." };

      const contraparteId = await contraparteDe(tx, uid, rec);
      if (!contraparteId) return { ok: false, mensaje: "Esta conciliación no tiene un cliente o proveedor asociado para recordar." };
      const cp = await tx.get(col(COLLECTIONS.counterparties).doc(contraparteId));
      const cpOk = CounterpartySchema.safeParse({ ...cp.data(), id: cp.id });
      if (!cp.exists || !cpOk.success || cpOk.data.ownerUid !== uid) return { ok: false, mensaje: "Esta conciliación no tiene un cliente o proveedor asociado para recordar." };

      const id = idRegla(uid, patron, contraparteId);
      const ref = col(COLLECTIONS.rules).doc(id);
      if ((await tx.get(ref)).exists) return { ok: true, mensaje: "Ya teníamos esta regla: la seguiremos usando." };
      const cabeza = await leerCabeza(tx, uid);

      const ahora = Date.now();
      tx.create(ref, ReconciliationRuleSchema.parse({ id, ownerUid: uid, creadoEn: ahora, actualizadoEn: ahora, patron, contraparteId, vecesAplicada: 0 } satisfies ReconciliationRule));
      auditar(tx, cabeza, [
        {
          ownerUid: uid,
          actor: actorUsuario(uid),
          accion: "conciliacion.regla",
          recurso: { coleccion: COLLECTIONS.rules, id },
          resultado: "ok",
          motivo: `desde=${rec.id}`,
        },
      ]);
      return { ok: true, mensaje: "Listo: la próxima vez que llegue un movimiento de este origen, lo asociaremos a este cliente o proveedor." };
    });
  } catch (err) {
    // Carrera: otra llamada creó la misma regla.
    if ((err as { code?: number }).code === 6) return { ok: true, mensaje: "Ya teníamos esta regla: la seguiremos usando." };
    throw err;
  }
}
