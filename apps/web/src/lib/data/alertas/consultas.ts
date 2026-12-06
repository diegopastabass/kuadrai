import "server-only";

/**
 * Lecturas de alertas de riesgo y de la RETENCIÓN INTERNA (DAL, T-42).
 *
 * kuadrAI no custodia ni retiene plata (AGENTS.md, regla 1): "retención" =
 * mientras exista una alerta con `retencion.activa === true`, los mandatos del
 * dueño quedan "suspendido" y NINGÚN agente puede preparar pagos ni cobros
 * automáticos. Nada se bloquea en el banco.
 *
 * Todo aquí verifica la sesión: el uid pedido debe ser el de `requerirSesion()`.
 *
 * CONTRATO para flujos futuros (no negociable):
 * 1. Preparar un pago, emitir un cobro automático o aceptar algo bajo un
 *    mandato: consultar `hayRetencionActivaEnTransaccion` dentro de la misma
 *    transacción y, si es `true`, rechazar con motivo `retencion_activa` y auditar.
 * 2. CREAR o ACTIVAR un mandato (firmar uno nuevo, reactivarlo, renovarlo):
 *    consultar `hayRetencionActivaEnTransaccion` en la misma transacción y, si
 *    hay retención activa, o bien crearlo con `estado: "suspendido"` y agregar
 *    su id a `retencion.mandatosSuspendidos` de TODAS las alertas con retención
 *    activa (respetando el tope de 100; si no cabe, rechazar), o bien
 *    rechazarlo. Nunca dejar un mandato `vigente` mientras haya retención.
 * 3. Solo `acciones.ts` (responder / levantar retención) devuelve mandatos de
 *    `suspendido` a `vigente`.
 */
import { createHash } from "node:crypto";
import type { Transaction } from "firebase-admin/firestore";
import { AlertSchema, COLLECTIONS, type Alert } from "@kuadrai/shared";
import { requerirSesion } from "@/lib/auth/session";
import { firestoreAdmin } from "@/lib/firebase/admin";

export const RUTA_ALERTAS = "/alertas";

/** Tope de lectura de alertas por usuario (MVP). */
export const LIMITE_ALERTAS = 200;

async function autorizar(uid: string): Promise<void> {
  const sesion = await requerirSesion(RUTA_ALERTAS);
  if (sesion.uid !== uid) throw new Error("No autorizado");
}

/** Id determinista de la alerta de un movimiento: repetir el análisis no duplica. */
export function idAlertaCompra(ownerUid: string, movimientoId: string): string {
  return `cs-${createHash("sha256").update(`${ownerUid}\u0000${movimientoId}`).digest("hex").slice(0, 40)}`;
}

/** Consulta de las alertas del dueño con retención activa (igualdades: sin índice compuesto). */
export function consultaRetencionesActivas(uid: string) {
  return firestoreAdmin().collection(COLLECTIONS.alerts).where("ownerUid", "==", uid).where("retencion.activa", "==", true);
}

/** Alertas del usuario, más recientes primero. */
export async function listarAlertas(uid: string): Promise<Alert[]> {
  await autorizar(uid);
  const snap = await firestoreAdmin().collection(COLLECTIONS.alerts).where("ownerUid", "==", uid).limit(LIMITE_ALERTAS).get();
  const out: Alert[] = [];
  for (const d of snap.docs) {
    const r = AlertSchema.safeParse({ ...d.data(), id: d.id });
    // Defensa en profundidad: nunca mostrar una alerta de otro dueño.
    if (r.success && r.data.ownerUid === uid) out.push(r.data);
  }
  return out.sort((a, b) => b.creadoEn - a.creadoEn || a.id.localeCompare(b.id));
}

/**
 * ¿Hay una retención interna activa para este usuario?
 *
 * **Contrato para agentes y pagos preparados**: antes de preparar un pago,
 * emitir un cobro automático o aceptar algo bajo un mandato, el servidor DEBE
 * consultar esto y, si es `true`, rechazar con motivo `retencion_activa` (y
 * auditarlo). Los mandatos ya quedan "suspendido" y `verificarMandato` los
 * rechaza, pero este chequeo cubre también lo que no pasa por un mandato.
 *
 * Verifica la sesión. No valida el resto del documento: cualquier alerta del
 * dueño con `retencion.activa === true` cuenta (falla cerrado). Dentro de una
 * transacción usa `hayRetencionActivaEnTransaccion`.
 */
export async function hayRetencionActiva(uid: string): Promise<boolean> {
  await autorizar(uid);
  const snap = await consultaRetencionesActivas(uid).limit(1).get();
  return !snap.empty;
}

/**
 * Igual que `hayRetencionActiva`, pero leyendo dentro de la transacción que
 * prepara el pago (evita la carrera "consulto, se abre una alerta, escribo").
 * Debe llamarse ANTES de cualquier escritura de la transacción. El llamador ya
 * autorizó `uid` con `requerirSesion()`.
 */
export async function hayRetencionActivaEnTransaccion(tx: Transaction, uid: string): Promise<boolean> {
  const snap = await tx.get(consultaRetencionesActivas(uid).limit(1));
  return !snap.empty;
}
