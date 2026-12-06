import "server-only";

/**
 * "Pagar con wallet" (ADR-0008, T-44c): PayOut de Payku desde la wallet de la
 * propia pyme, SOLO en sandbox (o el mock del emulador), con firma humana.
 *
 * Flujo:
 * 1. `prepararPagoWalletDeSesion(ppId)`: sesión del dueño + reautenticación
 *    reciente; revalida TODAS las verificaciones (sección C, abajo) en una
 *    transacción de solo lectura sobre el pago (escribe solo el rate limit y la
 *    auditoría `wallet.preparar`) y emite la firma (JWS HS256, 5 minutos).
 * 2. `confirmarPagoWalletDeSesion(firma)`: verifica la firma (tiempo constante,
 *    vencimiento, uid de la sesión) y vuelve a exigir la reautenticación. En UNA
 *    transacción consume el `jti` (`idempotency/wallet-jti-{jti}`, `tx.create`),
 *    vuelve a correr la sección C, compara el hash del destino con la cuenta
 *    activa leída ahí mismo, crea `payouts/{ppId}` en `reservado` (`tx.create`:
 *    un solo intento por pago, `order` = ppId) y audita `wallet.firmar`. Fuera de
 *    la transacción descifra la cuenta justo antes de `crearPayout`; el
 *    resultado se aplica con `aplicarEstadoPayout` (tabla del servidor: nunca
 *    marca pagado). Sin reintentos automáticos.
 * 3. `reconsultarPagoWalletDeSesion(payoutId)`: `reconsultarPayout` (manda Payku,
 *    con el enfriamiento existente).
 *
 * Decisión "ocultar urlPago durante el payout": NO se agrega un estado
 * `en_payout` al pago preparado. El pago sigue `listo` (así su reserva del
 * mandato, `payouts/estados.ts` y `preparar.ts` siguen funcionando igual) y la
 * existencia de `payouts/{ppId}` en un estado distinto de `fallido` es la señal:
 * `pagos/consultas.ts` no muestra `urlPago` ni el botón de wallet, y
 * `pagos/preparar.ts` devuelve "omitido" (no re-prepara ni cancela). Si Payku
 * rechaza (`fallido`), el pago ya está `listo` sin tocar nada.
 *
 * Sección C (si una falla, se rechaza con su código y se audita):
 *  1. pago preparado `listo`, de la pyme, con su cobro y acuerdo intactos;
 *  2. mandato vigente con `firmaMandatoValida` y dentro del cupo;
 *  3. boleta que calza y no cambió (`receiptActualizadoEn`);
 *  4. sin retención ni alertas abiertas;
 *  5. segunda aprobación (si se exige y no está → `requiere_segunda_aprobacion`);
 *  6. cuenta activa del cobrador (`sin_cuenta_cobro`);
 *  7. `titularRutIndex` = `emisorRutIndex` de la boleta, falla cerrado si falta
 *     alguno (`titular_no_coincide`);
 *  8. señal de mula: reserva del número de cuenta ausente o de otro uid, o la
 *     cuenta activa en otro uid → rechazo neutro (`error`) auditado;
 *  9. topes: ≤ $300.000 por operación; tope diario por pyme; cuenta con menos de
 *     24 h desde `activadaEn` → `cuenta_en_espera`; primer payout a una cuenta
 *     sin `success` previo ≤ $100.000;
 * 10. (al confirmar) el monto firmado es el del pago preparado.
 *
 * Nunca se loguean ni auditan datos bancarios, la firma ni tokens: solo códigos.
 *
 * Resolución manual de un payout `incierto` o `reservado` (T-44d, sin código
 * nuevo). Nunca se reintenta el POST ni se crea otro payout para el mismo pago
 * (order = ppId, `tx.create`). Se resuelve reconsultando a Payku:
 * 1. "Actualizar estado" (`reconsultarPagoWalletDeSesion` → `reconsultarPayout`,
 *    `GET /api/payoutv3/{id}` con el identificador guardado). Un `reservado` sin
 *    identificador de más de 2 minutos pasa solo a `incierto`.
 * 2. Si Payku lo conoce, manda su estado: `success` deja el pago
 *    `pagado_por_usuario`; un rechazo lo deja `fallido` o bloqueado.
 * 3. Si Payku no lo conoce (sin identificador, o el panel del sandbox no tiene
 *    ese `order`), no salió plata: alguien del equipo lo verifica en el panel y
 *    lo pasa a `fallido` con `resolverPayoutFallidoManual` (payouts/estados.ts),
 *    que audita y bloquea el pago si su mandato ya no está vigente. Desde ahí
 *    sigue como cualquier `fallido`: vuelve el link de Payku y no se reintenta
 *    por wallet. Mientras tanto el payout sigue bloqueando el link (falla cerrado).
 */
