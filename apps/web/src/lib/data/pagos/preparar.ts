import "server-only";

/**
 * Núcleo de los PAGOS PREPARADOS (§6.0, T-10c): kuadrAI prepara y verifica;
 * la pyme paga en el checkout de Payku del freelancer. Aquí no se paga, no se
 * transfiere ni se inicia nada a nombre de nadie.
 *
 * `prepararPagoDeCobro` corre en UNA transacción que lee el cobro, el acuerdo,
 * los servicios y las confirmaciones del cliente, las boletas (`receipts.cruce`),
 * los pagos preparados de la pyme, los mandatos y su retención interna, aplica
 * `verificarMandato` y el evaluador puro, y escribe `preparedPayments/{id}` con
 * su auditoría (`pago.preparar`). Si nada cambió, no escribe.
 *
 * Una boleta respalda UN solo cobro: se excluyen las que ya figuran en otro
 * pago preparado listo/pagado o en un cobro pagado/conciliado del acuerdo.
 *
 * Mandato y cupo: un pago "listo" RESERVA su monto en `usadoTotal` del mandato
 * que lo cubre; si deja de estar listo (o pasa a otro mandato), la reserva se
 * libera. Si el cobro se anula, rechaza o reembolsa, el pago listo pasa a
 * "cancelado", se libera la reserva y se audita (`pago.cancelar`).
 *
 * Máximo diario por destinatario (skill mover-plata-cl §3): en la misma
 * transacción se suma lo ya comprometido con el freelancer (pagos "listo", que
 * siguen pagables, más los "pagado_por_usuario" de hoy en Santiago; un pago
 * listo pasa a "pagado_por_usuario" cuando su cobro queda pagado) y el
 * evaluador rechaza si con este cobro se pasa del tope. Si hay más pagos de los
 * que se pueden leer, falla cerrado. La consulta va dentro de la transacción,
 * así que dos preparaciones simultáneas hacia la misma persona no se cuentan
 * en paralelo sin conflicto.
 *
 * PayOut (ADR-0008): si existe `payouts/{ppId}` en un estado distinto de
 * "fallido", el pago devuelve "omitido" (no se prepara de nuevo ni se cancela).
 */
import type { Transaction } from "firebase-admin/firestore";
import {
  AgreementSchema,
  AlertSchema,
  ChargeSchema,
  COLLECTIONS,
  ConfirmationSchema,
  MandateSchema,
  PreparedPaymentSchema,
  ReceiptSchema,
  ServiceEntrySchema,
  type Charge,
  type Mandate,
  type PreparedPayment,
  type Receipt,
} from "@kuadrai/shared";
import { verificarMandato } from "@kuadrai/agents";
import { requerirSesion, type Sesion } from "@/lib/auth/session";
import { leerCabeza, registrarEnTransaccion } from "@/lib/audit/registrar";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { enPlataforma } from "@/lib/firebase/entorno";
import { hayRetencionActivaEnTransaccion } from "@/lib/data/alertas/consultas";
import { hoySantiago } from "@/lib/data/finanzas-abiertas/vigencia";
import { firmaMandatoValida } from "@/lib/data/mandatos/firma";
import { evaluarPagoPreparado, PUNTOS_RIESGO, UMBRALES_PAGO, type SenalRiesgo } from "./agentes";

export const RUTA_PAGOS = "/pagos";

/** Ids de cobro aceptados (auto-id de Firestore o del seed), con espacio para el prefijo. */
export const ID_COBRO_PAGO = /^[A-Za-z0-9_-]{1,120}$/;
export const idPagoPreparado = (chargeId: string) => `pp-${chargeId}`;

/** Estados de cobro que esperan pago. */
export const ESTADOS_POR_PAGAR: ReadonlySet<Charge["estado"]> = new Set(["enviado", "pendiente"]);
/** Estados de cobro que cancelan un pago listo (ya no hay nada que pagar). */
const ESTADOS_CANCELAN: ReadonlySet<Charge["estado"]> = new Set(["anulado", "rechazado", "reembolsado"]);
/** Estados de cobro que consumen su boleta. */
const ESTADOS_PAGADOS: ReadonlySet<Charge["estado"]> = new Set(["pagado", "conciliado"]);
/** Estados de pago preparado que consumen su boleta. */
const PAGOS_QUE_OCUPAN: ReadonlySet<PreparedPayment["estado"]> = new Set(["listo", "pagado_por_usuario"]);

