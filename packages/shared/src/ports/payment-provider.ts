import { z } from "zod";
import { ClpPositivoSchema } from "../schemas/common";
import type { EstadoCobroSchema } from "../schemas/pagos";

/**
 * Port de cobros (§6.0, docs/payku.md). kuadrAI SOLO crea cobros (PayIn) y
 * consulta su estado: no hay métodos para pagar, transferir, payouts, wallet,
 * escrow ni anular (las anulaciones solo se proponen al usuario).
 * Implementaciones: PaykuAdapter (sandbox/producción) y MockPaymentAdapter.
 */
export interface PaymentProvider {
  readonly nombre: "payku" | "mock";
  crearCobro(input: CrearCobroInput): Promise<CobroCreado>;
  /** Fuente de verdad del estado: el webhook nunca basta, siempre se reconsulta aquí. */
  consultarCobro(providerId: string): Promise<EstadoCobroProveedor>;
}

export const CrearCobroInputSchema = z.object({
  /** Referencia de kuadrAI; viaja como `order` (máx 40) para conciliar. */
  referencia: z.string().min(4).max(40).regex(/^[A-Za-z0-9-]+$/),
  monto: ClpPositivoSchema.positive().max(99_999_999_999_999),
  asunto: z.string().min(1).max(200),
  /** Correo del pagador (Payku lo exige); se descifra solo en el servidor justo antes de llamar. */
  emailPagador: z.email().max(100),
  urlRetorno: z.url({ protocol: /^https?$/ }).max(200),
  urlNotificacion: z.url({ protocol: /^https$/ }).max(600).optional(),
  /** Expira como mínimo 5 min en el futuro (hora de Santiago, la formatea el adapter). */
  expiraEn: z.number().int().positive().optional(),
});
export type CrearCobroInput = z.infer<typeof CrearCobroInputSchema>;

export const CobroCreadoSchema = z.object({
  providerId: z.string().min(1).max(80),
  /** Link de cobro (checkout del proveedor). Solo https. */
  url: z.url({ protocol: /^https$/ }),
});
export type CobroCreado = z.infer<typeof CobroCreadoSchema>;

/** Estados de Payku (docs/payku.md §4). */
export const EstadoPaykuSchema = z.enum(["register", "pending", "success", "rejected", "refunded", "refunded partial"]);
export type EstadoPayku = z.infer<typeof EstadoPaykuSchema>;

export const EstadoCobroProveedorSchema = z.object({
  providerId: z.string().min(1).max(80),
  estado: EstadoPaykuSchema,
  referencia: z.string().max(40),
  /** Entero CLP (Payku lo entrega como string: el adapter lo parsea y valida). */
  monto: ClpPositivoSchema,
  moneda: z.literal("CLP"),
  pagadoEn: z.number().int().optional(),
  /** `payment.verification_key` de Payku: si el webhook trae otra, no se concilia. */
  verificationKey: z.string().max(200).optional(),
});
export type EstadoCobroProveedor = z.infer<typeof EstadoCobroProveedorSchema>;

/** Cuerpo del webhook urlnotify: NO confiable (sin firma); solo dispara la reconsulta. */
export const WebhookPaykuSchema = z.object({
  transaction_id: z.string().max(80).optional(),
  payment_key: z.string().max(200).optional(),
  verification_key: z.string().max(200).optional(),
  order: z.string().max(40).optional(),
  status: z.string().max(40).optional(),
}).loose();
export type WebhookPayku = z.infer<typeof WebhookPaykuSchema>;

type EstadoCobro = z.infer<typeof EstadoCobroSchema>;

/**
 * Estado del proveedor → estado del cobro en kuadrAI (docs/payku.md §4).
 * "pagado" se marca SOLO tras reconsultar y verificar monto, moneda y referencia
 * (`verificarPago`). rejected/refunded quedan como alerta para el usuario.
 */
export function mapearEstadoProveedor(estado: EstadoPayku): EstadoCobro {
  switch (estado) {
    case "register":
    case "pending":
      return "pendiente";
    case "success":
      return "pagado";
    case "rejected":
      return "rechazado";
    case "refunded":
    case "refunded partial":
      return "reembolsado";
  }
}

/** Verifica que el estado reconsultado calce con el cobro guardado antes de conciliar. */
export function verificarPago(
  cobro: { referencia: string; monto: number; providerId?: string | undefined },
  consultado: EstadoCobroProveedor,
): { ok: true } | { ok: false; motivo: "referencia" | "monto" | "moneda" | "proveedor" | "estado" } {
  if (cobro.providerId && cobro.providerId !== consultado.providerId) return { ok: false, motivo: "proveedor" };
  if (consultado.referencia !== cobro.referencia) return { ok: false, motivo: "referencia" };
  if (consultado.moneda !== "CLP") return { ok: false, motivo: "moneda" };
  if (consultado.monto !== cobro.monto) return { ok: false, motivo: "monto" };
  if (consultado.estado !== "success") return { ok: false, motivo: "estado" };
  return { ok: true };
}
