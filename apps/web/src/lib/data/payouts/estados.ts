import "server-only";

/**
 * Servidor de estados de PayOut (ADR-0008 §6, §7 y §9).
 *
 * Dos caminos, con la máquina de estados estricta de `politica.ts`:
 * - `aplicarEstadoPayout` (público, para el flujo de creación): SOLO transiciones
 *   del servidor desde `reservado` (pending, processing, fallido, incierto).
 *   Nunca acepta success, banking_error ni fraud_prevention: esos solo llegan
 *   por una reconsulta verificada.
 * - `reconsultarPayout` / `procesarNotificacionPayout`: consultan a Payku
 *   (`GET /api/payoutv3/{id}`) con el identificador GUARDADO (o, si el payout no
 *   tiene, con el de la notificación, aceptado solo si Payku devuelve el mismo
 *   `order`), verifican identificador, order y monto, y recién entonces aplican.
 *
 * Efectos, en UNA transacción con su auditoría:
 * - success → el pago preparado queda `pagado_por_usuario` y el cobro PayIn del
 *   cobrador pasa a `pagado` (`ultimoMotivo: pagado_por_payout`), para que nadie
 *   pague también el link. La anulación del link en Payku queda solo PROPUESTA.
 *   Si el pago preparado no estaba `listo`, se audita `success_con_pp_<estado>`.
 *   Ese caso y `cobro_ya_pagado_posible_doble_pago` crean además, en la misma
 *   transacción, una alerta VISIBLE en `alerts` que propone el reembolso (T-44c).
 * - banking_error / fraud_prevention → si el pago preparado estaba `listo`, queda
 *   `bloqueado` con el motivo y se libera la reserva del mandato (como la
 *   cancelación de `pagos/preparar.ts`). Un `cancelado` no se toca.
 * - fallido (servidor o `resolverPayoutFallidoManual`, T-44e) → no salió plata. Si el
 *   pago preparado estaba `listo` y su mandato ya no está `vigente` (revocado,
 *   suspendido, expirado, ilegible o ajeno), queda `bloqueado` y se libera la
 *   reserva del mandato si es legible y propio. Con el mandato vigente sigue `listo`
 *   (vuelve el link de Payku). Se audita `mandato=<estado>`.
 * - transición inválida → no cambia nada y se audita como rechazo.
 * - un `reservado` sin identificador de más de 2 minutos pasa a `incierto`.
 *
 * Auditoría solo con códigos: nunca cuenta, RUT, nombre, email ni cuerpo del webhook.
 */
import type { Transaction } from "firebase-admin/firestore";
import {
  ChargeSchema,
  COLLECTIONS,
  EstadoPayoutSchema,
  MandateSchema,
  PayoutSchema,
  PreparedPaymentSchema,
  type AuditEvent,
  type Charge,
  type EstadoPayout,
  type Mandate,
  type Payout,
  type PreparedPayment,
} from "@kuadrai/shared";
import { leerCabeza, registrarAuditoria, registrarEnTransaccion, type EntradaAuditoria } from "@/lib/audit/registrar";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { crearAlertaPagoDobleEnTransaccion, leerAlertaPagoDoble } from "@/lib/data/alertas/pago-doble";
import {
  ENFRIAMIENTO_RECONSULTA_PAYOUT_MS,
  ESTADOS_RECHAZO_PAYKU,
  ESTADOS_TERMINALES_PAYOUT,
  ID_PAYOUT_DOC,
  RESERVADO_VENCE_MS,
  evaluarTransicion,
  motivoSeguro,
  type OrigenTransicion,
} from "./politica";
import { obtenerProveedorPayout } from "./proveedor";

const ACTOR_SISTEMA: AuditEvent["actor"] = { tipo: "sistema", id: "payouts" };
const ID_PAYKU = /^[A-Za-z0-9_-]{1,80}$/;
/** Estados de cobro que esperan pago (los mismos que `ESTADOS_POR_PAGAR` de pagos/preparar.ts). */
const COBRO_POR_PAGAR: ReadonlySet<Charge["estado"]> = new Set(["enviado", "pendiente"]);
const COBRO_YA_PAGADO: ReadonlySet<Charge["estado"]> = new Set(["pagado", "conciliado"]);
/** Estados que solo puede afirmar Payku (vía reconsulta verificada). */
const SOLO_PAYKU: ReadonlySet<EstadoPayout> = new Set(["success", "banking_error", "fraud_prevention"]);

