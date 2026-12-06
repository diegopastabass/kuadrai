/**
 * Conciliación de un cobro tras una notificación (webhook de Payku, "Actualizar
 * estado" o "Simular pago (demo)"). Lógica pura con dependencias inyectadas: la
 * implementación con Firestore vive en `repositorio.ts`; tests en `conciliacion.test.ts`.
 *
 * Reglas (AGENTS.md, regla de dinero 3; docs/payku.md §5):
 * - El cobro se identifica por `cobroId` (en el webhook viene firmado en la URL:
 *   `c` + `t`). El cuerpo NO es confiable: su `status` nunca se usa; solo su
 *   `verification_key` se compara con la del proveedor.
 * - Siempre se reconsulta al proveedor con el `providerId` GUARDADO, con
 *   enfriamiento por cobro (30 s el webhook, 10 s "Actualizar estado") y un
 *   backoff de 10 s por intento, aunque haya fallado.
 *   `ultimaConsultaEn` solo avanza si la consulta resultó. Si una notificación
 *   cae en enfriamiento con el pago aún en curso, queda `reconsultaPendiente`
 *   para que el usuario la dispare con "Actualizar estado" (nada se pierde).
 * - "pagado" solo si `verificarPago` calza referencia, moneda, monto y estado.
 * - `pagado` se reconsulta y pasa a `reembolsado` si Payku lo reembolsó.
 *   `conciliado` nunca cambia: un reembolso posterior solo deja una alerta.
 * - Errores, rechazos y alertas se auditan solo cuando cambia el motivo.
 * - Pago doble (T-44c, payments-risk): si el cobro quedó pagado por un PayOut
 *   (`ultimoMotivo === "pagado_por_payout"`) y Payku confirma además el PayIn,
 *   se audita `posible_pago_doble` y se piden alertas VISIBLES que proponen el
 *   reembolso (`alertaPagoDoble`). El reembolso nunca se ejecuta.
 *   T-44d: `aplicar` crea esas alertas en la MISMA transacción que escribe
 *   `posible_pago_doble` (lee `alerts/pd-…` antes de escribir), así no se
 *   pierden si el proceso cae entre medio. Además, mientras el cobro siga en
 *   `posible_pago_doble` y Payku lo confirme, la decisión vuelve a pedir las
 *   alertas (sin re-auditar): si alguna falta (p. ej. de antes de T-44d), se crea.
 */
import {
  mapearEstadoProveedor,
  verificarPago,
  type AuditEvent,
  type Charge,
  type EstadoCobroProveedor,
} from "@kuadrai/shared";
import { BACKOFF_INTENTO_MS, ENFRIAMIENTO_CONSULTA_MS } from "./politica";

export type EstadoCobro = Charge["estado"];

export interface CobroParaConciliar {
  id: string;
  ownerUid: string;
  referencia: string;
  monto: number;
  provider?: Charge["provider"] | undefined;
  providerId?: string | undefined;
  estado: EstadoCobro;
  /** Última reconsulta EXITOSA al proveedor (ms). */
  ultimaConsultaEn?: number | undefined;
  /** Último INTENTO de reconsulta (ms), exitoso o no: backoff de 10 s. */
  ultimoIntentoEn?: number | undefined;
  /** Último motivo auditado por la conciliación. */
  ultimoMotivo?: string | undefined;
  /** Una notificación cayó en enfriamiento sin reconsultar. */
  reconsultaPendiente?: boolean | undefined;
}

export interface Decision {
  cambios: { estado: EstadoCobro; pagadoEn?: number; verificadoEn: number } | null;
  /** Sin datos personales ni montos: `motivo` es un código. */
  auditoria: { accion: string; resultado: AuditEvent["resultado"]; motivo: string } | null;
  /** Si viene, se guarda en el cobro junto con la auditoría. */
  ultimoMotivo?: string;
  /**
   * Posible pago doble (PayOut + PayIn): `aplicar` crea, en la misma
   * transacción, las alertas visibles que falten (quien cobra y la pyme que pagó).
   */
  alertaPagoDoble?: true;
}

/** Lo que `aplicar` escribe además de la decisión: marca de consulta exitosa. */
export interface DecisionAplicable extends Decision {
  /** Solo si la reconsulta resultó: avanza el enfriamiento y limpia `reconsultaPendiente`. */
  consultaExitosaEn?: number;
}

export type Consulta = { ok: true; estado: EstadoCobroProveedor } | { ok: false };

export interface ContextoDecision {
  ahora: number;
  /** `verification_key` que trajo la notificación (si trajo). */
  verificationKeyNotificada?: string | undefined;
  /** Proveedor mock: el pago es simulado y así queda en la auditoría. */
  demo: boolean;
}

const SIN_CAMBIOS: Decision = { cambios: null, auditoria: null };

