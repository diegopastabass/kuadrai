import "server-only";
import type { Transaction } from "firebase-admin/firestore";
import { COLLECTIONS, ChargeSchema, EstadoPayoutSchema, PayoutSchema, type AuditEvent, type Charge, type PaymentProvider } from "@kuadrai/shared";
import { leerCabeza, registrarEnTransaccion } from "@/lib/audit/registrar";
import { requerirSesion } from "@/lib/auth/session";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { crearAlertaPagoDobleEnTransaccion, leerAlertaPagoDoble, type LecturaAlertaPagoDoble } from "@/lib/data/alertas/pago-doble";
import { idPagoPreparado } from "@/lib/data/pagos/preparar";
import {
  ESTADOS_EN_CURSO,
  evaluarReserva,
  MOTIVO_PAGADO_POR_PAYOUT,
  MOTIVO_POSIBLE_PAGO_DOBLE,
  type CobroParaConciliar,
  type DecisionAplicable,
  type DepsConciliacion,
} from "./conciliacion";
import { evaluarLimiteCobros, ID_COBRO } from "./politica";

/** Fila de la lista de cobros: sin el email sellado ni datos del pagador. */
export interface CobroListado {
  id: string;
  referencia: string;
  asunto: string;
  monto: number;
  estado: Charge["estado"];
  provider: Charge["provider"];
  url?: string;
  creadoEn: number;
  /** Una notificación de pago cayó en enfriamiento: se muestra "Verificando pago…". */
  reconsultaPendiente: boolean;
  /**
   * T-44d: la pyme está pagando (o ya pagó) este cobro con su wallet: existe
   * `payouts/pp-<id>` en un estado distinto de `fallido`, o ilegible (falla
   * cerrado). Viene SIN `url`: la interfaz muestra "En pago con wallet" y no
   * ofrece el link ni "Simular pago (demo)", para que nadie pague dos veces.
   */
  enPagoWallet?: true;
  /**
   * T-46: el correo que se le pasó a Payku es el del propio cobrador (p. ej. un
   * cobro creado desde WhatsApp sin el correo del comprador). La interfaz debe
   * decir "comparte el link o pide el correo del comprador". Ausente = no aplica.
   */
  pagadorEmailEsPropio?: true;
}

const MAX_LISTADO = 200;

/**
 * ¿El payout de la pyme para este cobro (`payouts/pp-<chargeId>`) bloquea el
 * link? Sí si existe y su estado no es `fallido`, o si es ilegible o no calza
 * con el cobro (falla cerrado). Un `fallido` no salió plata: el link vuelve.
 */
function payoutBloqueaLink(snap: { exists: boolean; get(campo: string): unknown }, chargeId: string, cobradorUid: string): boolean {
  if (!snap.exists) return false;
  const estado = EstadoPayoutSchema.safeParse(snap.get("estado"));
  if (!estado.success) return true;
  if (snap.get("chargeId") !== chargeId || snap.get("cobradorId") !== cobradorUid) return true;
  return estado.data !== "fallido";
}

/**
 * Para `simularPagoDemo` (`cobros/acciones.ts`): `true` si el cobro está en
 * pago con wallet (mismo criterio que `listarCobros`). Ante un error de lectura
 * también devuelve `true` (falla cerrado).
 */
export async function cobroEnPagoWallet(cobro: { id: string; ownerUid: string }): Promise<boolean> {
  try {
    const snap = await firestoreAdmin().collection(COLLECTIONS.payouts).doc(idPagoPreparado(cobro.id)).get();
    return payoutBloqueaLink(snap, cobro.id, cobro.ownerUid);
  } catch {
    return true;
  }
}

/**
 * Cobros del usuario, más recientes primero. DAL: verifica la sesión y que el
 * `uid` pedido sea el de la sesión. Ordena en Firestore (índice compuesto
 * `charges (ownerUid ASC, creadoEn DESC)`) para que el límite deje los más recientes.
 *
 * T-44d: si la pyme paga el cobro con su wallet (`payouts/pp-<id>` activo o
 * ilegible), la fila no trae `url` y viene con `enPagoWallet: true`.
 */