const MOTIVO_BLOQUEO: Record<string, string> = {
  banking_error: "Payku rechazó el pago por un error bancario. No salió plata; revisa los datos de la cuenta con quien cobra.",
  fraud_prevention: "Payku detuvo el pago por prevención de fraude. No salió plata; revísalo antes de intentar otra vez.",
};
/** T-44e: payout fallido con el mandato del pago ya no vigente. */
export const MOTIVO_FALLIDO_SIN_MANDATO = "El pago con wallet no se envió y el mandato que lo cubría ya no está vigente. No salió plata; firma un mandato nuevo si quieres pagarlo.";
/** Estados desde los que un payout se puede cerrar a mano como `fallido` (Payku no lo conoce). */
const DESDE_MANUAL: ReadonlySet<EstadoPayout> = new Set(["reservado", "incierto"]);

export type ResultadoEstadoPayout =
  | { resultado: "aplicado"; desde: EstadoPayout; estado: EstadoPayout }
  | { resultado: "sin_cambios"; estado: EstadoPayout }
  | { resultado: "transicion_invalida"; desde: EstadoPayout; estado: EstadoPayout }
  | { resultado: "requiere_reconsulta"; estado: EstadoPayout }
  | { resultado: "no_encontrado" };

function leerPayout(id: string, datos: unknown): Payout | null {
  const r = PayoutSchema.safeParse({ ...(datos as object), id });
  return r.success ? r.data : null;
}

/**
 * Auditor de una transacción: lee las cabezas de las cadenas que va a tocar
 * (antes de cualquier escritura) y encadena varios eventos por usuario.
 */
async function auditorEnTransaccion(tx: Transaction, uids: string[]) {
  const cabezas = new Map<string, { hash: string; n: number }>();
  for (const uid of new Set(uids)) cabezas.set(uid, await leerCabeza(tx, uid));
  return (entrada: EntradaAuditoria) => {
    const cabeza = cabezas.get(entrada.ownerUid);
    if (!cabeza) throw new Error("auditoría: cadena no leída en la transacción");
    const evento = registrarEnTransaccion(tx, entrada, cabeza);
    cabezas.set(entrada.ownerUid, { hash: evento.hash, n: cabeza.n + 1 });
  };
}

interface OpcionesInternas {
  actor: AuditEvent["actor"];
  /** `manual`: solo reservado | incierto → fallido (`resolverPayoutFallidoManual`). */
  tabla: OrigenTransicion | "manual";
  /** Código de origen para la auditoría (`reconsulta`, `webhook`, `crear`…). */
  origen?: string | undefined;
  /** `identifier_payout` confirmado por la reconsulta (solo se guarda si el payout no tenía). */
  identificadorPayout?: string | undefined;
  /** Proveedor que emitió `identificadorPayout`: se guarda solo junto con él. */
  proveedor?: ConsultorPayout["nombre"] | undefined;
  reconsultadoEn?: number | undefined;
  /** Avisos de verificación (códigos) que se auditan como `error` sin bloquear. */
  avisos?: string[] | undefined;
}

