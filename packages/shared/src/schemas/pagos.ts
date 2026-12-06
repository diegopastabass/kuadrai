import { z } from "zod";
import { ClpPositivoSchema, DocBaseSchema, FechaSchema, IdSchema, InstanteSchema, SealedBoxSchema } from "./common";

/**
 * Cobro (PayIn). kuadrAI SOLO crea cobros: no ejecuta pagos (AGENTS.md, regla de dinero 1).
 * `referencia` viaja como `order` a Payku para conciliar casi con certeza.
 */
export const EstadoCobroSchema = z.enum(["borrador", "enviado", "pendiente", "pagado", "rechazado", "reembolsado", "conciliado", "anulado"]);

export const ChargeSchema = DocBaseSchema.extend({
  referencia: z.string().min(4).max(40),
  provider: z.enum(["payku", "mock"]),
  providerId: z.string().max(80).optional(),
  /** Solo https (defensa contra javascript: en href). */
  url: z.url({ protocol: /^https$/ }).optional(),
  monto: ClpPositivoSchema.positive(),
  asunto: z.string().min(1).max(200),
  estado: EstadoCobroSchema,
  origen: z.object({
    tipo: z.enum(["prefactura", "acuerdo", "venta_chat", "fiado", "split", "manual"]),
    id: IdSchema,
  }),
  pagadorNombre: z.string().max(120).optional(),
  pagadorEmailSealed: SealedBoxSchema.optional(),
  /**
   * El email sellado es el de la PROPIA cuenta, no el del comprador (cobro creado por
   * WhatsApp, donde no se piden datos de terceros; T-45b). La interfaz debe pedir el
   * correo del comprador o indicar que el link se comparte a mano.
   */
  pagadorEmailEsPropio: z.boolean().optional(),
  pagadoEn: InstanteSchema.optional(),
  /** Último estado consultado en la API del proveedor (nunca solo el webhook). */
  verificadoEn: InstanteSchema.optional(),
  /** Última reconsulta al proveedor (cooldown del webhook, 30 s). */
  ultimaConsultaEn: InstanteSchema.optional(),
  /** Último motivo de error/rechazo auditado: evita repetir eventos iguales. Solo códigos, sin PII. */
  ultimoMotivo: z.string().max(120).optional(),
  /** Una notificación cayó en enfriamiento con el cobro en curso: falta reconsultar ("Actualizar estado"). */
  reconsultaPendiente: z.boolean().optional(),
  /** Último intento de reconsulta (aunque falle): backoff de 10 s durante caídas del proveedor. */
  ultimoIntentoEn: InstanteSchema.optional(),
});
export type Charge = z.infer<typeof ChargeSchema>;

/** Mandato firmado por el usuario: qué puede PREPARAR o ACEPTAR un agente. Ejecutar siempre lo hace la persona. */
export const OperacionMandatoSchema = z.enum(["emitir_cobro", "aceptar_cobro", "negociar"]);

export const MandateSchema = DocBaseSchema.extend({
  operaciones: z.array(OperacionMandatoSchema).min(1),
  contraparteIds: z.array(IdSchema).min(1),
  maxPorOperacion: ClpPositivoSchema,
  maxTotal: ClpPositivoSchema,
  usadoTotal: ClpPositivoSchema.default(0),
  vigenteHasta: FechaSchema,
  proposito: z.string().min(1).max(300),
  /** Rango de negociación (§6.6): mínimo del freelancer o máximo de la pyme. */
  rangoNegociacion: z
    .object({ tarifaMin: ClpPositivoSchema.optional(), tarifaMax: ClpPositivoSchema.optional(), plazoMaxDias: z.number().int().positive().optional() })
    .optional(),
  /** JWS compacto ligado a la sesión del usuario. */
  firma: z.string().min(1),
  /** "suspendido": congelado por una alerta de riesgo abierta (retención interna); se reactiva al resolverla. */
  estado: z.enum(["vigente", "suspendido", "revocado", "expirado"]),
  textoLegible: z.string().max(500),
})
  .refine((m) => m.maxPorOperacion <= m.maxTotal, { message: "maxPorOperacion no puede superar maxTotal" })
  .refine((m) => m.usadoTotal <= m.maxTotal, { message: "usadoTotal no puede superar maxTotal" });
export type Mandate = z.infer<typeof MandateSchema>;

/** Pago preparado y verificado: la persona lo paga en el checkout de Payku (§6.0). */
export const PreparedPaymentSchema = DocBaseSchema.extend({
  chargeId: IdSchema,
  cobradorId: IdSchema,
  monto: ClpPositivoSchema,
  mandateId: IdSchema.optional(),
  /** Boleta que respalda este pago: una boleta respalda un solo cobro (evita pagar dos veces el mismo trabajo). */
  receiptId: IdSchema.optional(),
  /** `actualizadoEn` de la boleta al preparar: si cambia, el pago deja de estar listo hasta revisarlo de nuevo. */
  receiptActualizadoEn: z.number().int().nonnegative().optional(),
  verificaciones: z.object({
    serviciosConfirmados: z.boolean(),
    documentoCalza: z.boolean(),
    riesgoOk: z.boolean(),
    dentroDeMandato: z.boolean(),
    segundaAprobacion: z.enum(["no_requerida", "pendiente", "aprobada"]),
  }),
  puntajeRiesgo: z.number().int().min(0).max(100),
  motivosBloqueo: z.array(z.string().max(300)),
  estado: z.enum(["bloqueado", "listo", "pagado_por_usuario", "cancelado"]),
});
export type PreparedPayment = z.infer<typeof PreparedPaymentSchema>;