import { createHmac } from "node:crypto";
import { inspect } from "node:util";
import type { Transaction } from "firebase-admin/firestore";
import { firmasIguales } from "@kuadrai/crypto";
import {
  AgreementSchema,
  ChargeSchema,
  COLLECTIONS,
  MandateSchema,
  PayoutSchema,
  PreparedPaymentSchema,
  ReceiptSchema,
  type Agreement,
  type AuditEvent,
  type Charge,
  type Mandate,
  type Payout,
  type PayoutAccount,
  type PreparedPayment,
  type Receipt,
} from "@kuadrai/shared";
import { ErrorPayout, MockPayoutAdapter, PayoutIncierto, type CrearPayoutInput, type PayoutProvider } from "@kuadrai/integrations/payku";
import { leerCabeza, registrarAuditoria, registrarEnTransaccion, type EntradaAuditoria } from "@/lib/audit/registrar";
import { reautenticacionReciente, requerirSesion } from "@/lib/auth/session";
import { pepperTokens } from "@/lib/crypto/sealer";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { hayRetencionActivaEnTransaccion } from "@/lib/data/alertas/consultas";
import { pagosDemoPermitidos } from "@/lib/data/cobros/politica";
import { ETIQUETAS_TIPO_CUENTA } from "@/lib/data/cuenta-cobro/esquemas";
import { consultaActivasPorCuenta, cuentaActivaDe, cuentasCobro, datosParaPayout, duenoReservaCuenta } from "@/lib/data/cuenta-cobro/servidor";
import { evaluarLimite, mensajeEspera, type ReglaLimite } from "@/lib/data/documentos/limite";
import { hoySantiago } from "@/lib/data/finanzas-abiertas/vigencia";
import { firmaMandatoValida } from "@/lib/data/mandatos/firma";
import { nombresDeUsuarios } from "@/lib/data/mandatos/consultas";
import { UMBRALES_PAGO, verificarMandato } from "@/lib/data/pagos/agentes";
import { aplicarEstadoPayout, reconsultarPayout } from "@/lib/data/payouts/estados";
import { ID_PAYOUT_DOC, urlNotifyPayout } from "@/lib/data/payouts/politica";
import { obtenerProveedorPayout } from "@/lib/data/payouts/proveedor";
import { derivarClaveWallet, destinoHash, emitirFirmaWallet, hashFirma, verificarFirmaWallet, type ClaimsFirmaWallet } from "./firma";
import {
  ESTADOS_PAGO_WALLET,
  MENSAJES_WALLET,
  type CodigoRechazoWallet,
  type EstadoPagoWallet,
  type ResultadoConfirmarWallet,
  type ResultadoPrepararWallet,
  type ResultadoReconsultarWallet,
  type VistaPagoWallet,
} from "./tipos";

export const RUTA_PAGOS_WALLET = "/pagos";

/** Máximo por payout (ADR-0008 §8; mismo valor que `MONTO_MAXIMO_PAYOUT_CLP` del adaptador). */
export const TOPE_OPERACION_WALLET = 300_000;
/** Máximo diario por pyme: suma de sus payouts de hoy (Santiago) que no quedaron `fallido`. */
export const TOPE_DIARIO_WALLET = 1_000_000;
/** Primer payout a una cuenta sin ningún `success` previo. */
export const TOPE_PRIMER_PAYOUT_WALLET = 100_000;
/** Enfriamiento de una cuenta recién activada (desde `activadaEn`). */
export const ESPERA_CUENTA_NUEVA_MS = 24 * 3_600_000;
/** Hasta cuándo se muestra el aviso "cuenta registrada hace poco". */
export const AVISO_CUENTA_NUEVA_MS = 7 * 24 * 3_600_000;

/** Payouts de HOY de la pyme que se leen para el tope diario: si hay más, falla cerrado. */
const LIMITE_PAYOUTS_PYME = 200;

/**
 * Primer milisegundo (epoch) del día civil de Santiago que contiene `ahora`.
 * Busca por bisección el menor instante cuya fecha en Santiago ya es la de hoy,
 * así respeta los cambios de hora (en septiembre la medianoche no existe y el
 * día parte a la 01:00) sin tabla de desfases. ~27 formateos de fecha.
 */
export function inicioDiaSantiagoMs(ahora: number): number {
  const hoy = hoySantiago(new Date(ahora));
  const [a, m, d] = hoy.split("-").map(Number) as [number, number, number];
  // 14 h antes de la medianoche UTC de esa fecha: en Santiago todavía es el día anterior.
  let antes = Date.UTC(a, m - 1, d) - 14 * 3_600_000;
  let desde = ahora;
  while (desde - antes > 1) {
    const medio = Math.floor((antes + desde) / 2);
    if (hoySantiago(new Date(medio)) < hoy) antes = medio;
    else desde = medio;
  }
  return desde;
}
const LIMITE_ALERTAS = 5;
const LIMITE_PREPARAR: ReglaLimite = { max: 20, ventanaMs: 10 * 60_000 };
const LIMITE_CONFIRMAR: ReglaLimite = { max: 10, ventanaMs: 10 * 60_000 };
const ASUNTO_PAYOUT = "Pago de honorarios con kuadrAI";

const ESTADOS_COBRO_POR_PAGAR: ReadonlySet<Charge["estado"]> = new Set(["enviado", "pendiente"]);

/**
 * Enfriamiento de la cuenta nueva. Solo en modo demo del emulador
 * (`pagosDemoPermitidos`: emulador, fuera de la plataforma y de producción) se
 * puede bajar con `KUADRAI_WALLET_ESPERA_CUENTA_MS` para la demo. En la
 * plataforma la variable se ignora.
 */
export function esperaCuentaNuevaMs(env: Readonly<Record<string, string | undefined>> = process.env): number {
  const crudo = env.KUADRAI_WALLET_ESPERA_CUENTA_MS;
  if (crudo === undefined || !/^\d{1,9}$/.test(crudo) || !pagosDemoPermitidos(env)) return ESPERA_CUENTA_NUEVA_MS;
  return Math.min(Number(crudo), ESPERA_CUENTA_NUEVA_MS);
}

