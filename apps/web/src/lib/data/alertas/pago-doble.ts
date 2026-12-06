import "server-only";

/**
 * Alerta VISIBLE de posible pago doble (T-44c, condiciones de payments-risk).
 *
 * Se crea cuando un cobro se pagó dos veces (PayOut de la wallet + link PayIn):
 * - `payouts/estados.ts`, en la misma transacción que aplica un `success` con el
 *   cobro ya pagado o con el pago preparado fuera de `listo` (dueño: la pyme);
 * - `cobros/repositorio.ts` (conciliación), en la MISMA transacción que aplica
 *   `posible_pago_doble` cuando Payku confirma un PayIn de un cobro que ya
 *   estaba `pagado_por_payout` (T-44d): una para quien cobra (origen `payin`,
 *   recurso = id del cobro) y otra para la pyme que pagó con wallet (origen
 *   `payin_pagador`, recurso = id del payout; es el mismo id que usa
 *   `payouts/estados.ts`, así que si esa alerta ya existe no se duplica).
 *
 * kuadrAI no devuelve plata (regla de dinero 1): la alerta solo PROPONE el
 * reembolso. Id determinista por dueño y recurso: repetir no duplica. Sin datos
 * de terceros: solo el monto propio y textos fijos.
 *
 * Queda `abierta` y sin retención: como toda alerta abierta, frena preparar y
 * mostrar nuevos pagos de su dueño hasta que la revise (falla cerrado).
 *
 * La persona la marca revisada o la descarta con `revisarAlertaPagoDoble`
 * (`alertas/acciones.ts`); eso solo cambia el estado de la alerta.
 */
import { createHash } from "node:crypto";
import type { Transaction } from "firebase-admin/firestore";
import { AlertSchema, clp, COLLECTIONS, formatearClp, type Alert } from "@kuadrai/shared";
import { firestoreAdmin } from "@/lib/firebase/admin";

export const TIPO_ALERTA_PAGO_DOBLE = "posible_pago_doble" satisfies Alert["tipo"];

/**
 * - `payout`: la pyme, cuando su pago con wallet llegó con el cobro ya pagado.
 * - `payin`: quien cobra, cuando llega el link de un cobro ya pagado con wallet.
 * - `payin_pagador`: la pyme que pagó con wallet, en ese mismo caso (T-44d).
 */
export type OrigenPagoDoble = "payout" | "payin" | "payin_pagador";

/** Id determinista: "pd-" + 40 hex (sha256 de dueño + recurso). */
export function idAlertaPagoDoble(ownerUid: string, recursoId: string): string {
  return `pd-${createHash("sha256").update(`pago-doble\u0000${ownerUid}\u0000${recursoId}`).digest("hex").slice(0, 40)}`;
}

export function resumenPagoDoble(origen: OrigenPagoDoble, monto: number): string {
  const pesos = formatearClp(clp(monto));
  switch (origen) {
    case "payout":
      return `Posible pago doble de ${pesos}: el pago con wallet llegó, pero el cobro ya figuraba pagado. Pide a quien cobra que te reembolse el pago repetido; kuadrAI no lo ejecuta.`;
    case "payin":
      return `Posible pago doble de ${pesos}: este cobro ya se pagó con wallet y además llegó un pago por el link de Payku. Te proponemos reembolsar el pago del link desde Payku; kuadrAI no lo hace por ti.`;
    case "payin_pagador":
      return `Posible pago doble de ${pesos}: pagaste este cobro con wallet y además llegó un pago por su link de Payku. Pide a quien cobra que te reembolse el pago repetido; kuadrAI no lo ejecuta.`;
  }
}

export interface LecturaAlertaPagoDoble {
  id: string;
  existe: boolean;
}

/** Lectura previa (va con las demás lecturas de la transacción). */
export async function leerAlertaPagoDoble(tx: Transaction, ownerUid: string, recursoId: string): Promise<LecturaAlertaPagoDoble> {
  const id = idAlertaPagoDoble(ownerUid, recursoId);
  const snap = await tx.get(firestoreAdmin().collection(COLLECTIONS.alerts).doc(id));
  return { id, existe: snap.exists };
}

/** Escribe la alerta si no existía. Devuelve `true` si la creó. */
export function crearAlertaPagoDobleEnTransaccion(
  tx: Transaction,
  lectura: LecturaAlertaPagoDoble,
  datos: { ownerUid: string; monto: number; origen: OrigenPagoDoble; ahora: number },
): boolean {
  if (lectura.existe) return false;
  const alerta = AlertSchema.parse({
    id: lectura.id,
    ownerUid: datos.ownerUid,
    creadoEn: datos.ahora,
    actualizadoEn: datos.ahora,
    tipo: TIPO_ALERTA_PAGO_DOBLE,
    severidad: "alta",
    estado: "abierta",
    resumen: resumenPagoDoble(datos.origen, datos.monto),
    retencion: { activa: false, desde: datos.ahora, alcance: ["pagos_preparados"], mandatosSuspendidos: [] },
  } satisfies Alert);
  tx.create(firestoreAdmin().collection(COLLECTIONS.alerts).doc(lectura.id), alerta);
  return true;
}

/** Igual, en su propia transacción (uso suelto: la conciliación crea las suyas dentro de su transacción). */
export async function registrarAlertaPagoDoble(datos: { ownerUid: string; recursoId: string; monto: number; origen: OrigenPagoDoble }): Promise<boolean> {
  return firestoreAdmin().runTransaction(async (tx) => {
    const lectura = await leerAlertaPagoDoble(tx, datos.ownerUid, datos.recursoId);
    return crearAlertaPagoDobleEnTransaccion(tx, lectura, { ownerUid: datos.ownerUid, monto: datos.monto, origen: datos.origen, ahora: Date.now() });
  });
}
