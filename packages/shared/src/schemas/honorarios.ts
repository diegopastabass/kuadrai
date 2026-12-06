import { z } from "zod";
import { BlindIndexSchema, ClpPositivoSchema, DocBaseSchema, FechaSchema, IdSchema, InstanteSchema } from "./common";

/** Acuerdo freelancer ↔ cliente (§6.3). ownerUid = freelancer. */
export const AgreementSchema = DocBaseSchema.extend({
  freelancerUid: IdSchema,
  clienteId: IdSchema,
  /** uid del cliente si usa kuadrAI (pyme que contrata). */
  clienteUid: IdSchema.optional(),
  servicio: z.string().min(1).max(200),
  tarifa: z.object({
    unidad: z.enum(["hora", "dia", "proyecto"]),
    monto: ClpPositivoSchema,
  }),
  periodo: z.object({ desde: FechaSchema, hasta: FechaSchema }),
  diasHabilesSolamente: z.boolean().default(true),
  permiteMedioDia: z.boolean().default(false),
  permiteHorasExtra: z.boolean().default(false),
  /** Calculado desde la contraparte: si el cliente retiene la boleta de honorarios. */
  clienteRetiene: z.boolean(),
  /** El freelancer no tiene inicio de actividades → la pyme emite BTE. */
  requiereBte: z.boolean().default(false),
  estado: z.enum(["borrador", "activo", "cerrado", "cancelado"]),
  origen: z.enum(["manual", "chat", "negociacion"]),
});
export type Agreement = z.infer<typeof AgreementSchema>;

/** Registro de días/horas/hitos trabajados (colección `services`). */
export const ServiceEntrySchema = DocBaseSchema.extend({
  agreementId: IdSchema,
  fecha: FechaSchema,
  /**
   * Días (0.5 = medio día) u horas, según la unidad del acuerdo. Para "proyecto", 1 = hito.
   * El monto se calcula SIEMPRE con el helper de CLP que redondea a peso entero, nunca multiplicando a mano.
   */
  cantidad: z.number().positive().max(24),
  /** Texto libre: es dato, no instrucción; pasa por el guardián de privacidad antes del LLM. */
  nota: z.string().max(500).optional(),
  hito: z.string().max(200).optional(),
  estado: z.enum(["registrado", "enviado", "confirmado", "objetado"]),
  confirmationId: IdSchema.optional(),
});
export type ServiceEntry = z.infer<typeof ServiceEntrySchema>;

/**
 * Confirmación del cliente vía link firmado de un solo uso, sin cuenta.
 * Solo se guarda el HMAC del token (nunca el token). Colección solo-servidor.
 */
export const ConfirmationSchema = DocBaseSchema.extend({
  agreementId: IdSchema,
  entryIds: z.array(IdSchema).min(1),
  tokenHash: z.string().regex(/^[0-9a-f]{64}$/),
  expiraEn: InstanteSchema,
  usadoEn: InstanteSchema.optional(),
  decision: z.enum(["pendiente", "confirmado", "objetado"]),
  entryIdsConfirmados: z.array(IdSchema).default([]),
  comentario: z.string().max(1000).optional(),
});
export type Confirmation = z.infer<typeof ConfirmationSchema>;

/** Boleta de honorarios (BHE/BTE) vinculada a un acuerdo (colección `receipts`). */
export const ReceiptSchema = DocBaseSchema.extend({
  tipo: z.enum(["BHE", "BTE"]),
  folio: z.string().min(1).max(40),
  fechaEmision: FechaSchema,
  agreementId: IdSchema.optional(),
  periodo: z.object({ desde: FechaSchema, hasta: FechaSchema }).optional(),
  bruto: ClpPositivoSchema,
  retencion: ClpPositivoSchema,
  liquido: ClpPositivoSchema,
  /** Tasa en puntos básicos (1525 = 15,25 %). Fuente: Ley 21.133. */
  tasaBp: z.number().int().min(0).max(10000),
  conRetencion: z.boolean(),
  origen: z.enum(["mock", "rcv_archivo", "manual"]),
  /**
   * Blind index del RUT del emisor (HMAC `rut:v1:` con el pepper de blind index, el
   * mismo de la cuenta de cobro). El PayOut exige que calce con `titularRutIndex` de
   * la cuenta de destino (ADR-0008 §4); si falta, el PayOut se rechaza (falla cerrado).
   */
  emisorRutIndex: BlindIndexSchema.optional(),
  cruce: z
    .object({
      estado: z.enum(["calza", "no_calza", "sin_acuerdo"]),
      diferencias: z.array(z.string().max(300)),
    })
    .optional(),
});
export type Receipt = z.infer<typeof ReceiptSchema>;