const MENSAJE = {
  pagoNoDisponible: MENSAJES_WALLET.pago_no_disponible,
  cobroCambio: "El cobro cambió desde la última revisión. Revisa el pago de nuevo.",
  mandato: "El mandato que cubre este pago ya no está vigente o no alcanza. Revísalo de nuevo.",
  boleta: "La boleta cambió o ya no calza con el cobro. Revisa el pago de nuevo.",
  riesgo: "Tienes una alerta de riesgo o una retención activa: revísala antes de pagar.",
  payoutFallido: "Payku ya rechazó un pago con wallet para este cobro. Puedes pagarlo con el link de Payku.",
  primerPayout: "Es el primer pago a esta cuenta: por seguridad, el máximo es $100.000.",
  montoDistinto: "El monto cambió desde que revisaste el pago. Revísalo de nuevo.",
} as const;

// ------------------------------------------------------------------ Tipos internos

interface ContextoPago {
  pp: PreparedPayment;
  cobro: Charge;
  acuerdo: Agreement;
  mandato: Mandate;
  boleta: Receipt;
  cuenta: PayoutAccount;
  cuentaNueva: boolean;
  destino: string;
}

interface Rechazo {
  ok: false;
  codigo: CodigoRechazoWallet;
  mensaje: string;
  /** Código para la auditoría (sin datos personales). */
  motivo: string;
  /** Si la cuenta cambió: lo necesario para devolver el pago a revisión. */
  cambio?: { pp: PreparedPayment; mandato: Mandate };
}

type Evaluacion = { ok: true; ctx: ContextoPago } | Rechazo;

const rechazo = (codigo: CodigoRechazoWallet, motivo: string, mensaje: string = MENSAJES_WALLET[codigo]): Rechazo => ({ ok: false, codigo, mensaje, motivo });

const actorUsuario = (uid: string): AuditEvent["actor"] => ({ tipo: "usuario", id: uid });
const nombreError = (e: unknown) => (e instanceof Error ? e.name : "desconocido");
const montoEsperado = (r: Receipt) => (r.conRetencion ? r.liquido : r.bruto);
const esYaExiste = (e: unknown) => {
  const x = e as { code?: unknown; message?: unknown } | null;
  return x?.code === 6 || x?.code === "already-exists" || (typeof x?.message === "string" && x.message.includes("ALREADY_EXISTS"));
};

function parsear<T>(esquema: { safeParse(d: unknown): { success: true; data: T } | { success: false } }, snap: { exists: boolean; id: string; data(): unknown }): T | null {
  if (!snap.exists) return null;
  const r = esquema.safeParse({ ...(snap.data() as object), id: snap.id });
  return r.success ? r.data : null;
}

// ------------------------------------------------------------------ Sección C

/**
 * Corre la sección C dentro de la transacción (SOLO lecturas). Con
 * `destinoFirmado`, un destino distinto devuelve `cuenta_cambio` apenas se lee
 * la cuenta activa (antes de los topes de la cuenta nueva).
 */
