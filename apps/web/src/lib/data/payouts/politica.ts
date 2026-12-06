/**
 * Reglas puras de PayOut (sin SDK ni Next), testeadas en `politica.test.ts`:
 * máquina de estados, firma `t` del `url_notify`, enfriamiento y rate limit del
 * webhook. ADR-0008.
 */
import "server-only";
import { firmasIguales, hmacHex } from "@kuadrai/crypto";
import type { EstadoPayout } from "@kuadrai/shared";

// ------------------------------------------------------------ Máquina de estados

/** Estados que puede devolver Payku al reconsultar (`GET /api/payoutv3/{id}`). */
export const ESTADOS_PAYKU: readonly EstadoPayout[] = ["pending", "processing", "success", "banking_error", "fraud_prevention"];

/**
 * Transiciones que el servidor de kuadrAI puede aplicar SIN Payku (crear el
 * payout, marcar incierto o fallido). Nunca a un terminal de Payku.
 */
const TRANSICIONES_SERVIDOR: Readonly<Record<EstadoPayout, readonly EstadoPayout[]>> = {
  reservado: ["pending", "processing", "fallido", "incierto"],
  pending: [],
  processing: [],
  incierto: [],
  success: [],
  banking_error: [],
  fraud_prevention: [],
  fallido: [],
};

/**
 * Transiciones con el resultado de una RECONSULTA verificada (identificador,
 * order y monto calzan). `reservado` e `incierto` aceptan cualquier estado de
 * Payku: así un caído entre el POST y la escritura de `pending` no deja el
 * payout trabado. Los terminales no cambian nunca.
 */
const TRANSICIONES_RECONSULTA: Readonly<Record<EstadoPayout, readonly EstadoPayout[]>> = {
  reservado: ESTADOS_PAYKU,
  incierto: ESTADOS_PAYKU,
  pending: ["processing", "success", "banking_error", "fraud_prevention"],
  processing: ["success", "banking_error", "fraud_prevention"],
  success: [],
  banking_error: [],
  fraud_prevention: [],
  fallido: [],
};

export const ESTADOS_TERMINALES_PAYOUT: ReadonlySet<EstadoPayout> = new Set(["success", "banking_error", "fraud_prevention", "fallido"]);
export const ESTADOS_RECHAZO_PAYKU: ReadonlySet<EstadoPayout> = new Set(["banking_error", "fraud_prevention"]);

export type OrigenTransicion = "servidor" | "reconsulta";
export type EvaluacionTransicion = "aplicar" | "sin_cambios" | "invalida";

export function evaluarTransicion(desde: EstadoPayout, hacia: EstadoPayout, origen: OrigenTransicion): EvaluacionTransicion {
  if (desde === hacia) return "sin_cambios";
  const tabla = origen === "reconsulta" ? TRANSICIONES_RECONSULTA : TRANSICIONES_SERVIDOR;
  return tabla[desde].includes(hacia) ? "aplicar" : "invalida";
}

/** Un `reservado` sin identificador más viejo que esto pasa a `incierto` (el POST pudo salir). */
export const RESERVADO_VENCE_MS = 2 * 60_000;

/** Motivos de auditoría: solo códigos cortos. Cualquier otra cosa se reemplaza (nunca texto libre de Payku). */
const MOTIVO_CODIGO = /^[a-z0-9_.:=-]{1,80}$/;
export function motivoSeguro(motivo: string | undefined): string | undefined {
  if (motivo === undefined) return undefined;
  return MOTIVO_CODIGO.test(motivo) ? motivo : "motivo_no_valido";
}

// ------------------------------------------------------------ Firma del url_notify

/** Ids de documento de payout (= id del pago preparado; viaja como `order`, máx. 50 en Payku). */
export const ID_PAYOUT_DOC = /^[A-Za-z0-9_-]{1,50}$/;

const CONTEXTO_FIRMA = "payku-payout-notify:v1:";
const CONTEXTO_SUBCLAVE = "subclave:payku-payout-notify:v1";

/**
 * Secreto por payout que viaja en `url_notify` (`t`). Subclave derivada del pepper
 * de tokens, distinta de la de cobros (`subclave:payku-notify:v1`): una firma de
 * cobro no sirve para un payout.
 */
export function firmaNotificacionPayout(pepper: string, payoutId: string): string {
  return hmacHex(hmacHex(pepper, CONTEXTO_SUBCLAVE), `${CONTEXTO_FIRMA}${payoutId}`);
}

/** Valida `order` y `t` del webhook en tiempo constante. */
export function notificacionPayoutAutentica(pepper: string, payoutId: string | null | undefined, t: string | null | undefined): payoutId is string {
  if (!payoutId || !t || !ID_PAYOUT_DOC.test(payoutId)) return false;
  return firmasIguales(firmaNotificacionPayout(pepper, payoutId), t);
}

/**
 * `url_notify` para registrar en Payku al crear el payout. La base sale de
 * configuración (`KUADRAI_ORIGEN_APP`, primer origen), nunca del header Host.
 * Solo https (Payku no puede notificar a localhost): sin base https devuelve
 * `undefined` y el estado se obtiene reconsultando.
 */
export function urlNotifyPayout(origenesApp: string | undefined, pepper: string, payoutId: string): string | undefined {
  if (!ID_PAYOUT_DOC.test(payoutId)) return undefined;
  const primero = origenesApp?.split(",")[0]?.trim();
  if (!primero) return undefined;
  let base: string;
  try {
    const u = new URL(primero);
    if (u.protocol !== "https:") return undefined;
    base = u.origin;
  } catch {
    return undefined;
  }
  const q = new URLSearchParams({ t: firmaNotificacionPayout(pepper, payoutId) });
  return `${base}/api/payku/payout?${q.toString()}`;
}

// ------------------------------------------------------------ Enfriamiento y rate limit

/**
 * No se reconsulta el mismo payout antes de 5 s. Es corto a propósito: Payku
 * puede notificar `processing` y `success` seguidos, y el payout no guarda una
 * marca de "reconsulta pendiente".
 */
export const ENFRIAMIENTO_RECONSULTA_PAYOUT_MS = 5_000;

/**
 * Rate limit del webhook por instancia, en dos capas: uno amplio ANTES de
 * autenticar (frena ráfagas sin credenciales sin dejar que agoten el cupo de
 * Payku) y uno estrecho DESPUÉS de validar `t` (frena reconsultas).
 */
export const MAX_NOTIFICACIONES_PREVIAS_POR_MINUTO = 600;
export const MAX_NOTIFICACIONES_AUTENTICAS_POR_MINUTO = 60;

export interface Limitador {
  permitir(ahora: number): boolean;
}

/** Ventana fija en memoria (por instancia). Suficiente para el sandbox; no es distribuido. */
export function crearLimitador(max: number, ventanaMs = 60_000): Limitador {
  let inicio = 0;
  let n = 0;
  return {
    permitir(ahora) {
      if (ahora - inicio >= ventanaMs || ahora < inicio) {
        inicio = ahora;
        n = 0;
      }
      if (n >= max) return false;
      n++;
      return true;
    },
  };
}
