import { createHash } from "node:crypto";
import type { BotonRespuesta, MensajeEnviado, MessagingChannel, OpcionesEnvio, ResultadoEntrante } from "@kuadrai/shared";
import { ErrorWhatsApp } from "./errores";
import { firmarCuerpoWhatsApp } from "./firma";
import { parsearWebhookMeta, validarEnvio } from "./meta";

/**
 * Canal WhatsApp simulado (T-45). No llama a nadie: lo saliente queda en un
 * almacén inyectable (en web, la colección solo-servidor `waMensajes`) y lo
 * entrante se verifica con HMAC-SHA256 `sha256=<hex>`, igual que
 * `X-Hub-Signature-256`, pero con un secreto de DEMO. Así el simulador recorre
 * exactamente el mismo camino (firma → parseo → normalización) que un webhook real.
 *
 * El secreto de demo NO es secreto: solo sirve en el emulador (la fábrica y la
 * web nunca usan el mock fuera de él).
 */
export const SECRETO_DEMO_WHATSAPP = "kuadrai-demo-whatsapp-app-secret-no-es-real-0001";
/** `hub.verify_token` de la demo (GET de verificación en el emulador). */
export const VERIFY_TOKEN_DEMO_WHATSAPP = "kuadrai-demo-verify-token-no-es-real-0001";
/** `phone_number_id` ficticio del número de la empresa en la demo. */
export const PHONE_NUMBER_ID_DEMO = "100000000000001";

export interface MensajeSalienteMock {
  /** wamid simulado, estable por `idempotencia`. */
  id: string;
  destino: string;
  texto: string;
  botones?: BotonRespuesta[];
  idempotencia: string;
  ts: number;
}

export interface AlmacenWhatsAppMock {
  /** Guarda un saliente. Debe ser idempotente por `id`. */
  guardar(m: MensajeSalienteMock): Promise<void>;
}

/** Almacén en memoria (tests): ignora repetidos por `id`. */
export function crearAlmacenWhatsAppMock(): AlmacenWhatsAppMock & { readonly mensajes: MensajeSalienteMock[] } {
  const mensajes: MensajeSalienteMock[] = [];
  return {
    mensajes,
    async guardar(m) {
      if (!mensajes.some((x) => x.id === m.id)) mensajes.push(structuredClone(m));
    },
  };
}

export interface OpcionesMockWhatsApp {
  almacen?: AlmacenWhatsAppMock;
  /** Por defecto `SECRETO_DEMO_WHATSAPP`. */
  secreto?: string;
  phoneNumberId?: string;
  reloj?: () => number;
}

const IDEMPOTENCIA = /^[\x21-\x7e]{1,200}$/;

export function idSalienteMock(idempotencia: string): string {
  return `wamid.mock-${createHash("sha256").update(`wa-saliente:v1:${idempotencia}`).digest("hex").slice(0, 40)}`;
}

export class MockWhatsAppAdapter implements MessagingChannel {
  readonly nombre = "whatsapp-mock" as const;
  readonly almacen: AlmacenWhatsAppMock;
  readonly phoneNumberId: string;
  readonly #secreto: string;
  readonly #reloj: () => number;

  constructor(opciones: OpcionesMockWhatsApp = {}) {
    this.almacen = opciones.almacen ?? crearAlmacenWhatsAppMock();
    this.#secreto = opciones.secreto ?? SECRETO_DEMO_WHATSAPP;
    this.phoneNumberId = opciones.phoneNumberId ?? PHONE_NUMBER_ID_DEMO;
    this.#reloj = opciones.reloj ?? Date.now;
  }

  async enviarTexto(destino: string, texto: string, opciones: OpcionesEnvio): Promise<MensajeEnviado> {
    const v = validarEnvio(destino, texto);
    if (!v || !IDEMPOTENCIA.test(opciones?.idempotencia ?? "")) throw new ErrorWhatsApp("entrada_invalida");
    return this.#guardar({ destino: v.destino, texto: v.cuerpo, idempotencia: opciones.idempotencia });
  }

  async enviarBotones(destino: string, texto: string, botones: BotonRespuesta[], opciones: OpcionesEnvio): Promise<MensajeEnviado> {
    const v = validarEnvio(destino, texto, botones);
    if (!v?.botones || !IDEMPOTENCIA.test(opciones?.idempotencia ?? "")) throw new ErrorWhatsApp("entrada_invalida");
    return this.#guardar({ destino: v.destino, texto: v.cuerpo, botones: v.botones, idempotencia: opciones.idempotencia });
  }

  async parsearEntrante(cuerpoCrudo: string, firma: string | null): Promise<ResultadoEntrante> {
    return parsearWebhookMeta(this.#secreto, cuerpoCrudo, firma, this.phoneNumberId);
  }

  /** Firma un cuerpo simulado como lo haría Meta (solo para el simulador del emulador). */
  firmar(cuerpoCrudo: string): string {
    return firmarCuerpoWhatsApp(this.#secreto, cuerpoCrudo);
  }

  async #guardar(m: Omit<MensajeSalienteMock, "id" | "ts">): Promise<MensajeEnviado> {
    const id = idSalienteMock(m.idempotencia);
    await this.almacen.guardar({ ...m, id, ts: this.#reloj() });
    return { id };
  }
}
