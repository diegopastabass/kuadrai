/**
 * Error del canal WhatsApp. El mensaje es un código estable y nunca incluye el
 * token, el teléfono, el texto ni la respuesta de Meta (logs sin datos personales).
 */
export type CodigoErrorWhatsApp =
  /** Faltan tokens, secreto, id del número o la lista de destinatarios. */
  | "configuracion"
  /** El adaptador real está apagado: falta `KUADRAI_WHATSAPP_REAL=1`. */
  | "desactivado"
  /** `WHATSAPP_ENV` no es `test` o la URL base no es exactamente la de Graph v23.0. */
  | "fuera_de_entorno_test"
  /** El destino no está en la lista cerrada de destinatarios de prueba. */
  | "destino_no_permitido"
  | "entrada_invalida"
  | "timeout"
  | "red"
  | "http"
  | "respuesta_invalida";

export class ErrorWhatsApp extends Error {
  readonly codigo: CodigoErrorWhatsApp;
  constructor(codigo: CodigoErrorWhatsApp) {
    super(`Error del canal WhatsApp: ${codigo}`);
    this.name = "ErrorWhatsApp";
    this.codigo = codigo;
  }
}
