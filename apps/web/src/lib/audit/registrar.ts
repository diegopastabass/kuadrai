import "server-only";
import { randomUUID } from "node:crypto";
import type { Transaction } from "firebase-admin/firestore";
import { COLLECTIONS, type AuditEvent } from "@kuadrai/shared";
import { GENESIS_HASH, encadenarEvento } from "@kuadrai/crypto";
import { firestoreAdmin } from "@/lib/firebase/admin";

export type EntradaAuditoria = Pick<AuditEvent, "ownerUid" | "actor" | "accion" | "recurso" | "resultado"> &
  Partial<Pick<AuditEvent, "motivo" | "mandateId" | "traceId">>;

/**
 * Agrega un evento a la cadena de auditoría del usuario (append-only, hash
 * encadenado) y mueve la cabeza `auditHeads/{uid}` en la MISMA transacción, para
 * serializar escritores y detectar truncamiento. Sin datos personales: usa ids
 * y códigos en `motivo`, nunca nombres, RUT ni montos con contraparte.
 *
 * Úsalo dentro de la transacción que hace el cambio (`registrarEnTransaccion`)
 * para que el cambio y su evento queden juntos o no quede ninguno.
 */
export function registrarEnTransaccion(tx: Transaction, entrada: EntradaAuditoria, cabeza: { hash: string; n: number }): AuditEvent {
  const db = firestoreAdmin();
  const ahora = Date.now();
  const id = `${String(cabeza.n + 1).padStart(10, "0")}-${randomUUID().slice(0, 8)}`;
  const evento = encadenarEvento(
    { id, creadoEn: ahora, actualizadoEn: ahora, ...entrada },
    cabeza.hash,
  );
  tx.create(db.collection(COLLECTIONS.audit).doc(id), evento);
  tx.set(db.collection(COLLECTIONS.auditHeads).doc(entrada.ownerUid), { ownerUid: entrada.ownerUid, hash: evento.hash, n: cabeza.n + 1 });
  return evento;
}

/** Lee la cabeza de la cadena dentro de la transacción (antes de cualquier escritura). */
export async function leerCabeza(tx: Transaction, ownerUid: string): Promise<{ hash: string; n: number }> {
  const snap = await tx.get(firestoreAdmin().collection(COLLECTIONS.auditHeads).doc(ownerUid));
  const d = snap.data() as { hash?: string; n?: number } | undefined;
  return { hash: d?.hash ?? GENESIS_HASH, n: d?.n ?? 0 };
}

/** Atajo para registrar un evento suelto (sin otro cambio en la misma transacción). */
export async function registrarAuditoria(entrada: EntradaAuditoria): Promise<AuditEvent> {
  return firestoreAdmin().runTransaction(async (tx) => registrarEnTransaccion(tx, entrada, await leerCabeza(tx, entrada.ownerUid)));
}
