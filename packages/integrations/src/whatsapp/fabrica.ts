import type { MessagingChannel } from "@kuadrai/shared";
import { CloudApiWhatsAppAdapter, type EntornoWhatsApp } from "./cloud-api-adapter";
import { ErrorWhatsApp } from "./errores";
import { MockWhatsAppAdapter, type AlmacenWhatsAppMock } from "./mock-adapter";

export interface EntornoFabricaWhatsApp extends EntornoWhatsApp {
  WHATSAPP_ACCESS_TOKEN?: string | undefined;
  WHATSAPP_PHONE_NUMBER_ID?: string | undefined;
  WHATSAPP_APP_SECRET?: string | undefined;
}

export interface OpcionesFabricaWhatsApp {
  /**
   * Usa el mock. Lo decide quien llama (en web: `pagosDemoPermitidos`, es decir,
   * solo en el emulador). Con esto se devuelve SIEMPRE el mock, aunque haya
   * tokens: la demo local nunca llama a Meta por accidente.
   */
  permitirMock?: boolean;
  almacenMock?: AlmacenWhatsAppMock;
  fetch?: typeof fetch;
}

/**
 * Elige el canal:
 * - `permitirMock` → `MockWhatsAppAdapter`;
 * - sin `KUADRAI_WHATSAPP_REAL === "1"` → `ErrorWhatsApp("desactivado")` (falla cerrado,
 *   también en la plataforma);
 * - con la bandera → `CloudApiWhatsAppAdapter`, que además exige `WHATSAPP_ENV=test`,
 *   la URL exacta de Graph v23.0, la lista cerrada de destinatarios y los tokens.
 */
export function crearMessagingChannel(env: EntornoFabricaWhatsApp, opciones: OpcionesFabricaWhatsApp = {}): MessagingChannel {
  if (opciones.permitirMock === true) return new MockWhatsAppAdapter(opciones.almacenMock ? { almacen: opciones.almacenMock } : {});
  if (env.KUADRAI_WHATSAPP_REAL !== "1") throw new ErrorWhatsApp("desactivado");
  return new CloudApiWhatsAppAdapter({
    token: env.WHATSAPP_ACCESS_TOKEN?.trim() ?? "",
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID?.trim() ?? "",
    appSecret: env.WHATSAPP_APP_SECRET?.trim() ?? "",
    env,
    ...(opciones.fetch ? { fetch: opciones.fetch } : {}),
  });
}

export function esCanalMock(c: MessagingChannel): c is MockWhatsAppAdapter {
  return c instanceof MockWhatsAppAdapter;
}