async function evaluarEnTransaccion(tx: Transaction, uid: string, ppId: string, ahora: number, destinoFirmado?: string): Promise<Evaluacion> {
  const db = firestoreAdmin();
  const col = (c: string) => db.collection(c);
  const hoy = hoySantiago(new Date(ahora));

  // ---- 1. Pago preparado de la pyme, sin payout previo, `listo`, con su cobro y acuerdo intactos.
  const pp = parsear(PreparedPaymentSchema, await tx.get(col(COLLECTIONS.preparedPayments).doc(ppId)));
  if (!pp || pp.ownerUid !== uid || pp.id !== ppId) return rechazo("pago_no_disponible", "pp_no_encontrado");
  const payoutSnap = await tx.get(col(COLLECTIONS.payouts).doc(ppId));
  if (payoutSnap.exists) {
    // Un payout por pago (order = ppId): uno fallido tampoco se reintenta por wallet.
    return payoutSnap.get("estado") === "fallido" ? rechazo("pago_no_disponible", "payout_previo_fallido", MENSAJE.payoutFallido) : rechazo("en_curso", "payout_existente");
  }
  if (pp.estado !== "listo") return rechazo("pago_no_disponible", `pp_estado_${pp.estado}`);
  const v = pp.verificaciones;
  if (!v.serviciosConfirmados || !v.documentoCalza || !v.riesgoOk || !v.dentroDeMandato) return rechazo("pago_no_disponible", "pp_verificaciones");

  const cobro = parsear(ChargeSchema, await tx.get(col(COLLECTIONS.charges).doc(pp.chargeId)));
  if (!cobro || cobro.ownerUid !== pp.cobradorId || cobro.origen.tipo !== "acuerdo" || !ESTADOS_COBRO_POR_PAGAR.has(cobro.estado)) {
    return rechazo("pago_no_disponible", "cobro_no_disponible");
  }
  if (cobro.monto !== pp.monto || cobro.actualizadoEn > pp.actualizadoEn) return rechazo("pago_no_disponible", "cobro_cambio", MENSAJE.cobroCambio);
  const acuerdo = parsear(AgreementSchema, await tx.get(col(COLLECTIONS.agreements).doc(cobro.origen.id)));
  if (!acuerdo || acuerdo.clienteUid !== uid || acuerdo.freelancerUid !== pp.cobradorId || acuerdo.ownerUid !== acuerdo.freelancerUid || pp.cobradorId === uid) {
    return rechazo("pago_no_disponible", "acuerdo_no_valido");
  }

  // ---- 2. Mandato vigente, con firma válida y dentro del cupo (su reserva ya incluye este pago).
  const mandato = pp.mandateId ? parsear(MandateSchema, await tx.get(col(COLLECTIONS.mandates).doc(pp.mandateId))) : null;
  if (!mandato || mandato.ownerUid !== uid || mandato.estado !== "vigente" || mandato.vigenteHasta < hoy || !firmaMandatoValida(uid, mandato)) {
    return rechazo("pago_no_disponible", "mandato_no_valido", MENSAJE.mandato);
  }
  const verificacion = verificarMandato(
    { ...mandato, usadoTotal: Math.max(0, mandato.usadoTotal - pp.monto) },
    { tipo: "aceptar_cobro", contraparteId: pp.cobradorId, monto: pp.monto, fecha: hoy },
  );
  if (!verificacion.ok) return rechazo("pago_no_disponible", "mandato_fuera_de_cupo", MENSAJE.mandato);

  // ---- 3. Boleta del acuerdo que calza y no cambió.
  const boleta = pp.receiptId ? parsear(ReceiptSchema, await tx.get(col(COLLECTIONS.receipts).doc(pp.receiptId))) : null;
  if (
    !boleta ||
    boleta.ownerUid !== pp.cobradorId ||
    boleta.agreementId !== acuerdo.id ||
    boleta.cruce?.estado !== "calza" ||
    boleta.actualizadoEn !== pp.receiptActualizadoEn ||
    montoEsperado(boleta) !== pp.monto
  ) {
    return rechazo("pago_no_disponible", "boleta_no_calza", MENSAJE.boleta);
  }

  // ---- 4. Sin retención interna ni alertas abiertas (una ilegible igual cuenta).
  const retencion = await hayRetencionActivaEnTransaccion(tx, uid);
  const abiertas = await tx.get(col(COLLECTIONS.alerts).where("ownerUid", "==", uid).where("estado", "==", "abierta").limit(LIMITE_ALERTAS));
  if (retencion) return rechazo("pago_no_disponible", "retencion_activa", MENSAJE.riesgo);
  if (!abiertas.empty) return rechazo("pago_no_disponible", "alerta_abierta", MENSAJE.riesgo);

  // ---- 5. Segunda aprobación.
  if (v.segundaAprobacion === "pendiente" || (pp.monto > UMBRALES_PAGO.segundaAprobacion && v.segundaAprobacion !== "aprobada")) {
    return rechazo("requiere_segunda_aprobacion", "segunda_aprobacion_pendiente");
  }

  // ---- 6. Cuenta activa del cobrador (falla cerrado si es inconsistente).
  let cuenta: PayoutAccount | null;
  try {
    cuenta = await cuentaActivaDe(tx, pp.cobradorId);
  } catch (e) {
    return rechazo("error", `cuenta_inconsistente:${nombreError(e)}`);
  }
  if (!cuenta) return rechazo("sin_cuenta_cobro", "sin_cuenta_cobro");
  const destino = destinoHash(cuenta.id, cuenta.cuentaIndex, cuenta.titularRutIndex);
  if (destinoFirmado !== undefined && !firmasIguales(destino, destinoFirmado)) {
    return { ...rechazo("cuenta_cambio", "cuenta_cambio"), cambio: { pp, mandato } };
  }

  // ---- 7. Titular de la cuenta = emisor de la boleta (sin excepciones).
  if (!boleta.emisorRutIndex || !cuenta.titularRutIndex || !firmasIguales(boleta.emisorRutIndex, cuenta.titularRutIndex)) {
    return rechazo("titular_no_coincide", boleta.emisorRutIndex ? "titular_distinto" : "boleta_sin_emisor");
  }

  // ---- 8. Señal de cuenta mula: la reserva del número debe ser del cobrador y nadie más la tiene activa.
  const dueno = await duenoReservaCuenta(tx, cuenta.cuentaIndex);
  const compartida = await tx.get(consultaActivasPorCuenta(cuenta.cuentaIndex));
  if (dueno !== pp.cobradorId) return rechazo("error", dueno === null ? "mula_sin_reserva" : "mula_reserva_otro_uid");
  if (compartida.docs.some((d) => d.get("ownerUid") !== pp.cobradorId)) return rechazo("error", "mula_cuenta_compartida");

  // ---- 9. Topes.
  const exitos = await tx.get(col(COLLECTIONS.payouts).where("payoutAccountId", "==", cuenta.id).where("estado", "==", "success").limit(1));
  // Solo los de hoy en Santiago (índice payouts ownerUid ASC + creadoEn DESC): una pyme con
  // muchos payouts viejos ya no queda bloqueada. Si llega al límite, falla cerrado igual.
  const payoutsPyme = await tx.get(
    col(COLLECTIONS.payouts)
      .where("ownerUid", "==", uid)
      .where("creadoEn", ">=", inicioDiaSantiagoMs(ahora))
      .orderBy("creadoEn", "desc")
      .limit(LIMITE_PAYOUTS_PYME),
  );

  if (pp.monto > TOPE_OPERACION_WALLET) return rechazo("tope_operacion", "tope_operacion");

  // Tope diario: lista truncada o con montos ilegibles → no sabemos cuánto va → falla cerrado.
  let acumulado = 0;
  let ilegible = payoutsPyme.size >= LIMITE_PAYOUTS_PYME;
  for (const d of payoutsPyme.docs) {
    if (d.id === ppId) continue;
    const estado = d.get("estado");
    const monto = d.get("monto");
    const creadoEn = d.get("creadoEn");
    if (estado === "fallido") continue;
    // T-48: un monto ≤ 0 "devolvería" cupo, y un `creadoEn` Infinity rompe la fecha: todo eso
    // es ilegible, no se suma ni se ignora. (Un `creadoEn` NaN, no numérico o anterior a hoy no
    // entra en el rango de la consulta: solo el servidor escribe payouts, siempre con `Date.now()`.)
    if (typeof monto !== "number" || !Number.isSafeInteger(monto) || monto <= 0 || typeof creadoEn !== "number" || !Number.isSafeInteger(creadoEn) || creadoEn <= 0) {
      ilegible = true;
      continue;
    }
    if (hoySantiago(new Date(creadoEn)) === hoy) acumulado += monto;
  }
  if (ilegible || acumulado + pp.monto > TOPE_DIARIO_WALLET) return rechazo("tope_diario", ilegible ? "tope_diario_sin_lectura" : "tope_diario");

  const activadaEn = cuenta.activadaEn;
  if (activadaEn === undefined || activadaEn > ahora || ahora - activadaEn < esperaCuentaNuevaMs()) return rechazo("cuenta_en_espera", "cuenta_en_espera");

  const sinExitoPrevio = exitos.empty;
  if (sinExitoPrevio && pp.monto > TOPE_PRIMER_PAYOUT_WALLET) return rechazo("tope_operacion", "tope_primer_payout", MENSAJE.primerPayout);

  return {
    ok: true,
    ctx: { pp, cobro, acuerdo, mandato, boleta, cuenta, destino, cuentaNueva: sinExitoPrevio || ahora - activadaEn < AVISO_CUENTA_NUEVA_MS },
  };
}

