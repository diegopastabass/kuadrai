import "server-only";
/**
 * Núcleo del webhook de WhatsApp (T-45), compartido por el route handler
 * `POST /api/whatsapp/webhook` y por el simulador del emulador, para que los dos
 * recorran el MISMO camino: firma sobre el cuerpo crudo → parseo → idempotencia
 * por wamid → procesamiento.
 */
import type { MessagingChannel } from "@kuadrai/shared";
import { crearLimitador, type Limitador } from "../payouts/politica";
import { procesarMensajeEntrante, type ResultadoProcesar } from "./procesar";

/** Tamaño máximo del cuerpo (64 KB). */
export const MAX_BYTES_WEBHOOK_WA = 64 * 1024;
/** Rate limit amplio por instancia ANTES de autenticar. */
export const MAX_WEBHOOK_WA_PREVIO_POR_MINUTO = 600;
/** Rate limit acotado por instancia DESPUÉS de verificar la firma. */
export const MAX_WEBHOOK_WA_AUTENTICO_POR_MINUTO = 120;

const CLAVE_PREVIO = Symbol.for("kuadrai.whatsapp.limitadorWebhook.previo");
const CLAVE_AUTENTICO = Symbol.for("kuadrai.whatsapp.limitadorWebhook.autentico");
type GlobalConLimitadores = typeof globalThis & { [CLAVE_PREVIO]?: Limitador; [CLAVE_AUTENTICO]?: Limitador };

export function limitadorPrevioWa(): Limitador {
  const g = globalThis as GlobalConLimitadores;
  g[CLAVE_PREVIO] ??= crearLimitador(MAX_WEBHOOK_WA_PREVIO_POR_MINUTO);
  return g[CLAVE_PREVIO];
}

export function limitadorAutenticoWa(): Limitador {
  const g = globalThis as GlobalConLimitadores;
  g[CLAVE_AUTENTICO] ??= crearLimitador(MAX_WEBHOOK_WA_AUTENTICO_POR_MINUTO);
  return g[CLAVE_AUTENTICO];
}

/** Lee el cuerpo como texto con tope. `null` si supera `max` (se corta la lectura). */
export async function leerCuerpoLimitado(cuerpo: ReadableStream<Uint8Array> | null, max = MAX_BYTES_WEBHOOK_WA): Promise<string | null> {
  if (!cuerpo) return "";
  const lector = cuerpo.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await lector.cancel().catch(() => undefined);
      return null;
    }
    partes.push(value);
  }
  return Buffer.concat(partes).toString("utf8");
}

export type ResultadoWebhookWa =
  | { tipo: "rechazado"; motivo: "firma_ausente" | "firma_invalida" | "cuerpo_invalido" }
  | { tipo: "limite" }
  | { tipo: "procesado"; resultados: ResultadoProcesar[] };

const nombreError = (e: unknown) => (e instanceof Error ? e.name : "desconocido");

/**
 * Verifica y procesa un webhook. `aplicarLimite` (route handler) aplica el cupo
 * acotado después de autenticar. Nunca lanza por el contenido; los errores se
 * loguean solo con su nombre.
 */
export async function manejarWebhookWhatsApp(
  canal: MessagingChannel,
  cuerpoCrudo: string,
  firma: string | null,
  opciones: { aplicarLimite?: boolean } = {},
): Promise<ResultadoWebhookWa> {
  const parseado = await canal.parsearEntrante(cuerpoCrudo, firma);
  if (!parseado.ok) return { tipo: "rechazado", motivo: parseado.motivo };
  if (opciones.aplicarLimite && !limitadorAutenticoWa().permitir(Date.now())) return { tipo: "limite" };
  const resultados: ResultadoProcesar[] = [];
  for (const m of parseado.mensajes) {
    try {
      resultados.push(await procesarMensajeEntrante(m, canal));
    } catch (e) {
      console.error("whatsapp: fallo al procesar un mensaje", nombreError(e));
    }
  }
  return { tipo: "procesado", resultados };
}