async function aplicarInterno(payoutId: string, hacia: EstadoPayout, motivo: string | undefined, o: OpcionesInternas): Promise<ResultadoEstadoPayout> {
  if (!ID_PAYOUT_DOC.test(payoutId)) return { resultado: "no_encontrado" };
  const codigo = motivoSeguro(motivo);
  const db = firestoreAdmin();
  const payoutRef = db.collection(COLLECTIONS.payouts).doc(payoutId);

  return db.runTransaction(async (tx: Transaction): Promise<ResultadoEstadoPayout> => {
    // ---- Lecturas (todas antes de escribir).
    const snap = await tx.get(payoutRef);
    const payout = snap.exists ? leerPayout(payoutId, snap.data()) : null;
    if (!payout) return { resultado: "no_encontrado" };
    const uid = payout.ownerUid;
    const desde = payout.estado;
    const recurso = { coleccion: COLLECTIONS.payouts, id: payoutId };
    const sufijo = `${o.origen ? `;origen=${motivoSeguro(o.origen)}` : ""}${codigo ? `;motivo=${codigo}` : ""}`;

    if (o.tabla === "servidor" && SOLO_PAYKU.has(hacia)) {
      const auditar = await auditorEnTransaccion(tx, [uid]);
      auditar({ ownerUid: uid, actor: o.actor, accion: "payout.estado", recurso, resultado: "rechazado", motivo: `requiere_reconsulta;de=${desde};a=${hacia}${sufijo}` });
      return { resultado: "requiere_reconsulta", estado: desde };
    }
    // Un payout que Payku ya identificó no se cierra a mano: si existía y sale `success`
    // después, `fallido` (terminal) lo taparía y volvería el link (pago doble). Se reconsulta.
    if (o.tabla === "manual" && payout.identificadorPayout && desde !== hacia) {
      const auditar = await auditorEnTransaccion(tx, [uid]);
      auditar({ ownerUid: uid, actor: o.actor, accion: "payout.estado", recurso, resultado: "rechazado", motivo: `requiere_reconsulta;con_identificador;de=${desde};a=${hacia}${sufijo}` });
      return { resultado: "requiere_reconsulta", estado: desde };
    }
    const evaluacion =
      o.tabla === "manual"
        ? desde === hacia
          ? "sin_cambios"
          : hacia === "fallido" && DESDE_MANUAL.has(desde)
            ? "aplicar"
            : "invalida"
        : evaluarTransicion(desde, hacia, o.tabla);
    if (evaluacion === "sin_cambios") return { resultado: "sin_cambios", estado: desde };
    if (evaluacion === "invalida") {
      const auditar = await auditorEnTransaccion(tx, [uid]);
      auditar({ ownerUid: uid, actor: o.actor, accion: "payout.estado", recurso, resultado: "rechazado", motivo: `transicion_invalida;de=${desde};a=${hacia}${sufijo}` });
      return { resultado: "transicion_invalida", desde, estado: desde };
    }

    const esExito = hacia === "success";
    const esRechazo = ESTADOS_RECHAZO_PAYKU.has(hacia);
    const esFallido = hacia === "fallido";
    let pp: PreparedPayment | null = null;
    let cobro: Charge | null = null;
    /** Mandato del pago preparado, solo si es legible y del mismo dueño. */
    let mandato: Mandate | null = null;
    const ppRef = db.collection(COLLECTIONS.preparedPayments).doc(payout.preparedPaymentId);
    const cobroRef = db.collection(COLLECTIONS.charges).doc(payout.chargeId);
    if (esExito || esRechazo || esFallido) {
      const ppSnap = await tx.get(ppRef);
      const ppP = ppSnap.exists ? PreparedPaymentSchema.safeParse({ ...ppSnap.data(), id: ppSnap.id }) : null;
      pp = ppP?.success && ppP.data.ownerUid === uid ? ppP.data : null;
      if ((esRechazo || esFallido) && pp?.estado === "listo" && pp.mandateId) {
        const mSnap = await tx.get(db.collection(COLLECTIONS.mandates).doc(pp.mandateId));
        const mP = mSnap.exists ? MandateSchema.safeParse({ ...mSnap.data(), id: mSnap.id }) : null;
        if (mP?.success && mP.data.ownerUid === uid) mandato = mP.data;
      }
    }
    // T-44e: fallido con el mandato ya no vigente (o ilegible/ajeno) → el pago no puede seguir "listo".
    const fallidoSinMandato = esFallido && pp?.estado === "listo" && !!pp.mandateId && mandato?.estado !== "vigente";
    const estadoMandato = esFallido && pp?.estado === "listo" && pp.mandateId ? (mandato ? mandato.estado : "ilegible") : null;
    if (esExito) {
      const cSnap = await tx.get(cobroRef);
      const cP = cSnap.exists ? ChargeSchema.safeParse({ ...cSnap.data(), id: cSnap.id }) : null;
      cobro = cP?.success && cP.data.ownerUid === payout.cobradorId ? cP.data : null;
    }
    const cobroMarcable = cobro !== null && COBRO_POR_PAGAR.has(cobro.estado);
    // Posible pago doble (payments-risk): success con el cobro ya pagado o con el pago
    // preparado fuera de "listo" → además del aviso en la auditoría, una alerta VISIBLE.
    const alertaVisible = esExito && ((pp?.estado ?? "ausente") !== "listo" || (cobro !== null && COBRO_YA_PAGADO.has(cobro.estado)));
    const lecturaAlerta = alertaVisible ? await leerAlertaPagoDoble(tx, uid, payoutId) : null;
    const auditar = await auditorEnTransaccion(tx, cobroMarcable && cobro ? [uid, cobro.ownerUid] : [uid]);

    // ---- Escrituras.
    const ahora = Date.now();
    for (const aviso of o.avisos ?? []) {
      auditar({ ownerUid: uid, actor: o.actor, accion: "payout.reconsultar", recurso, resultado: "error", motivo: `${motivoSeguro(aviso)}${sufijo}` });
    }
    tx.update(payoutRef, {
      estado: hacia,
      actualizadoEn: ahora,
      ...(esRechazo && codigo ? { motivoRechazo: codigo } : {}),
      ...(o.identificadorPayout && !payout.identificadorPayout && ID_PAYKU.test(o.identificadorPayout)
        ? { identificadorPayout: o.identificadorPayout, ...(o.proveedor ? { provider: o.proveedor } : {}) }
        : {}),
      ...(o.reconsultadoEn !== undefined ? { ultimaReconsultaEn: o.reconsultadoEn } : {}),
    });

    const ppAntes = pp?.estado ?? "ausente";
    let ppDespues: string = ppAntes;
    let reservaLiberada = 0;
    let cobroResultado = "";
    if (esExito) {
      // La plata salió: el pago preparado refleja eso aunque no estuviera listo.
      if (pp && pp.estado !== "pagado_por_usuario") {
        tx.set(ppRef, PreparedPaymentSchema.parse({ ...pp, estado: "pagado_por_usuario", actualizadoEn: ahora } satisfies PreparedPayment));
        ppDespues = "pagado_por_usuario";
      }
      if (ppAntes !== "listo") {
        auditar({ ownerUid: uid, actor: o.actor, accion: "payout.alerta", recurso, resultado: "error", motivo: `success_con_pp_${ppAntes}` });
      }
      // Pago doble: el link PayIn del cobrador deja de estar por pagar.
      if (cobro && cobroMarcable) {
        tx.update(cobroRef, { estado: "pagado", pagadoEn: ahora, verificadoEn: ahora, ultimoMotivo: "pagado_por_payout", actualizadoEn: ahora });
        auditar({
          ownerUid: cobro.ownerUid,
          actor: o.actor,
          accion: "cobro.pagado_por_payout",
          recurso: { coleccion: COLLECTIONS.charges, id: cobro.id },
          resultado: "ok",
          // La anulación del link en Payku solo se PROPONE (regla de dinero 1).
          motivo: `estadoCobro=${cobro.estado};payout=${payoutId};anulacion_link=propuesta`,
        });
        cobroResultado = ";cobro=pagado";
      } else {
        const problema = !cobro ? "cobro_ausente" : COBRO_YA_PAGADO.has(cobro.estado) ? "cobro_ya_pagado_posible_doble_pago" : `cobro_estado_${cobro.estado}`;
        auditar({ ownerUid: uid, actor: o.actor, accion: "payout.alerta", recurso, resultado: "error", motivo: problema });
        cobroResultado = `;cobro=${problema}`;
      }
      // El reembolso solo se PROPONE en la alerta (regla de dinero 1).
      if (lecturaAlerta) crearAlertaPagoDobleEnTransaccion(tx, lecturaAlerta, { ownerUid: uid, monto: payout.monto, origen: "payout", ahora });
    } else if ((esRechazo || fallidoSinMandato) && pp?.estado === "listo") {
      const motivoBloqueo = esRechazo ? MOTIVO_BLOQUEO[hacia]! : MOTIVO_FALLIDO_SIN_MANDATO;
      tx.set(
        ppRef,
        PreparedPaymentSchema.parse({
          ...pp,
          estado: "bloqueado",
          ...(fallidoSinMandato ? { verificaciones: { ...pp.verificaciones, dentroDeMandato: false } } : {}),
          motivosBloqueo: [motivoBloqueo],
          actualizadoEn: ahora,
        } satisfies PreparedPayment),
      );
      ppDespues = "bloqueado";
      if (mandato && pp.mandateId) {
        tx.update(db.collection(COLLECTIONS.mandates).doc(pp.mandateId), { usadoTotal: Math.max(0, mandato.usadoTotal - pp.monto), actualizadoEn: ahora });
        reservaLiberada = 1;
      }
    }

    auditar({
      ownerUid: uid,
      actor: o.actor,
      accion: "payout.estado",
      recurso,
      resultado: "ok",
      motivo: `de=${desde};a=${hacia}${esExito || esRechazo || estadoMandato ? `;pp=${ppAntes}->${ppDespues};reservaLiberada=${reservaLiberada}${cobroResultado}` : ""}${estadoMandato ? `;mandato=${estadoMandato}` : ""}${sufijo}`,
      ...(pp?.mandateId ? { mandateId: pp.mandateId } : {}),
    });
    return { resultado: "aplicado", desde, estado: hacia };
  });
}