function eventoWallet(uid: string, accion: string, id: string, resultado: AuditEvent["resultado"], motivo: string, coleccion: string = COLLECTIONS.payouts, mandateId?: string): EntradaAuditoria {
  return {
    ownerUid: uid,
    actor: actorUsuario(uid),
    accion,
    recurso: { coleccion, id },
    resultado,
    motivo,
    ...(mandateId ? { mandateId } : {}),
  };
}

const respuesta = (r: Rechazo) => ({ ok: false as const, codigo: r.codigo, mensaje: r.mensaje });

// ------------------------------------------------------------------ Preparar

export async function prepararPagoWalletDeSesion(preparedPaymentId: unknown): Promise<ResultadoPrepararWallet> {
  const sesion = await requerirSesion(RUTA_PAGOS_WALLET);
  const { uid } = sesion;
  if (!reautenticacionReciente(sesion)) return { ok: false, codigo: "requiere_reautenticacion", mensaje: MENSAJES_WALLET.requiere_reautenticacion };
  if (typeof preparedPaymentId !== "string" || !ID_PAYOUT_DOC.test(preparedPaymentId)) {
    return { ok: false, codigo: "pago_no_disponible", mensaje: MENSAJES_WALLET.pago_no_disponible };
  }
  const ppId = preparedPaymentId;

  try {
    const db = firestoreAdmin();
    const evaluacion = await db.runTransaction(async (tx): Promise<Evaluacion | { ok: false; espera: number }> => {
      const ahora = Date.now();
      const limiteRef = db.collection(COLLECTIONS.rateLimits).doc(uid);
      const limite = evaluarLimite((await tx.get(limiteRef)).get("walletPreparar"), ahora, LIMITE_PREPARAR);
      if (!limite.permitido) return { ok: false, espera: limite.reintentarEnMs };
      const ev = await evaluarEnTransaccion(tx, uid, ppId, ahora);
      const cabeza = await leerCabeza(tx, uid);

      // ---- Escrituras: solo el límite y la auditoría (el pago no cambia).
      tx.set(limiteRef, { walletPreparar: limite.siguiente }, { merge: true });
      registrarEnTransaccion(
        tx,
        ev.ok
          ? eventoWallet(uid, "wallet.preparar", ppId, "ok", `cuentaNueva=${+ev.ctx.cuentaNueva}`, COLLECTIONS.preparedPayments, ev.ctx.pp.mandateId)
          : eventoWallet(uid, "wallet.preparar", ppId, "rechazado", ev.motivo, COLLECTIONS.preparedPayments),
        cabeza,
      );
      return ev;
    });
    if ("espera" in evaluacion) return { ok: false, codigo: "error", mensaje: mensajeEspera(evaluacion.espera) };
    if (!evaluacion.ok) return respuesta(evaluacion);

    const { ctx } = evaluacion;
    const { firma, expiraEn } = emitirFirmaWallet(
      derivarClaveWallet(pepperTokens()),
      { uid, ppId, monto: ctx.pp.monto, destinoHash: ctx.destino },
      Date.now(),
    );
    const nombres = await nombresDeUsuarios([ctx.pp.cobradorId]);
    return {
      ok: true,
      resumen: {
        preparedPaymentId: ppId,
        monto: ctx.pp.monto,
        cobradorNombre: nombres.get(ctx.pp.cobradorId) ?? "tu prestador",
        bancoNombre: ctx.cuenta.bancoNombre,
        ultimos4: ctx.cuenta.ultimos4,
        tipoEtiqueta: ETIQUETAS_TIPO_CUENTA[ctx.cuenta.tipoCuenta].corta,
        cuentaNueva: ctx.cuentaNueva,
        firma,
        expiraEn,
      },
    };
  } catch (e) {
    console.error("wallet: fallo al preparar", nombreError(e));
    return { ok: false, codigo: "error", mensaje: MENSAJES_WALLET.error };
  }
}

// ------------------------------------------------------------------ Confirmar

type ResultadoReserva = { ok: true; ctx: ContextoPago } | Rechazo | { ok: false; espera: number };