export async function listarCobros(uid: string): Promise<CobroListado[]> {
  const sesion = await requerirSesion("/cobros");
  if (sesion.uid !== uid) throw new Error("No autorizado");
  const snap = await firestoreAdmin().collection(COLLECTIONS.charges).where("ownerUid", "==", uid).orderBy("creadoEn", "desc").limit(MAX_LISTADO).get();
  const validos: Charge[] = [];
  for (const doc of snap.docs) {
    const r = ChargeSchema.safeParse(doc.data());
    if (!r.success) continue; // Documento corrupto: no se muestra (y no se loguea su contenido).
    validos.push(r.data);
  }
  const db = firestoreAdmin();
  const payoutsSnap = validos.length > 0 ? await db.getAll(...validos.map((c) => db.collection(COLLECTIONS.payouts).doc(idPagoPreparado(c.id)))) : [];
  const filas: CobroListado[] = [];
  validos.forEach((c, i) => {
    const s = payoutsSnap[i];
    // Sin lectura del payout (no debería pasar): falla cerrado.
    const enPagoWallet = !s || s.id !== idPagoPreparado(c.id) || payoutBloqueaLink(s, c.id, uid);
    filas.push({
      id: c.id,
      referencia: c.referencia,
      asunto: c.asunto,
      monto: c.monto,
      estado: c.estado,
      provider: c.provider,
      ...(c.url && !enPagoWallet ? { url: c.url } : {}),
      creadoEn: c.creadoEn,
      reconsultaPendiente: c.reconsultaPendiente === true,
      ...(enPagoWallet ? { enPagoWallet: true as const } : {}),
      // Solo `true` estricto: un valor corrupto ("true", 1) no se muestra como aviso.
      ...(c.pagadorEmailEsPropio === true ? { pagadorEmailEsPropio: true as const } : {}),
    });
  });
  return filas.sort((a, b) => b.creadoEn - a.creadoEn);
}

function aCobroParaConciliar(datos: unknown): CobroParaConciliar | null {
  const r = ChargeSchema.safeParse(datos);
  if (!r.success) return null;
  const c = r.data;
  return {
    id: c.id,
    ownerUid: c.ownerUid,
    referencia: c.referencia,
    monto: c.monto,
    provider: c.provider,
    providerId: c.providerId,
    estado: c.estado,
    ultimaConsultaEn: c.ultimaConsultaEn,
    ultimoMotivo: c.ultimoMotivo,
    reconsultaPendiente: c.reconsultaPendiente === true,
    ...(c.ultimoIntentoEn !== undefined ? { ultimoIntentoEn: c.ultimoIntentoEn } : {}),
  };
}

/** Lee un cobro por id y verifica que sea del usuario (para la acción de demo). */
export async function leerCobroPropio(uid: string, id: string): Promise<(CobroParaConciliar & { provider: Charge["provider"] }) | null> {
  if (!ID_COBRO.test(id)) return null;
  const snap = await firestoreAdmin().collection(COLLECTIONS.charges).doc(id).get();
  if (!snap.exists) return null;
  const r = ChargeSchema.safeParse(snap.data());
  if (!r.success || r.data.ownerUid !== uid) return null;
  const cobro = aCobroParaConciliar(snap.data());
  return cobro ? { ...cobro, provider: r.data.provider } : null;
}

/**
 * Reserva un cupo de `crearCobro` en `rateLimits/{uid}` (máximo 20 por hora) en
 * una transacción. Se llama ANTES de crear el cobro en Payku, para que un
 * usuario sobre el límite nunca genere cobros en el proveedor. Escribe con
 * merge: el doc comparte otros contadores (siiSync, rcvUpload).
 */
export async function reservarCupoCobro(uid: string): Promise<boolean> {
  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.rateLimits).doc(uid);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const { permitido, ventana } = evaluarLimiteCobros(snap.get("crearCobro"), Date.now());
    if (permitido) tx.set(ref, { crearCobro: ventana }, { merge: true });
    return permitido;
  });
}

/** Motivos con los que la conciliación puede pedir la alerta de pago doble. */
const PUEDE_SER_PAGO_DOBLE: ReadonlySet<string> = new Set([MOTIVO_PAGADO_POR_PAYOUT, MOTIVO_POSIBLE_PAGO_DOBLE]);

interface LecturaPagoDoble {
  cobrador: LecturaAlertaPagoDoble;
  /** La pyme que pagó con wallet, si su payout se lee bien y calza con el cobro. */
  pagador: { uid: string; monto: number; lectura: LecturaAlertaPagoDoble } | null;
}

/**
 * Lecturas previas del pago doble: la alerta de quien cobra (recurso = cobro) y,
 * si `payouts/pp-<cobro>` es legible y calza (mismo cobro y cobrador, otro
 * dueño), la de la pyme que pagó (recurso = payout, el mismo id que usa
 * `payouts/estados.ts`: si ya la creó ese lado, no se duplica).
 */