/**
 * Transición del flujo de creación (sin Payku): desde `reservado` a pending,
 * processing, fallido o incierto. success / banking_error / fraud_prevention se
 * rechazan (`requiere_reconsulta`): solo los aplica una reconsulta verificada.
 */
export async function aplicarEstadoPayout(
  payoutId: string,
  estado: EstadoPayout,
  motivo?: string,
  opciones: { actor?: AuditEvent["actor"]; origen?: string; identificadorPayout?: string; proveedor?: ConsultorPayout["nombre"] } = {},
): Promise<ResultadoEstadoPayout> {
  return aplicarInterno(payoutId, EstadoPayoutSchema.parse(estado), motivo, {
    actor: opciones.actor ?? ACTOR_SISTEMA,
    tabla: "servidor",
    origen: opciones.origen,
    identificadorPayout: opciones.identificadorPayout,
    proveedor: opciones.proveedor,
  });
}

/**
 * Resolución manual (T-44d/T-44e): alguien del equipo verificó en el panel de Payku
 * que el payout `reservado` o `incierto` NO existe (no salió plata) y lo cierra
 * como `fallido`. Mismos efectos que el `fallido` del servidor, en una
 * transacción con su auditoría. Solo para scripts de operación con el Admin SDK:
 * no es una Server Action. Cualquier otro estado → `transicion_invalida`.
 */
