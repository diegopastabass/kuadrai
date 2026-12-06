/**
 * Contrato cliente-servidor de "Pagar con wallet" (ADR-0008, T-44c).
 *
 * Este archivo es seguro para el cliente: solo tipos, códigos y textos.
 * Las acciones de servidor que lo implementan (`prepararPagoWallet`,
 * `confirmarPagoWallet`, `reconsultarPagoWallet`) llegan con T-44c en
 * `lib/data/wallet/acciones.ts`. Mientras tanto la interfaz puede construirse
 * contra estos tipos. Detalle en docs/wallet-frontend.md.
 */

/** Lo único que la pyme ve antes de firmar. Nunca trae RUT ni número de cuenta completo. */
export interface ResumenPagoWallet {
  preparedPaymentId: string;
  /** Pesos chilenos, entero. */
  monto: number;
  cobradorNombre: string;
  bancoNombre: string;
  ultimos4: string;
  tipoEtiqueta: string;
  /** La cuenta se registró o cambió hace poco: mostrar aviso. */
  cuentaNueva: boolean;
  /** Firma opaca de un solo uso. Se devuelve tal cual a `confirmarPagoWallet`. */
  firma: string;
  /** Epoch ms. Después de esto hay que volver a preparar. */
  expiraEn: number;
}

export type CodigoRechazoWallet =
  | "requiere_reautenticacion"
  | "sin_cuenta_cobro"
  | "cuenta_cambio"
  | "titular_no_coincide"
  | "tope_operacion"
  | "tope_diario"
  | "cuenta_en_espera"
  | "requiere_segunda_aprobacion"
  | "pago_no_disponible"
  | "firma_vencida"
  | "en_curso"
  | "error";

export type ResultadoPrepararWallet =
  | { ok: true; resumen: ResumenPagoWallet }
  | { ok: false; codigo: CodigoRechazoWallet; mensaje: string };

export type EstadoPagoWallet =
  | "reservado"
  | "pending"
  | "processing"
  | "success"
  | "banking_error"
  | "fraud_prevention"
  | "fallido"
  | "incierto";

export type ResultadoConfirmarWallet =
  | { ok: true; payoutId: string; estado: EstadoPagoWallet; mensaje: string }
  | { ok: false; codigo: CodigoRechazoWallet; mensaje: string };

export interface VistaPagoWallet {
  payoutId: string;
  preparedPaymentId: string;
  monto: number;
  estado: EstadoPagoWallet;
  bancoNombre: string;
  ultimos4: string;
  creadoEn: number;
  actualizadoEn: number;
}

export type ResultadoReconsultarWallet =
  | { ok: true; vista: VistaPagoWallet; mensaje: string }
  | { ok: false; codigo: "en_espera" | "no_encontrado" | "error"; mensaje: string };

/** Textos por estado para la interfaz. `final` = ya no cambia. */
export const ESTADOS_PAGO_WALLET: Record<EstadoPagoWallet, { etiqueta: string; detalle: string; final: boolean; tono: "neutro" | "exito" | "error" | "aviso" }> = {
  reservado: { etiqueta: "Enviando", detalle: "Estamos enviando el pago a Payku.", final: false, tono: "neutro" },
  pending: { etiqueta: "En proceso", detalle: "Payku recibió el pago y lo está procesando.", final: false, tono: "neutro" },
  processing: { etiqueta: "En proceso", detalle: "El banco está procesando la transferencia.", final: false, tono: "neutro" },
  success: { etiqueta: "Pagado", detalle: "La transferencia llegó a la cuenta de destino.", final: true, tono: "exito" },
  banking_error: { etiqueta: "Rechazado por el banco", detalle: "El banco rechazó la transferencia. No se descontó nada. Revisa la cuenta con quien cobra.", final: true, tono: "error" },
  fraud_prevention: { etiqueta: "Bloqueado", detalle: "Payku bloqueó el pago por prevención de fraude. No se descontó nada.", final: true, tono: "error" },
  fallido: { etiqueta: "No enviado", detalle: "Payku no aceptó el pago. No se descontó nada.", final: true, tono: "error" },
  incierto: { etiqueta: "Por confirmar", detalle: "No sabemos si Payku recibió el pago. No lo reintentamos solos para no pagar dos veces: vuelve a consultar.", final: false, tono: "aviso" },
};

export const MENSAJES_WALLET: Record<CodigoRechazoWallet, string> = {
  requiere_reautenticacion: "Por seguridad, vuelve a iniciar sesión para firmar el pago.",
  sin_cuenta_cobro: "Quien cobra todavía no registró una cuenta para recibir pagos.",
  cuenta_cambio: "La cuenta de destino cambió. Revisa y aprueba el pago de nuevo.",
  titular_no_coincide: "La cuenta de destino no está a nombre de quien emitió la boleta.",
  tope_operacion: "El monto supera el máximo por pago con wallet ($300.000).",
  tope_diario: "Superaste el máximo diario de pagos con wallet.",
  cuenta_en_espera: "La cuenta de destino es nueva. Por seguridad, espera antes del primer pago.",
  requiere_segunda_aprobacion: "Este pago necesita una segunda aprobación antes de pagarse.",
  pago_no_disponible: "Este pago ya no está disponible para pagar.",
  firma_vencida: "La firma venció. Vuelve a revisar el pago.",
  en_curso: "Este pago ya se está procesando.",
  error: "No pudimos procesar el pago. Inténtalo de nuevo en un momento.",
};