async function leerPagoDoble(tx: Transaction, cobro: CobroParaConciliar): Promise<LecturaPagoDoble> {
  const cobrador = await leerAlertaPagoDoble(tx, cobro.ownerUid, cobro.id);
  const snap = await tx.get(firestoreAdmin().collection(COLLECTIONS.payouts).doc(idPagoPreparado(cobro.id)));
  const p = snap.exists ? PayoutSchema.safeParse({ ...snap.data(), id: snap.id }) : null;
  const payout = p?.success && p.data.chargeId === cobro.id && p.data.cobradorId === cobro.ownerUid && p.data.ownerUid !== cobro.ownerUid ? p.data : null;
  if (!payout) return { cobrador, pagador: null };
  return { cobrador, pagador: { uid: payout.ownerUid, monto: payout.monto, lectura: await leerAlertaPagoDoble(tx, payout.ownerUid, payout.id) } };
}

/**
 * Dependencias de conciliación con Firestore (Admin SDK). El cobro se lee por
 * id (`c` autenticado del webhook, o el de la demo); la reserva de consulta y
 * la aplicación son transacciones; el cambio va junto a su auditoría.
 */
export function depsConciliacionFirestore(proveedor: PaymentProvider, actor: AuditEvent["actor"]): DepsConciliacion {
  const db = firestoreAdmin();
  const cobros = db.collection(COLLECTIONS.charges);

  return {
    proveedor: proveedor.nombre,
    async reservarConsulta(cobroId, ahora, enfriamientoMs) {
      if (!ID_COBRO.test(cobroId)) return { resultado: "sin_cobro" };
      const ref = cobros.doc(cobroId);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const cobro = snap.exists ? aCobroParaConciliar(snap.data()) : null;
        const resultado = evaluarReserva(cobro, ahora, proveedor.nombre, enfriamientoMs);
        if (resultado === "enfriamiento" && cobro && ESTADOS_EN_CURSO.has(cobro.estado) && !cobro.reconsultaPendiente) {
          // No se pierde la notificación: el usuario la puede disparar con "Actualizar estado".
          tx.update(ref, { reconsultaPendiente: true });
        }
        if (resultado !== "ok" || !cobro) return { resultado };
        tx.update(ref, { ultimoIntentoEn: ahora });
        return { resultado, cobro: { ...cobro, ultimoIntentoEn: ahora } };
      });
    },
    consultar: (providerId) => proveedor.consultarCobro(providerId),
    async aplicar(cobroId, decidir) {
      const ref = cobros.doc(cobroId);
      return db.runTransaction(async (tx): Promise<DecisionAplicable> => {
        const snap = await tx.get(ref);
        const actual = snap.exists ? aCobroParaConciliar(snap.data()) : null;
        if (!actual) return { cambios: null, auditoria: null };
        // Posible pago doble (T-44d): las alertas se leen ANTES de escribir, en esta misma transacción.
        const pagoDoble = PUEDE_SER_PAGO_DOBLE.has(actual.ultimoMotivo ?? "") ? await leerPagoDoble(tx, actual) : null;
        const cabeza = await leerCabeza(tx, actual.ownerUid);
        const decision = decidir(actual);
        const consulta =
          decision.consultaExitosaEn !== undefined ? { ultimaConsultaEn: decision.consultaExitosaEn, reconsultaPendiente: false } : {};
        if (decision.cambios || decision.ultimoMotivo !== undefined || decision.consultaExitosaEn !== undefined) {
          tx.update(ref, {
            ...(decision.cambios ?? {}),
            ...(decision.ultimoMotivo !== undefined ? { ultimoMotivo: decision.ultimoMotivo } : {}),
            ...consulta,
            actualizadoEn: Date.now(),
          });
        }
        if (decision.auditoria) {
          registrarEnTransaccion(
            tx,
            {
              ownerUid: actual.ownerUid,
              actor,
              accion: decision.auditoria.accion,
              recurso: { coleccion: COLLECTIONS.charges, id: actual.id },
              resultado: decision.auditoria.resultado,
              motivo: decision.auditoria.motivo,
            },
            cabeza,
          );
        }
        if (decision.alertaPagoDoble) {
          // Alertas visibles que PROPONEN el reembolso (nunca se ejecuta). Solo crea las que falten.
          if (!pagoDoble) throw new Error("conciliacion: alerta de pago doble sin lectura previa");
          const ahora = Date.now();
          crearAlertaPagoDobleEnTransaccion(tx, pagoDoble.cobrador, { ownerUid: actual.ownerUid, monto: actual.monto, origen: "payin", ahora });
          if (pagoDoble.pagador) {
            crearAlertaPagoDobleEnTransaccion(tx, pagoDoble.pagador.lectura, { ownerUid: pagoDoble.pagador.uid, monto: pagoDoble.pagador.monto, origen: "payin_pagador", ahora });
          }
        }
        return decision;
      });
    },
    ahora: () => Date.now(),
  };
}