/** Transacción de la firma: consume el jti, revalida C, compara el destino y reserva el payout. */
async function reservarPayout(uid: string, claims: ClaimsFirmaWallet, firma: string): Promise<ResultadoReserva> {
  const db = firestoreAdmin();
  const ppId = claims.ppId;
  return db.runTransaction(async (tx): Promise<ResultadoReserva> => {
    const ahora = Date.now();
    // ---- Lecturas.
    const limiteRef = db.collection(COLLECTIONS.rateLimits).doc(uid);
    const limite = evaluarLimite((await tx.get(limiteRef)).get("walletConfirmar"), ahora, LIMITE_CONFIRMAR);
    if (!limite.permitido) return { ok: false, espera: limite.reintentarEnMs };
    const jtiRef = db.collection(COLLECTIONS.idempotency).doc(`wallet-jti-${claims.jti}`);
    const jtiSnap = await tx.get(jtiRef);
    const ev = jtiSnap.exists ? null : await evaluarEnTransaccion(tx, uid, ppId, ahora, claims.dh);
    const cabeza = await leerCabeza(tx, uid);
    const auditar = (resultado: AuditEvent["resultado"], motivo: string, mandateId?: string) =>
      registrarEnTransaccion(tx, eventoWallet(uid, "wallet.firmar", ppId, resultado, motivo, COLLECTIONS.payouts, mandateId), cabeza);

    // ---- Escrituras.
    tx.set(limiteRef, { walletConfirmar: limite.siguiente }, { merge: true });
    if (!ev) {
      auditar("rechazado", "firma_reusada");
      return rechazo("firma_vencida", "firma_reusada");
    }
    // Un solo uso: el jti se consume aunque la firma termine rechazada.
    tx.create(jtiRef, { id: jtiRef.id, ownerUid: uid, tipo: "wallet-jti", preparedPaymentId: ppId, creadoEn: ahora, actualizadoEn: ahora, expiraEn: claims.exp * 1000 });

    if (!ev.ok) {
      if (ev.codigo === "cuenta_cambio" && ev.cambio) {
        // La cuenta cambió entre preparar y confirmar: el pago vuelve a revisión y libera su reserva.
        const { pp, mandato } = ev.cambio;
        tx.set(
          db.collection(COLLECTIONS.preparedPayments).doc(pp.id),
          PreparedPaymentSchema.parse({
            ...pp,
            estado: "bloqueado",
            motivosBloqueo: ["La cuenta de destino cambió: revisa y aprueba el pago de nuevo."],
            actualizadoEn: ahora,
          } satisfies PreparedPayment),
        );
        tx.update(db.collection(COLLECTIONS.mandates).doc(mandato.id), { usadoTotal: Math.max(0, mandato.usadoTotal - pp.monto), actualizadoEn: ahora });
        auditar("rechazado", "cuenta_cambio;pp=listo->bloqueado;reservaLiberada=1", mandato.id);
        return ev;
      }
      auditar("rechazado", ev.motivo);
      return ev;
    }
    const { ctx } = ev;
    if (claims.monto !== ctx.pp.monto) {
      auditar("rechazado", "monto_distinto");
      return rechazo("pago_no_disponible", "monto_distinto", MENSAJE.montoDistinto);
    }

    // `create`: si otra confirmación ya lo creó, esta transacción falla entera (→ en_curso).
    const payout: Payout = PayoutSchema.parse({
      id: ppId,
      ownerUid: uid,
      creadoEn: ahora,
      actualizadoEn: ahora,
      preparedPaymentId: ppId,
      chargeId: ctx.pp.chargeId,
      cobradorId: ctx.pp.cobradorId,
      payoutAccountId: ctx.cuenta.id,
      monto: ctx.pp.monto,
      estado: "reservado",
      firmaHash: hashFirma(firma),
    } satisfies Payout);
    tx.create(db.collection(COLLECTIONS.payouts).doc(ppId), payout);
    auditar("ok", `payout=reservado;cuentaNueva=${+ctx.cuentaNueva}`, ctx.pp.mandateId);
    return ev;
  });
}

/**
 * Correo que va a Payku (T-44d): SIEMPRE sintético y estable por uid,
 * `pyme-<16 hex>@demo.kuadrai.test`, nunca el correo de Auth (dato personal
 * que Payku no necesita). El hash es un HMAC con una subclave del pepper de
 * tokens: desde el correo no se puede volver al uid.
 */
export function emailSinteticoPayku(uid: string, pepper: string): string {
  const clave = createHmac("sha256", pepper).update("subclave:wallet-email:v1").digest();
  return `pyme-${createHmac("sha256", clave).update(uid).digest("hex").slice(0, 16)}@demo.kuadrai.test`;
}

async function auditarSuelto(entrada: EntradaAuditoria): Promise<boolean> {
  try {
    await registrarAuditoria(entrada);
    return true;
  } catch (e) {
    console.error("wallet: fallo al auditar", nombreError(e));
    return false;
  }
}

/** Aplica el estado del flujo de creación; si Firestore falla, el `reservado` vencido pasa a `incierto` al reconsultar. */
async function aplicarSeguro(
  uid: string,
  ppId: string,
  estado: "pending" | "fallido" | "incierto",
  motivo: string,
  emitido?: { identificadorPayout: string; proveedor: PayoutProvider["nombre"] },
): Promise<EstadoPagoWallet> {
  try {
    const r = await aplicarEstadoPayout(ppId, estado, motivo, { actor: actorUsuario(uid), origen: "crear", ...(emitido ?? {}) });
    if (r.resultado === "aplicado" || r.resultado === "sin_cambios" || r.resultado === "transicion_invalida") return r.estado;
    return r.resultado === "requiere_reconsulta" ? r.estado : "incierto";
  } catch (e) {
    console.error("wallet: fallo al guardar el estado del payout", nombreError(e));
    return estado === "fallido" ? "reservado" : "incierto";
  }
}