/** Estados en que el pago sigue en curso: si una notificación se pierde por enfriamiento, queda pendiente. */
export const ESTADOS_EN_CURSO: ReadonlySet<EstadoCobro> = new Set(["enviado", "pendiente"]);

function auditarSoloSiCambia(cobro: CobroParaConciliar, accion: string, resultado: AuditEvent["resultado"], motivo: string): Decision {
  if (cobro.ultimoMotivo === motivo) return SIN_CAMBIOS;
  return { cambios: null, auditoria: { accion, resultado, motivo }, ultimoMotivo: motivo };
}

const esReembolso = (e: EstadoCobroProveedor["estado"]) => e === "refunded" || e === "refunded partial";

/** `ultimoMotivo` que deja `payouts/estados.ts` al marcar pagado un cobro por un PayOut con success. */
export const MOTIVO_PAGADO_POR_PAYOUT = "pagado_por_payout";
/** Motivo (código) del posible pago doble. El reembolso solo se propone. */
export const MOTIVO_POSIBLE_PAGO_DOBLE = "posible_pago_doble";

/** Decide qué hacer con el cobro ACTUAL (leído dentro de la transacción) dado lo que respondió el proveedor. */
export function decidirConciliacion(cobro: CobroParaConciliar, consulta: Consulta, ctx: ContextoDecision): Decision {
  if (!consulta.ok) {
    if (cobro.estado === "conciliado") return SIN_CAMBIOS;
    return auditarSoloSiCambia(cobro, "cobro.conciliar", "error", "consulta_proveedor_fallida");
  }
  const consultado = consulta.estado;
  const verificacion = verificarPago(cobro, consultado);

  if (cobro.estado === "conciliado") {
    // Inmutable. Un reembolso posterior (que calza en todo menos el estado) es una alerta para el usuario.
    if (!verificacion.ok && verificacion.motivo === "estado" && esReembolso(consultado.estado)) {
      return auditarSoloSiCambia(cobro, "cobro.alerta", "ok", "reembolso_post_conciliacion");
    }
    return SIN_CAMBIOS;
  }

  if (ctx.verificationKeyNotificada && consultado.verificationKey && ctx.verificationKeyNotificada !== consultado.verificationKey) {
    return auditarSoloSiCambia(cobro, "cobro.conciliar", "rechazado", "verificacion_verification_key");
  }

  if (verificacion.ok && cobro.ultimoMotivo === MOTIVO_PAGADO_POR_PAYOUT) {
    // Ya se pagó con wallet y Payku confirma también el link: posible pago doble.
    // No cambia el estado; alerta visible que PROPONE el reembolso (nunca se ejecuta).
    return {
      cambios: null,
      auditoria: { accion: "cobro.alerta", resultado: "error", motivo: `${MOTIVO_POSIBLE_PAGO_DOBLE};reembolso=propuesto` },
      ultimoMotivo: MOTIVO_POSIBLE_PAGO_DOBLE,
      alertaPagoDoble: true,
    };
  }

  if (verificacion.ok && cobro.estado === "pagado" && cobro.ultimoMotivo === MOTIVO_POSIBLE_PAGO_DOBLE) {
    // Ya auditado: no se repite la auditoría, pero se vuelve a pedir la alerta (idempotente en `aplicar`).
    return { cambios: null, auditoria: null, alertaPagoDoble: true };
  }

  if (verificacion.ok) {
    if (cobro.estado === "pagado") return SIN_CAMBIOS; // idempotente
    const motivo = ctx.demo ? "pago_simulado_demo" : "pago_verificado";
    return {
      cambios: { estado: "pagado", pagadoEn: consultado.pagadoEn ?? ctx.ahora, verificadoEn: ctx.ahora },
      auditoria: { accion: "cobro.conciliar", resultado: "ok", motivo },
      ultimoMotivo: motivo,
    };
  }

  if (verificacion.motivo === "estado") {
    // Proveedor, referencia, moneda y monto calzan; solo difiere el estado.
    if (esReembolso(consultado.estado)) {
      if (cobro.estado === "reembolsado") return SIN_CAMBIOS;
      const motivo = `proveedor_${consultado.estado.replace(" ", "_")}`;
      return {
        cambios: { estado: mapearEstadoProveedor(consultado.estado), verificadoEn: ctx.ahora },
        auditoria: { accion: "cobro.estado", resultado: "ok", motivo },
        ultimoMotivo: motivo,
      };
    }
    if (consultado.estado === "rejected") {
      // Un cobro ya pagado no "se rechaza": es una inconsistencia para revisar.
      if (cobro.estado === "pagado") return auditarSoloSiCambia(cobro, "cobro.conciliar", "rechazado", "estado_inconsistente_rejected");
      if (cobro.estado === "rechazado") return SIN_CAMBIOS;
      return {
        cambios: { estado: "rechazado", verificadoEn: ctx.ahora },
        auditoria: { accion: "cobro.estado", resultado: "ok", motivo: "proveedor_rejected" },
        ultimoMotivo: "proveedor_rejected",
      };
    }
    // register / pending: el pago sigue en curso.
    return SIN_CAMBIOS;
  }

  // Referencia, monto, moneda o proveedor no calzan: nunca se marca pagado.
  return auditarSoloSiCambia(cobro, "cobro.conciliar", "rechazado", `verificacion_${verificacion.motivo}`);
}

