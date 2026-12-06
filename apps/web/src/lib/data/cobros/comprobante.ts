/**
 * Comprobante de pago de un cobro (T-58): una constancia imprimible de que un
 * cobro propio quedó pagado. NO es una boleta ni una factura: kuadrAI no emite
 * documentos tributarios (los DTE y las boletas de honorarios se emiten en el
 * SII). La vista lo dice siempre, y un cobro pagado con el proveedor mock dice
 * además que el pago fue simulado, para que nadie lo haga pasar por real.
 *
 * Lógica pura (`armarComprobante`) + lectura del dueño (`comprobante-servidor.ts`).
 * Sin datos que no hagan falta: ni link de pago, ni id del proveedor, ni correos.
 */
import { clp, formatearClp, type Charge } from "@kuadrai/shared";
import { quitarInvisibles } from "@/lib/data/mandatos/esquemas";
import { MOTIVO_PAGADO_POR_PAYOUT } from "./conciliacion";

/** Estados en que el cobro ya recibió el pago. */
export const ESTADOS_CON_COMPROBANTE: ReadonlySet<Charge["estado"]> = new Set(["pagado", "conciliado"]);

/**
 * `ultimoMotivo` con que un cobro pagado o conciliado se considera pago firme
 * (payments-risk T-58: falla cerrado). Fuera de esta lista no hay comprobante:
 * posible pago doble, reembolso después de conciliar, estado inconsistente,
 * datos que no calzan o una reconsulta fallida. Sin motivo = cobros del seed o
 * confirmados por conciliación con la cartola. Un camino NUEVO que marque un
 * cobro como pagado debe dejar su propio motivo y agregarlo aquí a conciencia.
 */
export const MOTIVOS_PAGO_FIRME: ReadonlySet<string | undefined> = new Set([undefined, "pago_verificado", "pago_simulado_demo", MOTIVO_PAGADO_POR_PAYOUT]);

export const AVISO_NO_TRIBUTARIO =
  "Este comprobante no es una boleta ni una factura y no reemplaza al documento tributario, que se emite en el SII.";

export const AVISO_DEMO = "Pago simulado en el modo demo: no se movió plata. No sirve como constancia de pago.";

export type MedioPago = "payku" | "wallet_payku" | "simulado";

export interface ComprobanteVista {
  /** Referencia única del cobro ("KUA-…"). */
  referencia: string;
  asunto: string;
  monto: number;
  /** "$18.000". */
  montoClp: string;
  /** Título a imprimir: "Comprobante de pago" o "Comprobante de pago SIMULADO" (demo). */
  titulo: string;
  /**
   * Cuándo kuadrAI verificó el pago ("06-12-2026 14:05", hora de Chile): con
   * Payku real puede ser después del pago si se perdió la notificación. Rotular
   * "Pago verificado el". null si el cobro no lo guardó.
   */
  verificadoEl: string | null;
  medio: MedioPago;
  /** "Payku", "Wallet de Payku" o "Pago simulado (demo)". */
  medioTexto: string;
  /** Nombre visible de quien cobra (la cuenta de la sesión). */
  cobrador: string;
  /** Nombre del pagador ANOTADO por quien cobra (no verificado), o null. */
  pagador: string | null;
  /** Cuándo se generó esta vista ("06-12-2026 14:05"). */
  generadoEl: string;
  esDemo: boolean;
  /** Avisos que la pantalla y la impresión deben mostrar, en este orden. */
  avisos: string[];
}

const fmtFechaHora = new Intl.DateTimeFormat("es-CL", {
  timeZone: "America/Santiago",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Instante (ms) → "dd-mm-aaaa hh:mm" en America/Santiago. */
export function fechaHoraChile(ms: number): string {
  const p = Object.fromEntries(fmtFechaHora.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.day}-${p.month}-${p.year} ${p.hour}:${p.minute}`;
}

function medioDe(provider: Charge["provider"], pagadoConWallet: boolean): MedioPago {
  if (provider === "mock") return "simulado";
  return pagadoConWallet ? "wallet_payku" : "payku";
}

const TEXTO_MEDIO: Record<MedioPago, string> = {
  payku: "Payku",
  wallet_payku: "Wallet de Payku",
  simulado: "Pago simulado (demo)",
};

/**
 * Arma el comprobante de un cobro ya validado del usuario. Devuelve null si el
 * cobro no está pagado (borrador, pendiente, rechazado, reembolsado, anulado…)
 * o si el pago no es firme (`MOTIVOS_PAGO_FIRME`). `pagadoConWallet` sale del
 * payout `success` del cobro, no de `ultimoMotivo` (que se sobrescribe).
 */
export function armarComprobante(
  cobro: Pick<Charge, "referencia" | "asunto" | "monto" | "estado" | "provider" | "pagadoEn" | "pagadorNombre" | "ultimoMotivo">,
  cobrador: string,
  ahora: number,
  pagadoConWallet = false,
): ComprobanteVista | null {
  if (!ESTADOS_CON_COMPROBANTE.has(cobro.estado)) return null;
  if (!MOTIVOS_PAGO_FIRME.has(cobro.ultimoMotivo)) return null;
  // Las dos fuentes deben coincidir (payments-risk T-58): un payout `success` sobre
  // un cobro que ya estaba pagado por el link es un posible pago doble, y un motivo
  // de wallet sin payout `success` que calce es un estado roto. En ambos, falla cerrado.
  if (pagadoConWallet !== (cobro.ultimoMotivo === MOTIVO_PAGADO_POR_PAYOUT)) return null;
  const medio = medioDe(cobro.provider, pagadoConWallet);
  const esDemo = medio === "simulado";
  const pagador = cobro.pagadorNombre !== undefined ? quitarInvisibles(cobro.pagadorNombre).trim() : "";
  return {
    referencia: cobro.referencia,
    titulo: esDemo ? "Comprobante de pago SIMULADO" : "Comprobante de pago",
    asunto: quitarInvisibles(cobro.asunto).trim(),
    monto: cobro.monto,
    montoClp: formatearClp(clp(cobro.monto)),
    verificadoEl: cobro.pagadoEn !== undefined ? fechaHoraChile(cobro.pagadoEn) : null,
    medio,
    medioTexto: TEXTO_MEDIO[medio],
    cobrador: cobrador.trim() || "Tu cuenta",
    pagador: pagador ? pagador : null,
    generadoEl: fechaHoraChile(ahora),
    esDemo,
    avisos: esDemo ? [AVISO_DEMO, AVISO_NO_TRIBUTARIO] : [AVISO_NO_TRIBUTARIO],
  };
}
