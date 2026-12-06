import {
  BotonesRespuestaSchema,
  LARGO_MAXIMO_TEXTO_WA,
  MensajeEntranteSchema,
  type BotonRespuesta,
  type MensajeEntrante,
  type ResultadoEntrante,
} from "@kuadrai/shared";
import { verificarFirmaWhatsApp } from "./firma";

/**
 * Formato de la WhatsApp Cloud API (webhook `entry[].changes[].value.messages[]`
 * y `POST /{phone_number_id}/messages`). Lo comparten el mock y el adaptador
 * real, para que el simulador recorra el mismo camino de código que Meta.
 */

/** Tope de mensajes normalizados por webhook (Meta manda pocos; el resto se descarta). */
export const MAX_MENSAJES_POR_WEBHOOK = 20;
/** Largo máximo del cuerpo de un mensaje interactivo (límite de Meta). */
export const LARGO_MAXIMO_CUERPO_INTERACTIVO = 1024;

type Objeto = Record<string, unknown>;
const esObjeto = (v: unknown): v is Objeto => typeof v === "object" && v !== null && !Array.isArray(v);
const texto = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined);

/** Un mensaje de Meta → mensaje normalizado, o `null` si no se entiende (se descarta). */
function normalizarMensaje(m: unknown): MensajeEntrante | null {
  if (!esObjeto(m)) return null;
  const wamid = texto(m.id, 256);
  const desde = typeof m.from === "string" ? m.from : undefined;
  const segundos = typeof m.timestamp === "string" && /^\d{1,12}$/.test(m.timestamp) ? Number(m.timestamp) : NaN;
  if (!wamid || !desde || !Number.isSafeInteger(segundos)) return null;
  const base = { wamid, desde, ts: segundos * 1000 };
  let extra: Partial<MensajeEntrante> = {};
  switch (m.type) {
    case "text":
      if (!esObjeto(m.text)) return null;
      extra = { texto: texto(m.text.body, LARGO_MAXIMO_TEXTO_WA) };
      if (!extra.texto) return null;
      break;
    case "interactive": {
      const r = esObjeto(m.interactive) && m.interactive.type === "button_reply" ? m.interactive.button_reply : undefined;
      if (!esObjeto(r)) return null;
      extra = { botonId: texto(r.id, 256), botonTitulo: texto(r.title, 20) };
      if (!extra.botonId) return null;
      break;
    }
    case "button": // respuesta rápida de una plantilla
      if (!esObjeto(m.button)) return null;
      extra = { botonId: texto(m.button.payload, 256), botonTitulo: texto(m.button.text, 20) };
      if (!extra.botonId) return null;
      break;
    case "image":
    case "document": {
      const media = m[m.type];
      extra = { adjunto: m.type === "image" ? "imagen" : "documento" };
      const caption = esObjeto(media) ? texto(media.caption, LARGO_MAXIMO_TEXTO_WA) : undefined;
      if (caption) extra.texto = caption;
      break;
    }
    default:
      // Audio, ubicación, stickers…: se conservan sin contenido (se responde con ayuda).
      break;
  }
  const limpio = Object.fromEntries(Object.entries({ ...base, ...extra }).filter(([, v]) => v !== undefined));
  const r = MensajeEntranteSchema.safeParse(limpio);
  return r.success ? r.data : null;
}

/**
 * Normaliza un payload ya autenticado. Solo `object = whatsapp_business_account`
 * y `field = messages`; si se indica `phoneNumberId`, descarta los cambios de
 * otro número. Los estados de entrega (`statuses`) se ignoran.
 */
