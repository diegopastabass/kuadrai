import { z } from "zod";
import { BlindIndexSchema, ClpSchema, DocBaseSchema, FechaSchema, IdSchema, SealedBoxSchema } from "./common";

/** Movimiento de cartola (CSV/Excel/PDF subida por el usuario, o OpenFinanceProvider). */
export const BankMovementSchema = DocBaseSchema.extend({
  fecha: FechaSchema,
  /** Positivo = abono, negativo = cargo. */
  monto: ClpSchema,
  /**
   * Glosa con RUT y números de cuenta enmascarados en la ingesta (p. ej. "TRANSF DE ***-5 CTA ****1234").
   * La glosa cruda solo se guarda cifrada. Es dato, nunca instrucción (prompt injection).
   */
  glosaEnmascarada: z.string().max(300),
  glosaSealed: SealedBoxSchema.optional(),
  rutOrigenSealed: SealedBoxSchema.optional(),
  rutOrigenIndex: BlindIndexSchema.optional(),
  nombreOrigen: z.string().max(120).optional(),
  banco: z.string().max(60),
  cartolaId: IdSchema,
  categoria: z.string().max(60).optional(),
  estado: z.enum(["sin_conciliar", "propuesto", "conciliado", "ignorado"]),
});
export type BankMovement = z.infer<typeof BankMovementSchema>;

/** Match explicable entre movimientos y documentos/cobros (1:N, N:1, parciales). */
export const ReconciliationSchema = DocBaseSchema.extend({
  movementIds: z.array(IdSchema).min(1),
  objetivos: z
    .array(z.object({ tipo: z.enum(["charge", "taxDocument", "receipt"]), id: IdSchema, montoAplicado: ClpSchema }))
    .min(1),
  /** 0–100. ≥ 95 concilia solo; 60–94 pregunta; < 60 revisión manual (README). */
  confianza: z.number().int().min(0).max(100),
  justificacion: z.array(z.string().max(300)).min(1),
  origen: z.enum(["auto", "usuario", "regla"]),
  estado: z.enum(["propuesto", "confirmado", "rechazado"]),
});
export type Reconciliation = z.infer<typeof ReconciliationSchema>;

/** Regla aprendida ("los abonos de ACME SPA son de Constructora Sur"). */
export const ReconciliationRuleSchema = DocBaseSchema.extend({
  patron: z.string().min(1).max(200),
  contraparteId: IdSchema,
  vecesAplicada: z.number().int().nonnegative(),
});
export type ReconciliationRule = z.infer<typeof ReconciliationRuleSchema>;