const ENTRADA_REDACTADA = "[entrada de payout redactada]";

/** `JSON.stringify` y `inspect`/`console.log` del objeto muestran un texto fijo (no enumerables: no viajan en un spread). */
function redactar<T extends object>(obj: T): T {
  Object.defineProperties(obj, {
    toJSON: { value: () => ENTRADA_REDACTADA, enumerable: false },
    [inspect.custom]: { value: () => ENTRADA_REDACTADA, enumerable: false },
  });
  return obj;
}

/** Fuera de la transacción: descifra justo antes del POST y aplica el resultado. Sin reintentos. */
async function enviarPayout(uid: string, ctx: ContextoPago): Promise<EstadoPagoWallet> {
  const ppId = ctx.pp.id;
  const recursoOk = (resultado: AuditEvent["resultado"], motivo: string) => eventoWallet(uid, "wallet.enviar", ppId, resultado, motivo, COLLECTIONS.payouts, ctx.pp.mandateId);

  // ---- Antes del POST: cualquier falla aquí garantiza que no salió plata → fallido.
  let entrada: CrearPayoutInput;
  let proveedor: PayoutProvider;
  try {
    proveedor = obtenerProveedorPayout();
    const urlNotify = urlNotifyPayout(process.env.KUADRAI_ORIGEN_APP, pepperTokens(), ppId);
    const email = emailSinteticoPayku(uid, pepperTokens());
    if (!(await auditarSuelto(recursoOk("ok", `estado=enviando;proveedor=${proveedor.nombre};notify=${urlNotify ? 1 : 0}`)))) throw new Error("auditoria");
    const datos = await datosParaPayout(ctx.cuenta);
    // Se pasa `datos` SIN copiar: conserva su `toJSON` e `inspect.custom` no
    // enumerables (un spread los perdería). El adaptador lee campo por campo.
    // `entrada` también se redacta: si alguien la loguea o la serializa entera,
    // no sale la cuenta.
    entrada = redactar({ order: ppId, monto: ctx.pp.monto, email, subject: ASUNTO_PAYOUT, cuenta: datos, urlNotify });
  } catch (e) {
    const codigo = e instanceof ErrorPayout ? e.codigo : "preparacion";
    const estado = await aplicarSeguro(uid, ppId, "fallido", `wallet_${codigo}`);
    await auditarSuelto(recursoOk("error", `resultado=fallido;codigo=${codigo}`));
    return estado;
  }

  // ---- POST a Payku (sandbox) o al mock. Una sola llamada.
  try {
    const creado = await proveedor.crearPayout(entrada);
    const estado = await aplicarSeguro(uid, ppId, "pending", "payku_creado", { identificadorPayout: creado.identificadorPayout, proveedor: proveedor.nombre });
    await auditarSuelto(recursoOk("ok", `resultado=${estado}`));
    return estado;
  } catch (e) {
    // Incierto: timeout, red, respuesta ilegible, order duplicada o un error desconocido.
    const incierto = e instanceof PayoutIncierto || !(e instanceof ErrorPayout) || e.codigo === "duplicado" || e.codigo === "incierto";
    if (incierto) {
      const estado = await aplicarSeguro(uid, ppId, "incierto", "post_incierto");
      await auditarSuelto(recursoOk("error", `resultado=incierto;codigo=${e instanceof ErrorPayout ? e.codigo : "desconocido"}`));
      return estado;
    }
    const estado = await aplicarSeguro(uid, ppId, "fallido", `payku_${e.codigo}`);
    await auditarSuelto(recursoOk("rechazado", `resultado=fallido;codigo=${e.codigo}`));
    return estado;
  }
}

/**
 * Firma inválida (T-44d): consume el mismo cupo `walletConfirmar` que una firma
 * válida y se audita en esa transacción. Sobre el límite no audita ni escribe
 * (así no se puede inflar la auditoría a fuerza de firmas basura) y devuelve
 * cuánto esperar. Si Firestore falla, responde igual que una firma inválida.
 */
async function rechazarFirmaInvalida(uid: string, motivo: string): Promise<number | null> {
  try {
    const db = firestoreAdmin();
    return await db.runTransaction(async (tx): Promise<number | null> => {
      const ahora = Date.now();
      const limiteRef = db.collection(COLLECTIONS.rateLimits).doc(uid);
      const limite = evaluarLimite((await tx.get(limiteRef)).get("walletConfirmar"), ahora, LIMITE_CONFIRMAR);
      if (!limite.permitido) return limite.reintentarEnMs;
      const cabeza = await leerCabeza(tx, uid);
      tx.set(limiteRef, { walletConfirmar: limite.siguiente }, { merge: true });
      registrarEnTransaccion(tx, eventoWallet(uid, "wallet.firmar", "firma-invalida", "rechazado", `firma_${motivo}`), cabeza);
      return null;
    });
  } catch (e) {
    console.error("wallet: fallo al registrar una firma inválida", nombreError(e));
    return null;
  }
}

