import { z } from "zod";
import { BlindIndexSchema, ClpPositivoSchema, ClpSchema, DocBaseSchema, FechaSchema, IdSchema, InstanteSchema, SealedBoxSchema } from "./common";

// ---------- Fiado (§6.6) ----------
export const LedgerEntrySchema = z.object({
  id: IdSchema,
  tipo: z.enum(["cargo", "abono"]),
  monto: ClpPositivoSchema,
  detalle: z.string().max(200),
  chargeId: IdSchema.optional(),
  creadoEn: InstanteSchema,
});
/** Libreta de fiado por cliente. El saldo se actualiza solo en transacciones del servidor. */
export const LedgerSchema = DocBaseSchema.extend({
  clienteId: IdSchema,
  clienteNombre: z.string().max(120),
  saldo: ClpSchema,
  tope: ClpPositivoSchema.optional(),
  movimientos: z.array(LedgerEntrySchema),
});
export type Ledger = z.infer<typeof LedgerSchema>;

// ---------- Dividir gastos / cobro grupal ----------
export const SplitSchema = DocBaseSchema.extend({
  titulo: z.string().min(1).max(120),
  total: ClpPositivoSchema,
  modo: z.enum(["iguales", "personalizado"]),
  partes: z
    .array(
      z.object({
        nombre: z.string().min(1).max(80),
        /** Referencia al doc de alias (nunca el handle: puede ser un teléfono). */
        aliasId: IdSchema.optional(),
        monto: ClpPositivoSchema,
        chargeId: IdSchema.optional(),
        estado: z.enum(["pendiente", "pagado"]),
      }),
    )
    .min(2),
});
export type Split = z.infer<typeof SplitSchema>;

// ---------- Alias kuadrAI ----------
export const AliasSchema = DocBaseSchema.extend({
  /** Alias público "@camila" (en claro: no es dato de contacto). */
  handle: z.string().regex(/^@[a-z0-9_.]{3,30}$/).optional(),
  /** Alias por teléfono: dato de contacto → cifrado + blind index para resolverlo (AGENTS.md). */
  telefonoSealed: SealedBoxSchema.optional(),
  telefonoIndex: BlindIndexSchema.optional(),
  nombreVisible: z.string().min(1).max(80),
  /** Destino de pago cifrado: quien paga nunca lo ve. */
  destinoSealed: SealedBoxSchema,
  destinoUltimos4: z.string().regex(/^\d{4}$/),
  /** Titular del destino coincide con el RUT del dueño del alias. */
  verificado: z.boolean(),
  /** Tras un cambio de destino, pagos bloqueados hasta reconfirmar por otro canal. */
  cambioPendiente: z
    .object({ solicitadoEn: InstanteSchema, canalSolicitud: z.string().max(40), reconfirmadoEn: InstanteSchema.optional() })
    .optional(),
}).refine((a) => a.handle !== undefined || (a.telefonoSealed !== undefined && a.telefonoIndex !== undefined), {
  message: "El alias necesita @handle o teléfono cifrado con su índice",
});
export type Alias = z.infer<typeof AliasSchema>;

// ---------- Metas de ahorro ----------
export const SavingsGoalSchema = DocBaseSchema.extend({
  nombre: z.string().min(1).max(80),
  meta: ClpPositivoSchema,
  acumulado: ClpPositivoSchema,
  fechaObjetivo: FechaSchema.optional(),
  /** "bolsa_impuestos": meta automática del freelancer con lo no retenido. */
  automatica: z.enum(["bolsa_impuestos"]).optional(),
});
export type SavingsGoal = z.infer<typeof SavingsGoalSchema>;

// ---------- Consentimientos (SFA / Ley 21.719; docs/open-finance.md) ----------
export const ConsentSchema = DocBaseSchema.extend({
  tipo: z.enum(["open_finance", "geolocalizacion", "cartola_subida", "sii_archivo", "ia_procesamiento"]),
  institucion: z.string().max(120),
  finalidad: z.string().min(1).max(500),
  datos: z.array(z.string().max(60)).min(1),
  /** Vigencia máxima 36 meses (NCG 569). */
  vigenteHasta: FechaSchema,
  estado: z.enum(["pendiente", "autorizado", "rechazado", "expirado", "revocado"]),
  otorgadoEn: InstanteSchema.optional(),
  revocadoEn: InstanteSchema.optional(),
});
export type Consent = z.infer<typeof ConsentSchema>;

// ---------- Negociación entre agentes (ofertas estructuradas, nunca texto libre) ----------
export const OfertaSchema = z.object({
  ronda: z.number().int().min(1).max(10),
  de: z.enum(["freelancer", "pyme"]),
  tarifa: ClpPositivoSchema,
  unidad: z.enum(["hora", "dia", "proyecto"]),
  plazoDias: z.number().int().positive().max(365),
  creadoEn: InstanteSchema,
});
export type Oferta = z.infer<typeof OfertaSchema>;

export const NegotiationSchema = DocBaseSchema.extend({
  freelancerUid: IdSchema,
  pymeUid: IdSchema,
  servicio: z.string().min(1).max(200),
  mandatoFreelancerId: IdSchema,
  mandatoPymeId: IdSchema,
  maxRondas: z.number().int().min(1).max(10),
  ofertas: z.array(OfertaSchema),
  estado: z.enum(["en_curso", "acuerdo", "sin_acuerdo", "escalado"]),
  agreementId: IdSchema.optional(),
});
export type Negotiation = z.infer<typeof NegotiationSchema>;
