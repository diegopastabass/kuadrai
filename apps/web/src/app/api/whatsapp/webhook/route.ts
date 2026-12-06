/**
 * Webhook de WhatsApp (T-45). Por ahora SOLO con el canal simulado: en el
 * emulador el canal es el mock (secreto de demo); fuera de él, sin
 * `KUADRAI_WHATSAPP_REAL=1`, el canal falla cerrado y no se procesa nada.
 * T-53: el modo demo en la nube (`KUADRAI_DEMO=1`) NO abre este endpoint. El
 * secreto y el verify token de demo son públicos (están en el repo), así que en
 * la plataforma se rechazan (`canalWebhook`, `verifyTokenEsperado`); allí el mock
 * solo se alimenta desde el simulador con sesión (`simularMensajeEntrante`).
 *
 * GET  /api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…
 *      Verificación de Meta: el token se compara en tiempo constante; si calza,
 *      se devuelve el challenge (solo dígitos/letras, máx. 128) como texto.
 *
 * POST /api/whatsapp/webhook
 *  1. `Content-Length` > 64 KB → 413, y rate limit amplio por instancia ANTES de
 *     autenticar (600/min → 429);
 *  2. lee el cuerpo CRUDO con tope de 64 KB y verifica `X-Hub-Signature-256`
 *     (`sha256=<hex>`) sobre esos bytes; sin firma o con firma inválida no se
 *     procesa nada;
 *  3. con firma válida, rate limit acotado (120/min → 429);
 *  4. idempotencia por wamid (`tx.create` en `waEventos/{sha256}`) y
 *     procesamiento (`lib/data/whatsapp/procesar.ts`);
 *  5. responde 200 genérico (también con firma inválida o cuerpo ilegible: sin
 *     oráculo). Logs sin cuerpo, teléfono ni texto.
 *
 * Excepción al patrón DAL: no hay sesión (lo llama Meta o el simulador). La
 * identidad sale del número vinculado (blind index), nunca del cuerpo.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { canalWebhook, verifyTokenEsperado } from "@/lib/data/whatsapp/canal";
import { limitadorPrevioWa, leerCuerpoLimitado, manejarWebhookWhatsApp, MAX_BYTES_WEBHOOK_WA } from "@/lib/data/whatsapp/webhook";

const SIN_CACHE = { "Cache-Control": "no-store" };
const CHALLENGE = /^[A-Za-z0-9_-]{1,128}$/;

function recibido(): NextResponse {
  return NextResponse.json({ recibido: true }, { status: 200, headers: SIN_CACHE });
}

function demasiadas(): NextResponse {
  return NextResponse.json({ error: "Demasiadas solicitudes" }, { status: 429, headers: { ...SIN_CACHE, "Retry-After": "60" } });
}

function muyGrande(): NextResponse {
  return NextResponse.json({ error: "Solicitud demasiado grande" }, { status: 413, headers: SIN_CACHE });
}

function prohibido(): NextResponse {
  return NextResponse.json({ error: "No autorizado" }, { status: 403, headers: SIN_CACHE });
}

const nombreError = (e: unknown) => (e instanceof Error ? e.name : "desconocido");

/** Igualdad en tiempo constante de dos textos de cualquier largo (compara sus sha256). */
function igualesTiempoConstante(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a, "utf8").digest();
  const hb = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(ha, hb) && a.length === b.length;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const q = request.nextUrl.searchParams;
  const modo = q.get("hub.mode");
  const token = q.get("hub.verify_token");
  const challenge = q.get("hub.challenge");
  let esperado: string | null = null;
  try {
    esperado = verifyTokenEsperado();
  } catch (e) {
    console.error("webhook whatsapp: configuración incompleta", nombreError(e));
  }
  if (!esperado || modo !== "subscribe" || token === null || challenge === null || !CHALLENGE.test(challenge)) return prohibido();
  if (!igualesTiempoConstante(token, esperado)) return prohibido();
  return new NextResponse(challenge, { status: 200, headers: { ...SIN_CACHE, "Content-Type": "text/plain; charset=utf-8" } });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const largo = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(largo) && largo > MAX_BYTES_WEBHOOK_WA) return muyGrande();
  if (!limitadorPrevioWa().permitir(Date.now())) return demasiadas();

  let cuerpo: string | null;
  try {
    cuerpo = await leerCuerpoLimitado(request.body);
  } catch {
    return recibido();
  }
  if (cuerpo === null) return muyGrande();

  let canal;
  try {
    canal = canalWebhook();
  } catch (e) {
    console.error("webhook whatsapp: canal no disponible", nombreError(e));
    return recibido();
  }

  try {
    const r = await manejarWebhookWhatsApp(canal, cuerpo, request.headers.get("x-hub-signature-256"), { aplicarLimite: true });
    if (r.tipo === "limite") return demasiadas();
  } catch (e) {
    console.error("webhook whatsapp: fallo al procesar", nombreError(e));
  }
  return recibido();
}