/**
 * Monto ya comprometido hoy con un destinatario, sin el pago `excluirId`: los
 * "listo" cuentan siempre (se pueden pagar hoy) y los "pagado_por_usuario" solo
 * si se marcaron hoy (Santiago). Exportada para tests.
 */
export function acumuladoDiario(pagos: readonly PreparedPayment[], cobradorId: string, excluirId: string, hoy: string): number {
  let total = 0;
  for (const p of pagos) {
    if (p.id === excluirId || p.cobradorId !== cobradorId) continue;
    if (p.estado === "listo" || (p.estado === "pagado_por_usuario" && hoySantiago(new Date(p.actualizadoEn)) === hoy)) total += p.monto;
  }
  return total;
}

const LIMITE = { servicios: 1000, confirmaciones: 200, boletas: 100, cobros: 100, mandatos: 200, alertas: 5, pagos: 500, pagosDestinatario: 200 } as const;
const VENTANA_DUPLICADO_MS = 72 * 3_600_000;
/** Estados de un cobro que cuentan para "posible duplicado". */
const ESTADOS_DUPLICADO: ReadonlySet<Charge["estado"]> = new Set(["enviado", "pendiente", "pagado", "conciliado"]);

export type ResultadoPreparacion =
  | { resultado: "preparado"; estado: "listo" | "bloqueado" }
  | { resultado: "sin_cambios"; estado: "listo" | "bloqueado" }
  | { resultado: "cancelado" }
  | { resultado: "pagado" }
  | { resultado: "omitido" }
  | { resultado: "no_encontrado" };

/** La sesión recibida debe ser la de la petición (frontera DAL). */
async function uidAutorizado(sesion: Sesion): Promise<string> {
  const actual = await requerirSesion(RUTA_PAGOS);
  if (actual.uid !== sesion.uid) throw new Error("No autorizado");
  return actual.uid;
}

/** Mismo contenido (sin timestamps). */
function mismoContenido(a: PreparedPayment, b: PreparedPayment): boolean {
  const c = (p: PreparedPayment) =>
    JSON.stringify([p.chargeId, p.cobradorId, p.monto, p.mandateId ?? null, p.receiptId ?? null, p.receiptActualizadoEn ?? null, p.verificaciones, p.puntajeRiesgo, p.motivosBloqueo, p.estado]);
  return c(a) === c(b);
}

/** Lo que se paga según la boleta: con retención, el líquido; sin ella, el bruto. */
const montoEsperado = (r: Receipt) => (r.conRetencion ? r.liquido : r.bruto);

/** Boleta que calza con el monto del cobro (la más reciente con cruce "calza" primero). */
function elegirBoleta(boletas: Receipt[], cobro: Charge): Receipt | null {
  const porMonto = boletas.filter((r) => montoEsperado(r) === cobro.monto);
  const ordenar = (xs: Receipt[]) => [...xs].sort((a, b) => b.fechaEmision.localeCompare(a.fechaEmision) || a.id.localeCompare(b.id));
  return ordenar(porMonto.filter((r) => r.cruce?.estado === "calza"))[0] ?? ordenar(porMonto)[0] ?? null;
}

/**
 * Boletas que ya respaldan otro cobro:
 * 1. las de otro pago preparado (otro chargeId) listo o pagado por el usuario;
 * 2. las de cobros pagados/conciliados del acuerdo: si su pago preparado guarda
 *    `receiptId`, esa; si no (cobros anteriores a T-10c), la boleta más antigua
 *    libre con el mismo monto.
 */
function boletasOcupadas(chargeId: string, boletas: Receipt[], pagos: PreparedPayment[], pagados: Charge[]): Set<string> {
  const ocupadas = new Set<string>();
  const porCobro = new Map(pagos.map((p) => [p.chargeId, p]));
  for (const p of pagos) if (p.chargeId !== chargeId && p.receiptId && PAGOS_QUE_OCUPAN.has(p.estado)) ocupadas.add(p.receiptId);
  const sinReceipt: Charge[] = [];
  for (const c of pagados) {
    const rid = porCobro.get(c.id)?.receiptId;
    if (rid) ocupadas.add(rid);
    else sinReceipt.push(c);
  }
  const antiguas = [...boletas].sort((a, b) => a.fechaEmision.localeCompare(b.fechaEmision) || a.id.localeCompare(b.id));
  for (const c of [...sinReceipt].sort((a, b) => a.creadoEn - b.creadoEn || a.id.localeCompare(b.id))) {
    const r = antiguas.find((b) => montoEsperado(b) === c.monto && !ocupadas.has(b.id));
    if (r) ocupadas.add(r.id);
  }
  return ocupadas;
}