export async function resolverPayoutFallidoManual(
  payoutId: string,
  opciones: { actor?: AuditEvent["actor"]; motivo?: string } = {},
): Promise<ResultadoEstadoPayout> {
  return aplicarInterno(payoutId, "fallido", opciones.motivo ?? "verificado_en_panel", {
    actor: opciones.actor ?? { tipo: "sistema", id: "payouts-manual" },
    tabla: "manual",
    origen: "manual",
  });
}

// ------------------------------------------------------------------ Reconsulta

/** Lo que este módulo necesita del adaptador (real o mock) de `@kuadrai/integrations`. */
export interface ConsultorPayout {
  readonly nombre: "payku" | "mock";
  consultarPayout(identificador: string): Promise<{ identificadorPayout: string; estado: EstadoPayout; order?: string; monto?: number }>;
}

export type ResultadoReconsulta =
  | { tipo: "no_encontrado" }
  | { tipo: "terminal"; estado: EstadoPayout }
  | { tipo: "enfriamiento" }
  | { tipo: "sin_identificador" }
  | { tipo: "vencido" }
  | { tipo: "consulta_fallida" }
  | { tipo: "verificacion_fallida"; motivo: string }
  | { tipo: "procesado"; resultado: ResultadoEstadoPayout };

export interface OpcionesReconsulta {
  proveedor?: ConsultorPayout;
  actor?: AuditEvent["actor"];
  /** `identifier_payout` que trajo una notificación (no confiable: solo se usa si el payout no tiene uno). */
  identificadorCandidato?: string | undefined;
  enfriamientoMs?: number;
  origen?: string;
}

