// Canal WhatsApp (T-45). Port en @kuadrai/shared (`MessagingChannel`).
// Por ahora SOLO mock: el adaptador de la Cloud API existe con guard fail-closed y queda desactivado.
// El canal solo conversa: no paga, no transfiere, no cambia cuentas ni aprueba pagos.
export { ErrorWhatsApp, type CodigoErrorWhatsApp } from "./errores";
export { firmarCuerpoWhatsApp, verificarFirmaWhatsApp, PREFIJO_FIRMA } from "./firma";
export {
  normalizarPayloadMeta,
  parsearWebhookMeta,
  construirPayloadEntranteMeta,
  cuerpoEnvioTexto,
  cuerpoEnvioBotones,
  MAX_MENSAJES_POR_WEBHOOK,
  LARGO_MAXIMO_CUERPO_INTERACTIVO,
  type EntradaPayloadSimulado,
} from "./meta";
export {
  MockWhatsAppAdapter,
  crearAlmacenWhatsAppMock,
  idSalienteMock,
  SECRETO_DEMO_WHATSAPP,
  VERIFY_TOKEN_DEMO_WHATSAPP,
  PHONE_NUMBER_ID_DEMO,
  type AlmacenWhatsAppMock,
  type MensajeSalienteMock,
  type OpcionesMockWhatsApp,
} from "./mock-adapter";
export {
  CloudApiWhatsAppAdapter,
  exigirEntornoTestWhatsApp,
  WHATSAPP_GRAPH_ORIGEN,
  type EntornoWhatsApp,
  type OpcionesCloudApiWhatsApp,
} from "./cloud-api-adapter";
export { crearMessagingChannel, esCanalMock, type EntornoFabricaWhatsApp, type OpcionesFabricaWhatsApp } from "./fabrica";