interface Candidato {
  mandato: Mandate;
  firmaValida: boolean;
  usadoBase: number;
  verificacion: ReturnType<typeof verificarMandato>;
}

/**
 * Prepara (o actualiza) el pago de un cobro recibido por la pyme de la sesión.
 * Devuelve "no_encontrado" igual si el cobro no existe o no es de un acuerdo de
 * esta pyme (sin oráculo), y lo audita como rechazo.
 */
export async function prepararPagoDeCobro(sesion: Sesion, chargeId: string): Promise<ResultadoPreparacion> {
  const uid = await uidAutorizado(sesion);
  if (!ID_COBRO_PAGO.test(chargeId)) return { resultado: "no_encontrado" };
  const db = firestoreAdmin();
  const col = (c: string) => db.collection(c);
  const ppId = idPagoPreparado(chargeId);
  const permitirHostMock = !enPlataforma(process.env);

  return db.runTransaction(async (tx: Transaction): Promise<ResultadoPreparacion> => {
    const ahora = Date.now();
    const hoy = hoySantiago(new Date(ahora));

    const rechazar = async (codigo: string): Promise<ResultadoPreparacion> => {
      const cabeza = await leerCabeza(tx, uid);
      registrarEnTransaccion(
        tx,
        { ownerUid: uid, actor: { tipo: "usuario", id: uid }, accion: "pago.preparar", recurso: { coleccion: COLLECTIONS.preparedPayments, id: ppId }, resultado: "rechazado", motivo: codigo },
        cabeza,
      );
      return { resultado: "no_encontrado" };
    };

    // ---- Cobro y acuerdo: deben ser de un acuerdo donde la sesión es el cliente.
    const cobroSnap = await tx.get(col(COLLECTIONS.charges).doc(chargeId));
    const cobroP = ChargeSchema.safeParse({ ...cobroSnap.data(), id: cobroSnap.id });
    if (!cobroSnap.exists || !cobroP.success || cobroP.data.origen.tipo !== "acuerdo") return rechazar("cobro_no_encontrado");
    const cobro = cobroP.data;
    const acuerdoSnap = await tx.get(col(COLLECTIONS.agreements).doc(cobro.origen.id));
    const acuerdoP = AgreementSchema.safeParse({ ...acuerdoSnap.data(), id: acuerdoSnap.id });
    if (!acuerdoSnap.exists || !acuerdoP.success) return rechazar("cobro_no_encontrado");
    const acuerdo = acuerdoP.data;
    if (acuerdo.clienteUid !== uid || acuerdo.ownerUid !== acuerdo.freelancerUid || cobro.ownerUid !== acuerdo.freelancerUid || cobro.ownerUid === uid) {
      return rechazar("cobro_no_encontrado");
    }
    const ppRef = col(COLLECTIONS.preparedPayments).doc(ppId);
    const ppSnap = await tx.get(ppRef);
    if (ppSnap.exists && ppSnap.get("ownerUid") !== uid) return rechazar("pago_ajeno");
    const prevP = ppSnap.exists ? PreparedPaymentSchema.safeParse({ ...ppSnap.data(), id: ppId }) : null;
    const prev = prevP?.success ? prevP.data : null;

    // Ya pagado: queda fijo (no se vuelve a preparar ni cambia su día en el tope diario).
    if (prev?.estado === "pagado_por_usuario") return { resultado: "omitido" };

    // PayOut en curso o hecho (ADR-0008): mientras exista `payouts/{ppId}` que no sea
    // "fallido", el pago no se vuelve a preparar ni se cancela (evita el pago doble).
    // Un doc ilegible igual cuenta (falla cerrado).
    const payoutSnap = await tx.get(col(COLLECTIONS.payouts).doc(ppId));
    if (payoutSnap.exists && payoutSnap.get("estado") !== "fallido") return { resultado: "omitido" };

    if (!ESTADOS_POR_PAGAR.has(cobro.estado)) {
      // Cobro pagado o conciliado con un pago listo: pasa a "pagado_por_usuario" (la
      // reserva del mandato queda consumida) y deja de contar como pendiente en el tope.
      if (ESTADOS_PAGADOS.has(cobro.estado) && prev?.estado === "listo") {
        const cabeza = await leerCabeza(tx, uid);
        tx.set(ppRef, PreparedPaymentSchema.parse({ ...prev, actualizadoEn: ahora, estado: "pagado_por_usuario", motivosBloqueo: [] } satisfies PreparedPayment));
        registrarEnTransaccion(
          tx,
          {
            ownerUid: uid,
            actor: { tipo: "sistema", id: "pagos" },
            accion: "pago.pagado",
            recurso: { coleccion: COLLECTIONS.preparedPayments, id: ppId },
            resultado: "ok",
            motivo: `estadoCobro=${cobro.estado}`,
            ...(prev.mandateId ? { mandateId: prev.mandateId } : {}),
          },
          cabeza,
        );
        return { resultado: "pagado" };
      }
      // Cobro anulado, rechazado o reembolsado con un pago listo: se cancela y se libera la reserva.
      if (!ESTADOS_CANCELAN.has(cobro.estado) || prev?.estado !== "listo") return { resultado: "omitido" };
      const mSnap = prev.mandateId ? await tx.get(col(COLLECTIONS.mandates).doc(prev.mandateId)) : null;
      const mP = mSnap?.exists ? MandateSchema.safeParse({ ...mSnap.data(), id: mSnap.id }) : null;
      const mandato = mP?.success && mP.data.ownerUid === uid ? mP.data : null;
      const cabeza = await leerCabeza(tx, uid);
      tx.set(
        ppRef,
        PreparedPaymentSchema.parse({
          ...prev,
          actualizadoEn: ahora,
          estado: "cancelado",
          motivosBloqueo: ["El cobro fue anulado, rechazado o reembolsado: ya no hay nada que pagar."],
        } satisfies PreparedPayment),
      );
      if (mandato) tx.update(col(COLLECTIONS.mandates).doc(mandato.id), { usadoTotal: Math.max(0, mandato.usadoTotal - prev.monto), actualizadoEn: ahora });
      registrarEnTransaccion(
        tx,
        {
          ownerUid: uid,
          actor: { tipo: "sistema", id: "pagos" },
          accion: "pago.cancelar",
          recurso: { coleccion: COLLECTIONS.preparedPayments, id: ppId },
          resultado: "ok",
          motivo: `estadoCobro=${cobro.estado};reservaLiberada=${mandato ? 1 : 0}`,
          ...(prev.mandateId ? { mandateId: prev.mandateId } : {}),
        },
        cabeza,
      );
      return { resultado: "cancelado" };
    }
    const freelancer = acuerdo.freelancerUid;

    // ---- Servicios confirmados por el cliente (registro + confirmación que lo incluye).
    const serviciosSnap = await tx.get(col(COLLECTIONS.services).where("agreementId", "==", acuerdo.id).limit(LIMITE.servicios));
    const confirmacionesSnap = await tx.get(col(COLLECTIONS.confirmations).where("agreementId", "==", acuerdo.id).limit(LIMITE.confirmaciones));
    const confirmadosPorCliente = new Set<string>();
    for (const d of confirmacionesSnap.docs) {
      const c = ConfirmationSchema.safeParse({ ...d.data(), id: d.id });
      if (c.success && c.data.ownerUid === freelancer && c.data.agreementId === acuerdo.id && c.data.decision === "confirmado" && c.data.usadoEn !== undefined) {
        for (const id of c.data.entryIdsConfirmados) confirmadosPorCliente.add(`${c.data.id}\u0000${id}`);
      }
    }
    const servicios = [];
    for (const d of serviciosSnap.docs) {
      const s = ServiceEntrySchema.safeParse({ ...d.data(), id: d.id });
      if (!s.success || s.data.ownerUid !== freelancer || s.data.agreementId !== acuerdo.id) continue;
      const confirmadoPorCliente = s.data.estado === "confirmado" && !!s.data.confirmationId && confirmadosPorCliente.has(`${s.data.confirmationId}\u0000${s.data.id}`);
      servicios.push({ fecha: s.data.fecha, estado: s.data.estado, confirmadoPorCliente });
    }

    // ---- Boletas del acuerdo emitidas por el freelancer.
    const boletasSnap = await tx.get(col(COLLECTIONS.receipts).where("agreementId", "==", acuerdo.id).limit(LIMITE.boletas));
    const boletas: Receipt[] = [];
    for (const d of boletasSnap.docs) {
      const r = ReceiptSchema.safeParse({ ...d.data(), id: d.id });
      if (r.success && r.data.ownerUid === freelancer && r.data.agreementId === acuerdo.id) boletas.push(r.data);
    }

    // ---- Otros cobros del acuerdo: duplicados y boletas ya consumidas.
    const otrosSnap = await tx.get(col(COLLECTIONS.charges).where("origen.tipo", "==", "acuerdo").where("origen.id", "==", acuerdo.id).limit(LIMITE.cobros));
    const otros: Charge[] = [];
    for (const d of otrosSnap.docs) {
      const c = ChargeSchema.safeParse({ ...d.data(), id: d.id });
      if (c.success && c.data.id !== cobro.id && c.data.ownerUid === freelancer) otros.push(c.data);
    }
    const duplicado = otros.some((c) => c.monto === cobro.monto && ESTADOS_DUPLICADO.has(c.estado) && Math.abs(c.creadoEn - cobro.creadoEn) <= VENTANA_DUPLICADO_MS);
    const senales: SenalRiesgo[] = duplicado
      ? [{ codigo: "posible_duplicado", puntos: PUNTOS_RIESGO.posibleDuplicado, descripcion: "Hay otro cobro del mismo monto de esta persona en las últimas 72 horas." }]
      : [];

    // ---- Pagos preparados de la pyme (para "una boleta, un cobro").
    const pagosSnap = await tx.get(col(COLLECTIONS.preparedPayments).where("ownerUid", "==", uid).limit(LIMITE.pagos));
    const pagos: PreparedPayment[] = [];
    for (const d of pagosSnap.docs) {
      const p = PreparedPaymentSchema.safeParse({ ...d.data(), id: d.id });
      if (p.success && p.data.ownerUid === uid) pagos.push(p.data);
    }
    // ---- Máximo diario por destinatario: pagos de la pyme hacia este freelancer.
    const haciaSnap = await tx.get(
      col(COLLECTIONS.preparedPayments).where("ownerUid", "==", uid).where("cobradorId", "==", freelancer).limit(LIMITE.pagosDestinatario),
    );
    const haciaDestinatario: PreparedPayment[] = [];
    let ilegibles = 0;
    for (const d of haciaSnap.docs) {
      const p = PreparedPaymentSchema.safeParse({ ...d.data(), id: d.id });
      if (p.success && p.data.ownerUid === uid) haciaDestinatario.push(p.data);
      else if (d.id !== ppId) ilegibles++;
    }
    // Lista truncada o con pagos ilegibles: no sabemos cuánto va hoy → -1 hace que el evaluador bloquee.
    const acumuladoDiarioDestinatario =
      haciaSnap.size >= LIMITE.pagosDestinatario || ilegibles > 0 ? -1 : acumuladoDiario(haciaDestinatario, freelancer, ppId, hoy);

    const ocupadas = boletasOcupadas(cobro.id, boletas, pagos, otros.filter((c) => ESTADOS_PAGADOS.has(c.estado)));
    const libres = boletas.filter((r) => !ocupadas.has(r.id));
    const boleta = elegirBoleta(libres, cobro);
    const boletaOcupada = !boleta && boletas.some((r) => montoEsperado(r) === cobro.monto);

    // ---- Mandatos de la pyme que cubren a este freelancer.
    const mandatosSnap = await tx.get(col(COLLECTIONS.mandates).where("ownerUid", "==", uid).limit(LIMITE.mandatos));
    const propios = new Map<string, Mandate>();
    for (const d of mandatosSnap.docs) {
      const m = MandateSchema.safeParse({ ...d.data(), id: d.id });
      if (m.success && m.data.ownerUid === uid) propios.set(m.data.id, m.data);
    }

    // ---- Riesgo: retención interna (contrato de alertas) y alertas abiertas.
    const retencionActiva = await hayRetencionActivaEnTransaccion(tx, uid);
    const abiertasSnap = await tx.get(col(COLLECTIONS.alerts).where("ownerUid", "==", uid).where("estado", "==", "abierta").limit(LIMITE.alertas));
    // Una alerta abierta ilegible igual cuenta (falla cerrado).
    const alertasAbiertas = abiertasSnap.docs.filter((d) => {
      const a = AlertSchema.safeParse({ ...d.data(), id: d.id });
      return !a.success || a.data.ownerUid === uid;
    }).length;

    const cabeza = await leerCabeza(tx, uid);

    // ---- Mandato aplicable: verificarMandato en el servidor, con la reserva previa descontada.
    const reservaPrevia = prev?.estado === "listo" && prev.mandateId ? { mandateId: prev.mandateId, monto: prev.monto } : null;
    const usadoBase = (m: Mandate) => Math.max(0, m.usadoTotal - (reservaPrevia?.mandateId === m.id ? reservaPrevia.monto : 0));
    const candidatos: Candidato[] = [...propios.values()]
      .filter((m) => m.contraparteIds.includes(freelancer) && m.operaciones.includes("aceptar_cobro"))
      .sort(
        (a, b) =>
          Number(b.id === reservaPrevia?.mandateId) - Number(a.id === reservaPrevia?.mandateId) ||
          Number(b.estado === "vigente") - Number(a.estado === "vigente") ||
          b.creadoEn - a.creadoEn ||
          a.id.localeCompare(b.id),
      )
      .map((m) => ({
        mandato: m,
        firmaValida: firmaMandatoValida(uid, m),
        usadoBase: usadoBase(m),
        verificacion: verificarMandato({ ...m, usadoTotal: usadoBase(m) }, { tipo: "aceptar_cobro", contraparteId: freelancer, monto: cobro.monto, fecha: hoy }),
      }));
    const elegido = candidatos.find((c) => c.firmaValida && c.verificacion.ok) ?? candidatos[0] ?? null;

    // ---- Evaluador puro.
    const ev = evaluarPagoPreparado({
      cobro,
      acumuladoDiarioDestinatario,
      acuerdo,
      servicios,
      boleta,
      boletaOcupada,
      permitirHostMock,
      riesgo: { retencionActiva, alertasAbiertas, senales },
      mandato: elegido ? { firmaValida: elegido.firmaValida, verificacion: elegido.verificacion } : null,
      // TODO(auth): no existe un helper que exponga `auth_time` de la sesión
      // (`Sesion` solo trae uid y roles). Hasta que exista, la segunda
      // aprobación queda "pendiente" y bloquea los pagos sobre $300.000.
      segundaAprobacion: { otorgada: false },
    });

    const pago: PreparedPayment = PreparedPaymentSchema.parse({
      id: ppId,
      ownerUid: uid,
      creadoEn: prev?.creadoEn ?? ahora,
      actualizadoEn: ahora,
      chargeId: cobro.id,
      cobradorId: freelancer,
      monto: cobro.monto,
      ...(elegido ? { mandateId: elegido.mandato.id } : {}),
      ...(boleta ? { receiptId: boleta.id, receiptActualizadoEn: boleta.actualizadoEn } : {}),
      verificaciones: ev.verificaciones,
      puntajeRiesgo: ev.puntajeRiesgo,
      motivosBloqueo: ev.motivosBloqueo,
      estado: ev.estado,
    } satisfies PreparedPayment);

    // ---- Reservas en los mandatos.
    const usados = new Map<string, number>();
    if (reservaPrevia && propios.has(reservaPrevia.mandateId)) usados.set(reservaPrevia.mandateId, usadoBase(propios.get(reservaPrevia.mandateId)!));
    if (ev.estado === "listo" && elegido) usados.set(elegido.mandato.id, elegido.usadoBase + cobro.monto);
    const cambiosUsado = [...usados].filter(([id, n]) => propios.get(id)!.usadoTotal !== n);

    if (prev && mismoContenido(prev, pago) && cambiosUsado.length === 0) return { resultado: "sin_cambios", estado: ev.estado };

    // ---- Escrituras.
    tx.set(ppRef, pago);
    for (const [id, n] of cambiosUsado) tx.update(col(COLLECTIONS.mandates).doc(id), { usadoTotal: n, actualizadoEn: ahora });
    const v = ev.verificaciones;
    registrarEnTransaccion(
      tx,
      {
        ownerUid: uid,
        actor: { tipo: "sistema", id: "pagos" },
        accion: "pago.preparar",
        recurso: { coleccion: COLLECTIONS.preparedPayments, id: ppId },
        resultado: ev.estado === "listo" ? "ok" : "bloqueado",
        // Solo códigos y números de verificación: sin nombres, montos ni textos del freelancer.
        motivo:
          `estado=${ev.estado};servicios=${+v.serviciosConfirmados};documento=${+v.documentoCalza};riesgo=${+v.riesgoOk};mandato=${+v.dentroDeMandato};segunda=${v.segundaAprobacion};puntaje=${ev.puntajeRiesgo}` +
          (boletaOcupada ? ";boleta_ocupada" : "") +
          (acumuladoDiarioDestinatario < 0 || acumuladoDiarioDestinatario + cobro.monto > UMBRALES_PAGO.maximoDiarioPorDestinatario ? ";tope_diario" : "") +
          (retencionActiva ? ";retencion_activa" : "") +
          (elegido && !elegido.firmaValida ? ";firma_invalida" : "") +
          (elegido && !elegido.verificacion.ok ? `;mandato_rechazo=${elegido.verificacion.motivos.join(",")}` : ""),
        ...(elegido ? { mandateId: elegido.mandato.id } : {}),
      },
      cabeza,
    );
    return { resultado: "preparado", estado: ev.estado };
  });
}

