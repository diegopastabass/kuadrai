/**
 * Entradas de las acciones de confirmación (Zod) y la forma de sus respuestas.
 * Sin `server-only`: los formularios del cliente importan tipos y textos.
 * El servidor vuelve a validar siempre.
 */
import { z } from "zod";
import { textoSeguro } from "../honorarios/esquemas";

/** Token del link: base64url de 32 bytes, sin relleno (43 caracteres). */
export const RE_TOKEN = /^[A-Za-z0-9_-]{43}$/;

const IdEntradaSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/, "Identificador inválido.");

/** Máximo de registros por link (un mes largo de días u horas). */
export const MAX_REGISTROS_POR_LINK = 62;
export const MAX_COMENTARIO = 1000;

const idsUnicos = (max: number) =>
  z
    .array(IdEntradaSchema)
    .min(1, "Elige al menos un día.")
    .max(max, `Puedes enviar hasta ${max} registros por link.`)
    .refine((ids) => new Set(ids).size === ids.length, { message: "Hay días repetidos." });

/** Freelancer: enviar al cliente los registros elegidos. */
export const EntradaEnviarSchema = z.object({ agreementId: IdEntradaSchema, entryIds: idsUnicos(MAX_REGISTROS_POR_LINK) }).strict();
export type EntradaEnviar = z.input<typeof EntradaEnviarSchema>;

export const TokenSchema = z.string().regex(RE_TOKEN);

/** Comentario del cliente: dato, no instrucción. Sin control ni bidi; admite saltos de línea. */
const comentario = textoSeguro(MAX_COMENTARIO, { permitirSaltos: true });

/** Cliente (sin cuenta): confirmar todo o una parte, u objetar con comentario. */
export const EntradaDecisionSchema = z.discriminatedUnion("tipo", [
  z
    .object({
      tipo: z.literal("confirmar"),
      entryIds: idsUnicos(MAX_REGISTROS_POR_LINK),
      comentario: comentario.optional(),
    })
    .strict(),
  z
    .object({
      tipo: z.literal("objetar"),
      comentario: comentario.pipe(z.string().min(1, "Cuéntale qué no calza: el comentario es obligatorio al objetar.")),
    })
    .strict(),
]);
export type EntradaDecision = z.input<typeof EntradaDecisionSchema>;

export type EstadoEnvio =
  | { estado: "inicial" }
  | { estado: "ok"; mensaje: string; enlace: string; venceEn: number; enviados: number }
  | { estado: "error"; errores: string[] };

export type EstadoDecision =
  | { estado: "inicial" }
  | { estado: "ok"; mensaje: string; confirmados: number; objetados: number }
  | { estado: "error"; errores: string[] };

export const ENVIO_INICIAL: EstadoEnvio = { estado: "inicial" };
export const DECISION_INICIAL: EstadoDecision = { estado: "inicial" };
