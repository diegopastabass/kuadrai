import { z } from "zod";
import { DocBaseSchema, IdSchema } from "./common";

/**
 * Evento de auditoría append-only con hash encadenado (§7).
 * `hash = sha256(prevHash + JSON canónico del evento sin hash)`. Sin datos personales en claro.
 */
export const AuditEventSchema = DocBaseSchema.extend({
  actor: z.object({ tipo: z.enum(["usuario", "agente", "sistema", "webhook"]), id: IdSchema }),
  accion: z.string().min(1).max(80),
  recurso: z.object({ coleccion: z.string().max(40), id: IdSchema }),
  resultado: z.enum(["ok", "rechazado", "error", "bloqueado"]),
  /** Sin datos personales: usar ids y códigos, nunca nombres, RUT ni montos con contraparte. */
  motivo: z.string().max(300).optional(),
  mandateId: IdSchema.optional(),
  traceId: z.string().max(64).optional(),
  prevHash: z.string().regex(/^[0-9a-f]{64}$/),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
});
export type AuditEvent = z.infer<typeof AuditEventSchema>;