export async function confirmarPagoWalletDeSesion(firma: unknown): Promise<ResultadoConfirmarWallet> {
  const sesion = await requerirSesion(RUTA_PAGOS_WALLET);
  const { uid } = sesion;
  if (!reautenticacionReciente(sesion)) return { ok: false, codigo: "requiere_reautenticacion", mensaje: MENSAJES_WALLET.requiere_reautenticacion };

  let clave: string;
  try {
    clave = derivarClaveWallet(pepperTokens());
  } catch (e) {
    console.error("wallet: clave de firma no disponible", nombreError(e));
    return { ok: false, codigo: "error", mensaje: MENSAJES_WALLET.error };
  }
  const verificacion = verificarFirmaWallet(clave, firma, uid, Date.now());
  if (!verificacion.ok) {
    const espera = await rechazarFirmaInvalida(uid, verificacion.motivo);
    if (espera !== null) return { ok: false, codigo: "error", mensaje: mensajeEspera(espera) };
    return { ok: false, codigo: "firma_vencida", mensaje: MENSAJES_WALLET.firma_vencida };
  }
  const { claims } = verificacion;

  let reserva: ResultadoReserva;
  try {
    reserva = await reservarPayout(uid, claims, firma as string);
  } catch (e) {
    if (esYaExiste(e)) return { ok: false, codigo: "en_curso", mensaje: MENSAJES_WALLET.en_curso };
    console.error("wallet: fallo al reservar el payout", nombreError(e));
    return { ok: false, codigo: "error", mensaje: MENSAJES_WALLET.error };
  }
  if ("espera" in reserva) return { ok: false, codigo: "error", mensaje: mensajeEspera(reserva.espera) };
  if (!reserva.ok) return respuesta(reserva);

  const estado = await enviarPayout(uid, reserva.ctx);
  return { ok: true, payoutId: claims.ppId, estado, mensaje: ESTADOS_PAGO_WALLET[estado].detalle };
}

// ------------------------------------------------------------------ Vista y reconsulta

async function leerVista(uid: string, payoutId: string): Promise<VistaPagoWallet | null> {
  if (!ID_PAYOUT_DOC.test(payoutId)) return null;
  const db = firestoreAdmin();
  const payout = parsear(PayoutSchema, await db.collection(COLLECTIONS.payouts).doc(payoutId).get());
  if (!payout || payout.ownerUid !== uid) return null;
  const cuentaSnap = await cuentasCobro().doc(payout.payoutAccountId).get();
  const banco = cuentaSnap.exists ? cuentaSnap.get("bancoNombre") : undefined;
  const ultimos4 = cuentaSnap.exists ? cuentaSnap.get("ultimos4") : undefined;
  return {
    payoutId: payout.id,
    preparedPaymentId: payout.preparedPaymentId,
    monto: payout.monto,
    estado: payout.estado,
    // Solo banco y últimos 4: nunca se descifra nada para la vista.
    bancoNombre: typeof banco === "string" ? banco : "Banco",
    ultimos4: typeof ultimos4 === "string" && /^\d{4}$/.test(ultimos4) ? ultimos4 : "····",
    creadoEn: payout.creadoEn,
    actualizadoEn: payout.actualizadoEn,
  };
}

/** Estado del pago con wallet de un pago preparado de la sesión (`null` si no hay o es ajeno). */
export async function vistaPagoWallet(preparedPaymentId: string): Promise<VistaPagoWallet | null> {
  const { uid } = await requerirSesion(RUTA_PAGOS_WALLET);
  return leerVista(uid, preparedPaymentId);
}

export async function reconsultarPagoWalletDeSesion(payoutId: unknown): Promise<ResultadoReconsultarWallet> {
  const { uid } = await requerirSesion(RUTA_PAGOS_WALLET);
  const NO_ENCONTRADO = { ok: false as const, codigo: "no_encontrado" as const, mensaje: "No encontramos ese pago." };
  if (typeof payoutId !== "string" || !ID_PAYOUT_DOC.test(payoutId)) return NO_ENCONTRADO;
  try {
    const antes = await leerVista(uid, payoutId);
    if (!antes) return NO_ENCONTRADO;
    if (ESTADOS_PAGO_WALLET[antes.estado].final) return { ok: true, vista: antes, mensaje: ESTADOS_PAGO_WALLET[antes.estado].detalle };

    const proveedor = obtenerProveedorPayout();
    // Solo demo: tras reiniciar el servidor el mock olvida sus payouts. Se re-registra
    // únicamente uno que Payku (mock) ya aceptó (tiene identificador): nunca uno sin POST.
    const guardado = parsear(PayoutSchema, await firestoreAdmin().collection(COLLECTIONS.payouts).doc(payoutId).get());
    if (proveedor instanceof MockPayoutAdapter && guardado?.identificadorPayout && guardado.provider !== "payku") proveedor.registrarExistente({ order: payoutId, monto: guardado.monto });

    const r = await reconsultarPayout(payoutId, { proveedor, actor: actorUsuario(uid), origen: "usuario" });
    if (r.tipo === "no_encontrado") return NO_ENCONTRADO;
    if (r.tipo === "enfriamiento") return { ok: false, codigo: "en_espera", mensaje: "Espera unos segundos antes de volver a consultar." };
    if (r.tipo === "consulta_fallida") return { ok: false, codigo: "error", mensaje: "No pudimos consultar a Payku. Inténtalo de nuevo en un momento." };
    const vista = await leerVista(uid, payoutId);
    if (!vista) return NO_ENCONTRADO;
    const mensaje =
      r.tipo === "sin_identificador"
        ? "Todavía no tenemos respuesta de Payku. Vuelve a consultar en un momento."
        : r.tipo === "verificacion_fallida"
          ? "La respuesta de Payku no calzó con el pago. No lo marcamos como pagado: vuelve a consultar."
          : ESTADOS_PAGO_WALLET[vista.estado].detalle;
    return { ok: true, vista, mensaje };
  } catch (e) {
    console.error("wallet: fallo al reconsultar", nombreError(e));
    return { ok: false, codigo: "error", mensaje: MENSAJES_WALLET.error };
  }
}