export function normalizarPayloadMeta(json: unknown, phoneNumberId?: string): ResultadoEntrante {
  if (!esObjeto(json) || json.object !== "whatsapp_business_account" || !Array.isArray(json.entry)) {
    return { ok: false, motivo: "cuerpo_invalido" };
  }
  const mensajes: MensajeEntrante[] = [];
  for (const entry of json.entry) {
    if (!esObjeto(entry) || !Array.isArray(entry.changes)) continue;
    for (const change of entry.changes) {
      if (!esObjeto(change) || change.field !== "messages" || !esObjeto(change.value)) continue;
      const value = change.value;
      if (phoneNumberId !== undefined) {
        const meta = esObjeto(value.metadata) ? value.metadata.phone_number_id : undefined;
        if (meta !== phoneNumberId) continue;
      }
      if (!Array.isArray(value.messages)) continue;
      for (const m of value.messages) {
        if (mensajes.length >= MAX_MENSAJES_POR_WEBHOOK) break;
        const n = normalizarMensaje(m);
        if (n) mensajes.push(n);
      }
    }
  }
  return { ok: true, mensajes };
}

/** Verifica la firma sobre el cuerpo crudo y, solo si calza, parsea y normaliza. */
export function parsearWebhookMeta(secreto: string, cuerpoCrudo: string, firma: string | null, phoneNumberId?: string): ResultadoEntrante {
  if (firma === null || firma.trim() === "") return { ok: false, motivo: "firma_ausente" };
  if (!verificarFirmaWhatsApp(secreto, cuerpoCrudo, firma)) return { ok: false, motivo: "firma_invalida" };
  let json: unknown;
  try {
    json = JSON.parse(cuerpoCrudo);
  } catch {
    return { ok: false, motivo: "cuerpo_invalido" };
  }
  return normalizarPayloadMeta(json, phoneNumberId);
}

export interface EntradaPayloadSimulado {
  phoneNumberId: string;
  desde: string;
  wamid: string;
  /** ms */
  ts: number;
  texto?: string;
  boton?: { id: string; titulo: string };
}

/** Arma un webhook con la forma exacta de Meta (lo usa el simulador del emulador). */
export function construirPayloadEntranteMeta(e: EntradaPayloadSimulado): Objeto {
  const mensaje: Objeto = { from: e.desde, id: e.wamid, timestamp: String(Math.floor(e.ts / 1000)) };
  if (e.boton) {
    mensaje.type = "interactive";
    mensaje.interactive = { type: "button_reply", button_reply: { id: e.boton.id, title: e.boton.titulo } };
  } else {
    mensaje.type = "text";
    mensaje.text = { body: e.texto ?? "" };
  }
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "0",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "0", phone_number_id: e.phoneNumberId },
              messages: [mensaje],
            },
          },
        ],
      },
    ],
  };
}

/** Cuerpo de `POST /{phone_number_id}/messages` para texto. */
export function cuerpoEnvioTexto(destino: string, cuerpo: string): Objeto {
  return { messaging_product: "whatsapp", recipient_type: "individual", to: destino, type: "text", text: { preview_url: false, body: cuerpo } };
}

/** Cuerpo de `POST /{phone_number_id}/messages` para un reply con botones. */
export function cuerpoEnvioBotones(destino: string, cuerpo: string, botones: BotonRespuesta[]): Objeto {
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: destino,
    type: "interactive",
    interactive: {
      type: "button",
      body: { text: cuerpo },
      action: { buttons: botones.map((b) => ({ type: "reply", reply: { id: b.id, title: b.titulo } })) },
    },
  };
}

const DESTINO = /^[1-9]\d{7,14}$/;

/** Validación común de envíos (mock y real). Devuelve `null` si algo no calza. */
export function validarEnvio(destino: unknown, cuerpo: unknown, botones?: unknown): { destino: string; cuerpo: string; botones?: BotonRespuesta[] } | null {
  if (typeof destino !== "string" || !DESTINO.test(destino)) return null;
  const max = botones === undefined ? LARGO_MAXIMO_TEXTO_WA : LARGO_MAXIMO_CUERPO_INTERACTIVO;
  if (typeof cuerpo !== "string" || cuerpo.trim().length === 0 || cuerpo.length > max) return null;
  if (botones === undefined) return { destino, cuerpo };
  const b = BotonesRespuestaSchema.safeParse(botones);
  if (!b.success) return null;
  if (new Set(b.data.map((x) => x.id)).size !== b.data.length) return null;
  return { destino, cuerpo, botones: b.data };
}