export type ResultadoReserva = "ok" | "sin_cobro" | "enfriamiento";

/**
 * ¿Se puede reconsultar este cobro ahora? (se evalúa dentro de una transacción).
 * Un cobro de otro proveedor que el activo (p. ej. mock con Payku configurado) no se toca.
 */
export function evaluarReserva(
  cobro: CobroParaConciliar | null,
  ahora: number,
  proveedorActivo: "payku" | "mock",
  enfriamientoMs: number = ENFRIAMIENTO_CONSULTA_MS,
): ResultadoReserva {
  if (!cobro || !cobro.providerId || cobro.provider !== proveedorActivo) return "sin_cobro";
  if (cobro.ultimaConsultaEn !== undefined && ahora - cobro.ultimaConsultaEn < enfriamientoMs) return "enfriamiento";
  // Backoff por intento (aunque haya fallado): durante una caída de Payku no hay ráfagas.
  if (cobro.ultimoIntentoEn !== undefined && ahora - cobro.ultimoIntentoEn < BACKOFF_INTENTO_MS) return "enfriamiento";
  return "ok";
}

export interface DepsConciliacion {
  readonly proveedor: "payku" | "mock";
  /**
   * En una transacción: lee el cobro y aplica `evaluarReserva`. Si da "ok",
   * graba `ultimoIntentoEn = ahora` (backoff, también si la consulta falla).
   * Si da "enfriamiento" y el pago sigue en curso (`ESTADOS_EN_CURSO`), guarda
   * `reconsultaPendiente: true`. No avanza `ultimaConsultaEn` (eso lo hace `aplicar`).
   */
  reservarConsulta(cobroId: string, ahora: number, enfriamientoMs: number): Promise<{ resultado: ResultadoReserva; cobro?: CobroParaConciliar }>;
  /** Reconsulta al proveedor (fuente de verdad). */
  consultar(providerId: string): Promise<EstadoCobroProveedor>;
  /**
   * En UNA transacción: relee el cobro, llama `decidir` con su estado actual y
   * escribe los cambios (y `consultaExitosaEn`) junto a su evento de auditoría.
   * Si la decisión trae `alertaPagoDoble`, crea en esa misma transacción las
   * alertas de posible pago doble que falten (`alertas/pago-doble.ts`): todas
   * sus lecturas van antes de las escrituras.
   */
  aplicar(cobroId: string, decidir: (actual: CobroParaConciliar) => DecisionAplicable): Promise<DecisionAplicable>;
  ahora(): number;
}

export type ResultadoNotificacion =
  | { tipo: Exclude<ResultadoReserva, "ok"> }
  | { tipo: "procesado"; decision: DecisionAplicable };

/** Camino único de conciliación: lo usan el webhook (con `c` autenticado), "Actualizar estado" y la demo. */
export async function procesarNotificacionPayku(
  entrada: { cobroId: string; verificationKey?: string | undefined },
  deps: DepsConciliacion,
  opciones: { enfriamientoMs?: number } = {},
): Promise<ResultadoNotificacion> {
  const ahora = deps.ahora();
  const reserva = await deps.reservarConsulta(entrada.cobroId, ahora, opciones.enfriamientoMs ?? ENFRIAMIENTO_CONSULTA_MS);
  if (reserva.resultado !== "ok" || !reserva.cobro?.providerId) {
    return { tipo: reserva.resultado === "ok" ? "sin_cobro" : reserva.resultado };
  }

  // Reconsulta con el providerId GUARDADO por kuadrAI.
  let consulta: Consulta;
  try {
    consulta = { ok: true, estado: await deps.consultar(reserva.cobro.providerId) };
  } catch {
    consulta = { ok: false };
  }
  const ctx: ContextoDecision = { ahora, verificationKeyNotificada: entrada.verificationKey, demo: deps.proveedor === "mock" };
  const decision = await deps.aplicar(entrada.cobroId, (actual) => ({
    ...decidirConciliacion(actual, consulta, ctx),
    ...(consulta.ok ? { consultaExitosaEn: ahora } : {}),
  }));
  return { tipo: "procesado", decision };
}