function codigoDeError(e: unknown): string {
  const c = (e as { codigo?: unknown } | null)?.codigo;
  return typeof c === "string" && /^[a-z_]{1,40}$/.test(c) ? c : "desconocido";
}

async function reconsultarInterno(payoutId: string, opciones: OpcionesReconsulta): Promise<{ r: ResultadoReconsulta; ownerUid?: string }> {
  if (!ID_PAYOUT_DOC.test(payoutId)) return { r: { tipo: "no_encontrado" } };
  const actor = opciones.actor ?? ACTOR_SISTEMA;
  const origen = opciones.origen ?? "reconsulta";
  const enfriamiento = opciones.enfriamientoMs ?? ENFRIAMIENTO_RECONSULTA_PAYOUT_MS;
  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.payouts).doc(payoutId);
  const ahora = Date.now();
  const proveedor = opciones.proveedor ?? obtenerProveedorPayout();
  const recurso = { coleccion: COLLECTIONS.payouts, id: payoutId };

  // ---- Reserva: lee el payout, aplica el enfriamiento y marca el intento.
  const reserva = await db.runTransaction(async (tx: Transaction) => {
    const snap = await tx.get(ref);
    const payout = snap.exists ? leerPayout(payoutId, snap.data()) : null;
    if (!payout) return { tipo: "no_encontrado" as const };
    const ownerUid = payout.ownerUid;
    if (ESTADOS_TERMINALES_PAYOUT.has(payout.estado)) return { tipo: "terminal" as const, estado: payout.estado, ownerUid };
    if (payout.ultimaReconsultaEn !== undefined && ahora >= payout.ultimaReconsultaEn && ahora - payout.ultimaReconsultaEn < enfriamiento) {
      return { tipo: "enfriamiento" as const, ownerUid };
    }
    const candidato = opciones.identificadorCandidato;
    const identificador = payout.identificadorPayout ?? (candidato && ID_PAYKU.test(candidato) ? candidato : undefined);
    if (!identificador) {
      // Caído entre el POST y la escritura de `pending`: tras 2 minutos queda incierto (nunca se reintenta solo).
      if (payout.estado === "reservado" && ahora - payout.actualizadoEn > RESERVADO_VENCE_MS) {
        const auditar = await auditorEnTransaccion(tx, [ownerUid]);
        tx.update(ref, { estado: "incierto", actualizadoEn: ahora });
        auditar({ ownerUid, actor, accion: "payout.estado", recurso, resultado: "ok", motivo: `de=reservado;a=incierto;motivo=reservado_vencido;origen=${motivoSeguro(origen)}` });
        return { tipo: "vencido" as const, ownerUid };
      }
      return { tipo: "sin_identificador" as const, ownerUid };
    }
    tx.update(ref, { ultimaReconsultaEn: ahora });
    return { tipo: "ok" as const, payout, identificador, desdeCandidato: payout.identificadorPayout === undefined, ownerUid };
  });
  if (reserva.tipo === "no_encontrado") return { r: reserva };
  if (reserva.tipo === "terminal") return { r: { tipo: "terminal", estado: reserva.estado }, ownerUid: reserva.ownerUid };
  if (reserva.tipo !== "ok") return { r: { tipo: reserva.tipo }, ownerUid: reserva.ownerUid };
  const { payout, identificador, desdeCandidato, ownerUid } = reserva;

  // Un identificador emitido por otro proveedor (mock vs Payku) no se consulta: falla cerrado.
  // Payouts previos a T-60 sin `provider`: un id del mock (`mockpo_`) se reconoce por el prefijo.
  const emisor = payout.provider ?? (payout.identificadorPayout?.startsWith("mockpo_") ? "mock" : undefined);
  if (emisor !== undefined && emisor !== proveedor.nombre) {
    await registrarAuditoria({ ownerUid, actor, accion: "payout.reconsultar", recurso, resultado: "rechazado", motivo: `verificacion_proveedor;origen=${motivoSeguro(origen)}` });
    return { r: { tipo: "verificacion_fallida", motivo: "verificacion_proveedor" }, ownerUid };
  }

  let consulta: Awaited<ReturnType<ConsultorPayout["consultarPayout"]>>;
  try {
    consulta = await proveedor.consultarPayout(identificador);
  } catch (e) {
    await registrarAuditoria({
      ownerUid,
      actor,
      accion: "payout.reconsultar",
      recurso,
      resultado: "error",
      motivo: `consulta_fallida:${codigoDeError(e)};origen=${motivoSeguro(origen)}`,
    });
    return { r: { tipo: "consulta_fallida" }, ownerUid };
  }

  // ---- Verificación: el webhook nunca basta; manda lo que dice Payku y debe calzar.
  let fallo: string | null = null;
  if (consulta.identificadorPayout !== identificador) fallo = "verificacion_identificador";
  else if (consulta.order !== undefined && consulta.order !== payoutId) fallo = "verificacion_order";
  else if (desdeCandidato && consulta.order === undefined) fallo = "verificacion_order_ausente";
  else if (consulta.monto !== undefined && consulta.monto !== payout.monto) fallo = "verificacion_monto";
  else if (!EstadoPayoutSchema.safeParse(consulta.estado).success) fallo = "verificacion_estado";
  if (fallo) {
    await registrarAuditoria({ ownerUid, actor, accion: "payout.reconsultar", recurso, resultado: "rechazado", motivo: `${fallo};origen=${motivoSeguro(origen)}` });
    return { r: { tipo: "verificacion_fallida", motivo: fallo }, ownerUid };
  }

  // TODO(sandbox): no está confirmado que `GET /api/payoutv3/{id}` devuelva `amount`.
  // Decisión: un success sin monto NO se bloquea (si Payku nunca lo trae, todo payout
  // quedaría trabado); se audita `verificacion_monto_ausente` como `error` para revisión.
  // Si el sandbox confirma que siempre viene, cambiar esto a rechazo.
  const avisos = consulta.estado === "success" && consulta.monto === undefined ? ["verificacion_monto_ausente"] : [];

  const resultado = await aplicarInterno(payoutId, consulta.estado, `payku_${consulta.estado}`, {
    actor,
    tabla: "reconsulta",
    origen,
    reconsultadoEn: ahora,
    avisos,
    ...(desdeCandidato ? { identificadorPayout: identificador, proveedor: proveedor.nombre } : {}),
  });
  return { r: { tipo: "procesado", resultado }, ownerUid };
}

