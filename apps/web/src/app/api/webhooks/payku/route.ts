/**
 * POST /api/webhooks/payku?c=<cobroId>&t=<firma> — `urlnotify` de Payku (docs/payku.md §5).
 *
 * Payku no documenta firma, así que cada cobro lleva su propio secreto en la URL
 * de notificación: `t = HMAC-SHA256(pepperTokens, "payku-notify:v1:" + c)`. Se
 * valida en tiempo constante ANTES de leer el cuerpo o tocar Firestore/Payku; si
 * no calza, se responde el mismo 200 genérico sin hacer nada.
 *
 * Con firma válida: el cobro se busca por `c` (nunca por el cuerpo), se
 * reconsulta `GET /api/transaction/{id}` con el id guardado (enfriamiento de 30 s)
 * y `verificarPago` decide, en una transacción con su auditoría
 * (`procesarNotificacionPayku`). Del cuerpo solo se usa `verification_key`.
 *
 * Excepción al patrón DAL: no hay sesión (lo llama Payku). Actor de auditoría
 * `{ tipo: "webhook", id: "payku" }`. Respuesta siempre 200 genérica (también
 * con cuerpo inválido), salvo `Content-Length` > 8 KB → 400 antes de mirar la
 * firma. Logs sin cuerpo ni datos personales.
 *
 * URL "de panel" (T-50, docs/payku-urls.md): si la notificación llega sin `c` ni
 * `t` (la URL genérica registrada en el panel de Payku), NO se lee el cuerpo ni
 * se procesa nada: mismo 200 genérico (Payku no documenta reintentos; un 4xx/5xx
 * podría hacerlo reintentar sin fin y no aporta nada, porque el cobro real llega
 * por su URL firmada). Solo se deja un log constante, sin PII, a lo más una vez
 * por minuto por instancia con el conteo acumulado (no se audita en Firestore:
 * sería una escritura gratis para cualquiera sin credenciales).
 */
import { NextResponse, type NextRequest } from "next/server";
// Rutas relativas (no `@/`): los tests de este handler corren en Vitest sin alias.
import { pepperTokens } from "../../../../lib/crypto/sealer";
import { procesarNotificacionPayku } from "../../../../lib/data/cobros/conciliacion";
import { notificacionAutentica } from "../../../../lib/data/cobros/politica";
import { obtenerProveedor } from "../../../../lib/data/cobros/proveedor";
import { depsConciliacionFirestore } from "../../../../lib/data/cobros/repositorio";
import { MAX_BYTES_WEBHOOK, leerTextoLimitado, parsearCuerpoWebhook } from "../../../../lib/data/cobros/webhook";

const SIN_CACHE = { "Cache-Control": "no-store" };

function recibido(): NextResponse {
  return NextResponse.json({ recibido: true }, { status: 200, headers: SIN_CACHE });
}

function invalido(): NextResponse {
  return NextResponse.json({ error: "Solicitud inválida" }, { status: 400, headers: SIN_CACHE });
}

const INTERVALO_LOG_PANEL_MS = 60_000;
const CLAVE_LOG_PANEL = Symbol.for("kuadrai.cobros.webhookPanel");
type EstadoLogPanel = { ultimo: number; pendientes: number };

/** Log mínimo y acotado de las notificaciones que llegan a la URL de panel (sin c/t). */
function registrarNotificacionDePanel(ahora: number = Date.now()): void {
  const g = globalThis as typeof globalThis & { [CLAVE_LOG_PANEL]?: EstadoLogPanel };
  const estado = (g[CLAVE_LOG_PANEL] ??= { ultimo: Number.NEGATIVE_INFINITY, pendientes: 0 });
  estado.pendientes++;
  if (ahora - estado.ultimo < INTERVALO_LOG_PANEL_MS) return;
  console.warn("webhook payku: notificación sin cobro firmado (URL de panel), ignorada", { cantidad: estado.pendientes });
  estado.ultimo = ahora;
  estado.pendientes = 0;
}

function nombreError(e: unknown): string {
  return e instanceof Error ? e.name : "desconocido";
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const largo = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(largo) && largo > MAX_BYTES_WEBHOOK) return invalido();

  const c = request.nextUrl.searchParams.get("c");
  const t = request.nextUrl.searchParams.get("t");
  if (c === null && t === null) {
    registrarNotificacionDePanel();
    return recibido();
  }
  let autentica = false;
  try {
    autentica = notificacionAutentica(pepperTokens(), c, t);
  } catch (e) {
    console.error("webhook payku: configuración incompleta", nombreError(e));
  }
  if (!autentica || !c) return recibido();

  // Cuerpo inválido o demasiado grande con firma válida: mismo 200 genérico, sin procesar
  // (el usuario puede reconsultar con "Actualizar estado").
  let texto: string | null;
  try {
    texto = await leerTextoLimitado(request.body);
  } catch {
    return recibido();
  }
  if (texto === null) return recibido();
  const cuerpo = parsearCuerpoWebhook(texto, request.headers.get("content-type"));
  if (!cuerpo) return recibido();

  try {
    await procesarNotificacionPayku(
      { cobroId: c, verificationKey: cuerpo.verification_key },
      depsConciliacionFirestore(obtenerProveedor(), { tipo: "webhook", id: "payku" }),
    );
  } catch (e) {
    console.error("webhook payku: fallo al procesar", nombreError(e));
  }
  return recibido();
}
