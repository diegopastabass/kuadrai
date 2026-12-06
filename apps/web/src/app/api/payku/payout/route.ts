/**
 * POST /api/payku/payout?t=<firma> — `url_notify` de un PayOut de Payku (ADR-0008 §7).
 *
 * El payload no viene firmado, así que cada payout registra su propio secreto en
 * la URL: `t = HMAC(subclave:payku-payout-notify:v1, "payku-payout-notify:v1:" + order)`.
 * El handler:
 * 1. corta cuerpos de más de 8 KB (400) y aplica un rate limit amplio por instancia
 *    ANTES de autenticar (600/min → 429), para no permitir agotar el cupo sin credenciales;
 * 2. del cuerpo toma solo `order` e `identifier_payout` (nunca `customer` ni `status`);
 * 3. valida `t` contra `order` en tiempo constante; si no calza, 200 genérico sin hacer nada.
 *    Con `t` válido aplica un segundo rate limit estrecho (60/min → 429);
 * 4. SIEMPRE reconsulta `GET /api/payoutv3/{id}` antes de aplicar
 *    (`procesarNotificacionPayout`, que además audita `payout.notificacion`):
 *    el estado del payload nunca se usa;
 * 5. es idempotente (un payout terminal no se reconsulta) y responde el mismo 200
 *    genérico también para duplicados.
 *
 * Excepción al patrón DAL: no hay sesión (lo llama Payku). Actor de auditoría
 * `{ tipo: "webhook", id: "payku-payout" }`. Logs sin cuerpo ni datos personales.
 */
import { NextResponse, type NextRequest } from "next/server";
import { pepperTokens } from "@/lib/crypto/sealer";
import { MAX_BYTES_WEBHOOK, leerTextoLimitado } from "@/lib/data/cobros/webhook";
import { procesarNotificacionPayout } from "@/lib/data/payouts/estados";
import {
  MAX_NOTIFICACIONES_AUTENTICAS_POR_MINUTO,
  MAX_NOTIFICACIONES_PREVIAS_POR_MINUTO,
  crearLimitador,
  notificacionPayoutAutentica,
  type Limitador,
} from "@/lib/data/payouts/politica";
import { parsearNotificacionPayout } from "@/lib/data/payouts/webhook";

const SIN_CACHE = { "Cache-Control": "no-store" };

const CLAVE_PREVIO = Symbol.for("kuadrai.payouts.limitadorWebhook.previo");
const CLAVE_AUTENTICO = Symbol.for("kuadrai.payouts.limitadorWebhook.autentico");
type GlobalConLimitadores = typeof globalThis & { [CLAVE_PREVIO]?: Limitador; [CLAVE_AUTENTICO]?: Limitador };
function limitadorPrevio(): Limitador {
  const g = globalThis as GlobalConLimitadores;
  g[CLAVE_PREVIO] ??= crearLimitador(MAX_NOTIFICACIONES_PREVIAS_POR_MINUTO);
  return g[CLAVE_PREVIO];
}
function limitadorAutentico(): Limitador {
  const g = globalThis as GlobalConLimitadores;
  g[CLAVE_AUTENTICO] ??= crearLimitador(MAX_NOTIFICACIONES_AUTENTICAS_POR_MINUTO);
  return g[CLAVE_AUTENTICO];
}

function demasiadas(): NextResponse {
  return NextResponse.json({ error: "Demasiadas solicitudes" }, { status: 429, headers: { ...SIN_CACHE, "Retry-After": "60" } });
}

function recibido(): NextResponse {
  return NextResponse.json({ recibido: true }, { status: 200, headers: SIN_CACHE });
}

function nombreError(e: unknown): string {
  return e instanceof Error ? e.name : "desconocido";
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const largo = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(largo) && largo > MAX_BYTES_WEBHOOK) {
    return NextResponse.json({ error: "Solicitud inválida" }, { status: 400, headers: SIN_CACHE });
  }
  if (!limitadorPrevio().permitir(Date.now())) return demasiadas();

  let texto: string | null;
  try {
    texto = await leerTextoLimitado(request.body);
  } catch {
    return recibido();
  }
  if (texto === null) return recibido();
  const notificacion = parsearNotificacionPayout(texto, request.headers.get("content-type"));
  if (!notificacion) return recibido();

  let autentica = false;
  try {
    autentica = notificacionPayoutAutentica(pepperTokens(), notificacion.order, request.nextUrl.searchParams.get("t"));
  } catch (e) {
    console.error("webhook payout: configuración incompleta", nombreError(e));
  }
  if (!autentica) return recibido();
  if (!limitadorAutentico().permitir(Date.now())) return demasiadas();

  try {
    await procesarNotificacionPayout(notificacion.order, notificacion.identifierPayout, { actor: { tipo: "webhook", id: "payku-payout" } });
  } catch (e) {
    console.error("webhook payout: fallo al procesar", nombreError(e));
  }
  return recibido();
}