/** Reconsulta el payout en Payku y aplica el estado. Nunca crea ni reintenta un payout. */
export async function reconsultarPayout(payoutId: string, opciones: OpcionesReconsulta = {}): Promise<ResultadoReconsulta> {
  return (await reconsultarInterno(payoutId, opciones)).r;
}

const RESULTADO_NOTIFICACION: Record<ResultadoReconsulta["tipo"], AuditEvent["resultado"]> = {
  procesado: "ok",
  terminal: "ok",
  enfriamiento: "ok",
  vencido: "ok",
  sin_identificador: "rechazado",
  verificacion_fallida: "rechazado",
  no_encontrado: "rechazado",
  consulta_fallida: "error",
};

/**
 * Camino del webhook ya autenticado (`t` válido para `order`): reconsulta y audita
 * `payout.notificacion` con el tipo de resultado. Nunca guarda el cuerpo ni el
 * `identifier_payout` en la auditoría. Un payout inexistente no tiene cadena: no se audita.
 */
export async function procesarNotificacionPayout(
  order: string,
  identificadorCandidato: string | undefined,
  opciones: Omit<OpcionesReconsulta, "identificadorCandidato" | "origen"> = {},
): Promise<ResultadoReconsulta> {
  const actor = opciones.actor ?? { tipo: "webhook", id: "payku-payout" };
  const { r, ownerUid } = await reconsultarInterno(order, { ...opciones, actor, identificadorCandidato, origen: "webhook" });
  if (ownerUid) {
    await registrarAuditoria({
      ownerUid,
      actor,
      accion: "payout.notificacion",
      recurso: { coleccion: COLLECTIONS.payouts, id: order },
      resultado: RESULTADO_NOTIFICACION[r.tipo],
      motivo: `reconsulta=${r.tipo}`,
    });
  }
  return r;
}