// ---------------------------------------------------------------- Cobros recibidos

export interface CobroRecibido {
  chargeId: string;
  agreementId: string;
  freelancerUid: string;
}

const LIMITE_ACUERDOS = 50;
const LIMITE_COBROS_POR_ACUERDO = 50;
export const LIMITE_COBROS_RECIBIDOS = 50;

/**
 * Cobros que los freelancers le enviaron a la pyme de la sesión: de acuerdos
 * con `clienteUid == uid`, con `origen = { tipo: "acuerdo", id }` y estado
 * enviado o pendiente. Solo devuelve ids.
 */
export async function listarCobrosRecibidos(sesion: Sesion): Promise<CobroRecibido[]> {
  const uid = await uidAutorizado(sesion);
  const db = firestoreAdmin();
  const acuerdos = await db.collection(COLLECTIONS.agreements).where("clienteUid", "==", uid).limit(LIMITE_ACUERDOS).get();
  const out: CobroRecibido[] = [];
  for (const d of acuerdos.docs) {
    const a = AgreementSchema.safeParse({ ...d.data(), id: d.id });
    if (!a.success || a.data.clienteUid !== uid || a.data.freelancerUid === uid) continue;
    // Dos igualdades: no requiere índice compuesto.
    const cobros = await db
      .collection(COLLECTIONS.charges)
      .where("origen.tipo", "==", "acuerdo")
      .where("origen.id", "==", a.data.id)
      .limit(LIMITE_COBROS_POR_ACUERDO)
      .get();
    for (const c of cobros.docs) {
      if (c.get("ownerUid") !== a.data.freelancerUid || !ESTADOS_POR_PAGAR.has(c.get("estado") as Charge["estado"]) || !ID_COBRO_PAGO.test(c.id)) continue;
      out.push({ chargeId: c.id, agreementId: a.data.id, freelancerUid: a.data.freelancerUid });
      if (out.length >= LIMITE_COBROS_RECIBIDOS) return out;
    }
  }
  return out;
}

/** chargeIds de los pagos "listo" de la pyme (para cancelarlos si su cobro se anuló). */
export async function listarCobrosDePagosListos(sesion: Sesion): Promise<string[]> {
  const uid = await uidAutorizado(sesion);
  const snap = await firestoreAdmin()
    .collection(COLLECTIONS.preparedPayments)
    .where("ownerUid", "==", uid)
    .where("estado", "==", "listo")
    .limit(LIMITE_COBROS_RECIBIDOS)
    .get();
  return snap.docs.filter((d) => d.get("ownerUid") === uid && typeof d.get("chargeId") === "string").map((d) => d.get("chargeId") as string);
}
