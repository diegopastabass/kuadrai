import type { BotonRespuesta, MensajeEnviado, MessagingChannel, ResultadoEntrante } from "@kuadrai/shared";
import { ErrorWhatsApp } from "./errores";
import { cuerpoEnvioBotones, cuerpoEnvioTexto, parsearWebhookMeta, validarEnvio } from "./meta";

/**
 * Adaptador de la WhatsApp Cloud API de Meta. EXISTE PERO ESTÁ DESACTIVADO
 * (T-45: por ahora solo mock, sin token). Falla cerrado salvo que TODO indique
 * el número de prueba de Meta:
 * - `WHATSAPP_ENV === "test"`;
 * - URL base exactamente `https://graph.facebook.com/v23.0`;
 * - en la plataforma, la bandera explícita `KUADRAI_WHATSAPP_REAL === "1"`;
 * - lista cerrada `WHATSAPP_DESTINATARIOS_PERMITIDOS` (dígitos E.164 separados
 *   por coma): solo se envía a esos números;
 * - token, `phone_number_id` y app secret presentes (si no, `configuracion`).
 *
 * En el emulador nunca se usa (la fábrica devuelve el mock). Solo dos cosas:
 * enviar texto o botones de respuesta. Sin plantillas, sin difusión, sin pagos.
 * Nunca loguea el token, el teléfono ni el texto. Corta redirects (el Bearer no
 * puede viajar a otro host) y tiene timeout de 10 s.
 */
export const WHATSAPP_GRAPH_ORIGEN = "https://graph.facebook.com/v23.0";
const TIMEOUT_POR_DEFECTO_MS = 10_000;
const MAX_BYTES_RESPUESTA = 16 * 1024;
const PHONE_NUMBER_ID = /^\d{5,20}$/;
const DESTINO = /^[1-9]\d{7,14}$/;

export interface EntornoWhatsApp {
  WHATSAPP_ENV?: string | undefined;
  KUADRAI_WHATSAPP_REAL?: string | undefined;
  WHATSAPP_DESTINATARIOS_PERMITIDOS?: string | undefined;
  K_SERVICE?: string | undefined;
  FIREBASE_APP_HOSTING?: string | undefined;
  /** Render (deploy de la demo, ADR-0010). */
  RENDER?: string | undefined;
}

/**
 * Lanza salvo que el entorno sea el de prueba de Meta. Devuelve la lista cerrada
 * de destinatarios (dígitos E.164).
 */
export function exigirEntornoTestWhatsApp(env: EntornoWhatsApp, baseUrl: string): ReadonlySet<string> {
  if (env.WHATSAPP_ENV !== "test") throw new ErrorWhatsApp("fuera_de_entorno_test");
  if (baseUrl !== WHATSAPP_GRAPH_ORIGEN) throw new ErrorWhatsApp("fuera_de_entorno_test");
  const enPlataforma = Boolean(env.K_SERVICE || env.FIREBASE_APP_HOSTING || env.RENDER);
  if (enPlataforma && env.KUADRAI_WHATSAPP_REAL !== "1") throw new ErrorWhatsApp("desactivado");
  const lista = (env.WHATSAPP_DESTINATARIOS_PERMITIDOS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (lista.length === 0 || lista.length > 10 || lista.some((d) => !DESTINO.test(d))) throw new ErrorWhatsApp("configuracion");
  return new Set(lista);
}

export interface OpcionesCloudApiWhatsApp {
  token: string;
  phoneNumberId: string;
  appSecret: string;
  env: EntornoWhatsApp;
  /** Por defecto `WHATSAPP_GRAPH_ORIGEN`; cualquier otro valor lanza. */
  baseUrl?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export class CloudApiWhatsAppAdapter implements MessagingChannel {
  readonly nombre = "whatsapp-cloud" as const;
  readonly #token: string;
  readonly #phoneNumberId: string;
  readonly #appSecret: string;
  readonly #baseUrl: string;
  readonly #destinatarios: ReadonlySet<string>;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;

  constructor(o: OpcionesCloudApiWhatsApp) {
    const baseUrl = o.baseUrl ?? WHATSAPP_GRAPH_ORIGEN;
    this.#destinatarios = exigirEntornoTestWhatsApp(o.env, baseUrl);
    if (!o.token?.trim() || !o.appSecret?.trim() || !PHONE_NUMBER_ID.test(o.phoneNumberId ?? "")) throw new ErrorWhatsApp("configuracion");
    this.#token = o.token;
    this.#phoneNumberId = o.phoneNumberId;
    this.#appSecret = o.appSecret;
    this.#baseUrl = baseUrl;
    this.#fetch = o.fetch ?? globalThis.fetch;
    this.#timeoutMs = o.timeoutMs ?? TIMEOUT_POR_DEFECTO_MS;
  }

  /** Meta no ofrece claves de idempotencia: la deduplicación la hace quien llama (por wamid). */
  async enviarTexto(destino: string, texto: string): Promise<MensajeEnviado> {
    const v = validarEnvio(destino, texto);
    if (!v) throw new ErrorWhatsApp("entrada_invalida");
    return this.#enviar(v.destino, cuerpoEnvioTexto(v.destino, v.cuerpo));
  }

  async enviarBotones(destino: string, texto: string, botones: BotonRespuesta[]): Promise<MensajeEnviado> {
    const v = validarEnvio(destino, texto, botones);
    if (!v?.botones) throw new ErrorWhatsApp("entrada_invalida");
    return this.#enviar(v.destino, cuerpoEnvioBotones(v.destino, v.cuerpo, v.botones));
  }

  async parsearEntrante(cuerpoCrudo: string, firma: string | null): Promise<ResultadoEntrante> {
    return parsearWebhookMeta(this.#appSecret, cuerpoCrudo, firma, this.#phoneNumberId);
  }

  async #enviar(destino: string, cuerpo: Record<string, unknown>): Promise<MensajeEnviado> {
    if (!this.#destinatarios.has(destino)) throw new ErrorWhatsApp("destino_no_permitido");
    let respuesta: Response;
    try {
      respuesta = await this.#fetch(`${this.#baseUrl}/${this.#phoneNumberId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.#token}`, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(cuerpo),
        redirect: "error",
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (e) {
      throw new ErrorWhatsApp(e instanceof Error && e.name === "TimeoutError" ? "timeout" : "red");
    }
    const largo = Number(respuesta.headers.get("content-length") ?? "0");
    if (Number.isFinite(largo) && largo > MAX_BYTES_RESPUESTA) throw new ErrorWhatsApp("respuesta_invalida");
    let json: unknown;
    try {
      const t = await respuesta.text();
      if (t.length > MAX_BYTES_RESPUESTA) throw new Error("grande");
      json = JSON.parse(t);
    } catch {
      throw new ErrorWhatsApp(respuesta.ok ? "respuesta_invalida" : "http");
    }
    if (!respuesta.ok) throw new ErrorWhatsApp("http");
    const mensajes = (json as { messages?: unknown }).messages;
    const id = Array.isArray(mensajes) ? (mensajes[0] as { id?: unknown } | undefined)?.id : undefined;
    if (typeof id !== "string" || id.length === 0 || id.length > 256) throw new ErrorWhatsApp("respuesta_invalida");
    return { id };
  }
}
