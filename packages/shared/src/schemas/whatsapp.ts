import { z } from "zod";
import { BlindIndexSchema, ClpPositivoSchema, DocBaseSchema, IdSchema, InstanteSchema, SealedBoxSchema } from "./common";

/**
 * Canal WhatsApp (T-45). Por ahora SOLO mock: nada llama a Meta.
 *
 * Todas estas colecciones están en `SERVER_ONLY_COLLECTIONS`: solo las lee y
 * escribe el Admin SDK. Privacidad:
 * - el teléfono nunca queda en claro: va sellado (AES-256-GCM, AAD = uid + ruta)
 *   y se busca por blind index con dominio propio `tel:v1:` + solo dígitos;
 * - el contenido de los mensajes (texto y botones) va sellado;
 * - los códigos de vinculación y los tokens de propuesta se guardan como HMAC.
 */

/** Dígitos del número en formato E.164 sin "+" (p. ej. 56912345678). */
export const TelefonoE164DigitosSchema = z.string().regex(/^[1-9]\d{7,14}$/);

/** Vínculo activo teléfono ↔ uid. Id del documento = `telefonoIndex` (un número, un dueño). */
export const WaVinculoSchema = DocBaseSchema.extend({
  telefonoIndex: BlindIndexSchema,
  /** "+569…" sellado con AAD `uid:waVinculos/{telefonoIndex}`. */
  telefonoSealed: SealedBoxSchema,
  estado: z.literal("activo"),
  vinculadoEn: InstanteSchema,
});
export type WaVinculo = z.infer<typeof WaVinculoSchema>;

/** Vinculación pendiente. Id del documento = uid (una a la vez por persona). */
export const WaVinculacionSchema = DocBaseSchema.extend({
  telefonoIndex: BlindIndexSchema,
  /** "+569…" sellado con AAD `uid:waVinculaciones/{uid}`. */
  telefonoSealed: SealedBoxSchema,
  /** HMAC del código de 6 dígitos (nunca el código). */
  codigoHash: z.string().regex(/^[0-9a-f]{64}$/),
  expiraEn: InstanteSchema,
  intentos: z.number().int().min(0).max(5),
});
export type WaVinculacion = z.infer<typeof WaVinculacionSchema>;

export const BotonWaSchema = z.object({
  id: z.string().min(1).max(256),
  titulo: z.string().min(1).max(20),
});

/** Contenido de un mensaje (se guarda SELLADO como JSON en `contenidoSealed`). */
export const ContenidoMensajeWaSchema = z.object({
  texto: z.string().max(4096).optional(),
  botones: z.array(BotonWaSchema).max(3).optional(),
  /** Título del botón que la persona tocó (mensajes entrantes). */
  botonTitulo: z.string().max(20).optional(),
});
export type ContenidoMensajeWa = z.infer<typeof ContenidoMensajeWaSchema>;

export const WaMensajeSchema = DocBaseSchema.extend({
  direccion: z.enum(["entrante", "saliente"]),
  /** JSON de `ContenidoMensajeWaSchema` sellado con AAD `uid:waMensajes/{id}`. */
  contenidoSealed: SealedBoxSchema,
  adjunto: z.enum(["imagen", "documento"]).optional(),
  /** Instante del mensaje (ms). */
  ts: InstanteSchema,
});
export type WaMensaje = z.infer<typeof WaMensajeSchema>;

/** Idempotencia del webhook: id = sha256 del wamid. Sin dueño (también para números no vinculados). */
export const WaEventoSchema = z.object({
  id: z.string().regex(/^[0-9a-f]{64}$/),
  creadoEn: InstanteSchema,
  /** Para una política de TTL de Firestore. */
  expiraEn: InstanteSchema,
});
export type WaEvento = z.infer<typeof WaEventoSchema>;

export const EstadoPropuestaWaSchema = z.enum(["pendiente", "confirmando", "confirmada", "cancelada", "fallida"]);

/**
 * Propuesta de venta por chat. El cobro se crea SOLO con el botón "Confirmar"
 * (token de un solo uso con TTL). Se guarda el texto sellado para reinterpretarlo
 * en el servidor al confirmar, y el total para verificar que calce.
 */
export const WaPropuestaSchema = DocBaseSchema.extend({
  telefonoIndex: BlindIndexSchema,
  textoSealed: SealedBoxSchema,
  total: ClpPositivoSchema.positive(),
  /** HMAC del token del botón (nunca el token). */
  tokenHash: z.string().regex(/^[0-9a-f]{64}$/),
  expiraEn: InstanteSchema,
  estado: EstadoPropuestaWaSchema,
  cobroId: IdSchema.optional(),
  usadaEn: InstanteSchema.optional(),
});
export type WaPropuesta = z.infer<typeof WaPropuestaSchema>;
