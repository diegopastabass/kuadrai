import { z } from "zod";
import { TelefonoE164DigitosSchema } from "../schemas/whatsapp";

/**
 * Port de canal de mensajería (T-45). Implementaciones en
 * `@kuadrai/integrations/whatsapp`: `MockWhatsAppAdapter` (el que se usa) y
 * `CloudApiWhatsAppAdapter` (desactivado, solo número de prueba de Meta).
 *
 * El canal SOLO conversa: no hay métodos para pagar, transferir, cambiar una
 * cuenta de destino ni aprobar pagos. Todo lo que llega por `parsearEntrante` es
 * DATO NO CONFIABLE (RF-AGE-07): quien llama decide qué hacer con reglas
 * deterministas y nunca ejecuta lo que dice el texto.
 */
export interface MessagingChannel {
  readonly nombre: "whatsapp-mock" | "whatsapp-cloud";
  /** Texto libre (respuesta dentro de la ventana de 24 h). `idempotencia` evita duplicar el envío. */
  enviarTexto(destino: string, texto: string, opciones: OpcionesEnvio): Promise<MensajeEnviado>;
  /** Reply interactivo con 1 a 3 botones (WhatsApp no admite más). */
  enviarBotones(destino: string, texto: string, botones: BotonRespuesta[], opciones: OpcionesEnvio): Promise<MensajeEnviado>;
  /**
   * Verifica la firma (`X-Hub-Signature-256: sha256=<hex>`) sobre el cuerpo CRUDO
   * y, solo si calza, devuelve los mensajes normalizados. Ignora estados de entrega.
   */
  parsearEntrante(cuerpoCrudo: string, firma: string | null): Promise<ResultadoEntrante>;
}

export interface OpcionesEnvio {
  /** Clave estable de la respuesta (p. ej. "resp:" + hash del wamid). */
  idempotencia: string;
}

export const LARGO_MAXIMO_TEXTO_WA = 4096;
export const LARGO_MAXIMO_TITULO_BOTON = 20;
export const MAX_BOTONES_WA = 3;

export const BotonRespuestaSchema = z.object({
  id: z.string().min(1).max(256).regex(/^[\x21-\x7e]+$/),
  titulo: z.string().trim().min(1).max(LARGO_MAXIMO_TITULO_BOTON),
});
export type BotonRespuesta = z.infer<typeof BotonRespuestaSchema>;

export const BotonesRespuestaSchema = z.array(BotonRespuestaSchema).min(1).max(MAX_BOTONES_WA);

export const MensajeEnviadoSchema = z.object({
  /** Id del mensaje en el canal (wamid en Meta, "wamid.mock-…" en el mock). */
  id: z.string().min(1).max(256),
});
export type MensajeEnviado = z.infer<typeof MensajeEnviadoSchema>;

/** Mensaje entrante normalizado (cualquier otro campo del proveedor se descarta). */
export const MensajeEntranteSchema = z.object({
  wamid: z.string().min(1).max(256),
  /** Dígitos E.164 sin "+": nunca se loguea ni se guarda en claro. */
  desde: TelefonoE164DigitosSchema,
  texto: z.string().max(LARGO_MAXIMO_TEXTO_WA).optional(),
  botonId: z.string().max(256).optional(),
  botonTitulo: z.string().max(LARGO_MAXIMO_TITULO_BOTON).optional(),
  /** Imagen o documento adjunto (p. ej. un "comprobante"). El archivo no se descarga. */
  adjunto: z.enum(["imagen", "documento"]).optional(),
  /** Instante del mensaje en ms. */
  ts: z.number().int().nonnegative(),
});
export type MensajeEntrante = z.infer<typeof MensajeEntranteSchema>;

export type MotivoRechazoEntrante = "firma_ausente" | "firma_invalida" | "cuerpo_invalido";

export type ResultadoEntrante = { ok: true; mensajes: MensajeEntrante[] } | { ok: false; motivo: MotivoRechazoEntrante };
