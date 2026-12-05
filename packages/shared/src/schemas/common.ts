import { z } from "zod";
import { esRutValido, normalizarRut } from "../rut";

/** Monto en pesos chilenos: entero seguro (puede ser negativo en movimientos). */
export const ClpSchema = z.number().int().safe();
/** Monto en pesos chilenos que no puede ser negativo (cobros, tarifas, topes). */
export const ClpPositivoSchema = ClpSchema.nonnegative();

/** RUT validado con módulo 11 y normalizado a "12345678-5". */
export const RutSchema = z
  .string()
  .refine(esRutValido, { message: "RUT inválido" })
  .transform((r) => normalizarRut(r) as string);

/** Fecha calendario "YYYY-MM-DD" (sin hora, zona America/Santiago). */
export const FechaSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha YYYY-MM-DD");

/** Instante en milisegundos desde epoch (Firestore lo guarda como number). */
export const InstanteSchema = z.number().int().nonnegative();

export const IdSchema = z.string().min(1).max(128);

/**
 * Campo cifrado con envelope encryption (packages/crypto, ADR-0003).
 * AAD = uid + ruta del documento. Nunca se guarda el texto plano.
 */
export const SealedBoxSchema = z.object({
  v: z.literal(1),
  ct: z.string(),
  iv: z.string(),
  tag: z.string(),
  wrappedDek: z.string(),
  kmsKeyVersion: z.string(),
});
export type SealedBox = z.infer<typeof SealedBoxSchema>;

/** Blind index HMAC-SHA256 + pepper (hex) para buscar por RUT sin descifrar. */
export const BlindIndexSchema = z.string().regex(/^[0-9a-f]{64}$/);

export const RolSchema = z.enum(["freelancer", "pyme", "contador"]);
export type Rol = z.infer<typeof RolSchema>;

/** Campos comunes de todo documento de un usuario. Lo escribe solo el servidor. */
export const DocBaseSchema = z.object({
  id: IdSchema,
  ownerUid: IdSchema,
  creadoEn: InstanteSchema,
  actualizadoEn: InstanteSchema,
});
