import {
  CobroCreadoSchema,
  CrearCobroInputSchema,
  EstadoCobroProveedorSchema,
  EstadoPaykuSchema,
  type CobroCreado,
  type CrearCobroInput,
  type EstadoCobroProveedor,
  type PaymentProvider,
} from "@kuadrai/shared";
import { ErrorPago } from "./errores";

/**
 * Adaptador PayIn de Payku (docs/payku.md, §6.0). SOLO crea cobros y consulta su
 * estado: no hay (ni puede haber) llamadas a wallet, payouts, escrow,
 * marketplace, suscripciones ni anulaciones. Las rutas salen de una allowlist
 * interna con método fijo; el id se valida antes de entrar al path, así que no
 * hay forma de construir otra URL. Estos endpoints no llevan `Sign`.
 *
 * Solo servidor: recibe el token público por constructor (la fábrica lo lee de
 * `process.env.PAYKU_PUBLIC_TOKEN`). Nunca llega al navegador ni al LLM.
 */

export const PAYKU_BASE_URL = {
  development: "https://des.payku.cl/api",
  production: "https://app.payku.cl/api",
} as const;

export interface EntornoPayku {
  PAYKU_ENV?: string | undefined;
  PAYKU_PERMITIR_PRODUCCION?: string | undefined;
}

/** Base URL según `PAYKU_ENV`. Producción exige además `PAYKU_PERMITIR_PRODUCCION === "true"`. */
export function resolverBaseUrlPayku(env: EntornoPayku): string {
  const ambiente = env.PAYKU_ENV ?? "development";
  if (ambiente === "development") return PAYKU_BASE_URL.development;
  if (ambiente === "production") {
    if (env.PAYKU_PERMITIR_PRODUCCION !== "true") throw new ErrorPago("produccion_bloqueada");
    return PAYKU_BASE_URL.production;
  }
  throw new ErrorPago("configuracion");
}

/** Id de transacción de Payku ("trx…"): sin `/`, `.`, `?` ni `%`, para que no altere la ruta. */
const ID_PROVEEDOR = /^[A-Za-z0-9_-]{1,80}$/;

/**
 * Allowlist de endpoints: la ÚNICA forma de armar una petición. `POST /transaction`
 * va SIN slash final (con slash es Marketplace, prohibido).
 */
const ENDPOINTS = {
  crearTransaccion: () => ({ metodo: "POST", ruta: "/transaction" }),
  consultarTransaccion: (id: string) => {
    if (!ID_PROVEEDOR.test(id)) throw new ErrorPago("id_invalido");
    return { metodo: "GET", ruta: `/transaction/${id}` };
  },
} as const;

type Endpoint = ReturnType<(typeof ENDPOINTS)[keyof typeof ENDPOINTS]>;

/** Medio de pago 99 = todos los habilitados en la cuenta (docs/payku.md §3). */
const PAGO_TODOS = 99;
const TIMEOUT_POR_DEFECTO_MS = 10_000;
const MIN_EXPIRACION_MS = 5 * 60_000;
/** Tope de la respuesta de Payku (las reales son de pocos KB). */
export const MAX_BYTES_RESPUESTA = 64 * 1024;

/** Lee el cuerpo cortando apenas pasa el tope (no confía en Content-Length). */
async function leerTextoConTope(respuesta: Response, maxBytes: number): Promise<string> {
  const largo = Number(respuesta.headers.get("content-length") ?? "0");
  if (Number.isFinite(largo) && largo > maxBytes) throw new ErrorPago("respuesta_invalida");
  if (!respuesta.body) return "";
  const lector = respuesta.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await lector.cancel().catch(() => undefined);
      throw new ErrorPago("respuesta_invalida");
    }
    partes.push(value);
  }
  return Buffer.concat(partes).toString("utf8");
}

type Objeto = Record<string, unknown>;
const esObjeto = (v: unknown): v is Objeto => typeof v === "object" && v !== null && !Array.isArray(v);
const texto = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/**
 * `amount` llega como string: lo convierte a entero CLP seguro o lanza error.
 * Acepta "18000" (y "18000.00", que es entero exacto); rechaza decimales, signos,
 * exponentes, espacios y valores fuera de rango.
 */
export function parsearMontoPayku(valor: unknown): number {
  let n: number;
  if (typeof valor === "number") {
    n = valor;
  } else if (typeof valor === "string" && /^\d{1,15}(\.0{1,2})?$/.test(valor)) {
    n = Number(valor.split(".")[0]);
  } else {
    throw new ErrorPago("respuesta_invalida");
  }
  if (!Number.isSafeInteger(n) || n <= 0) throw new ErrorPago("respuesta_invalida");
  return n;
}

/** `YYYY-MM-DD HH:mm:ss` en hora de Santiago (formato que exige `expired`). */
export function formatearExpiracionSantiago(instante: number): string {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santiago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(instante));
  const p = (t: Intl.DateTimeFormatPartTypes) => partes.find((x) => x.type === t)?.value ?? "00";
  return `${p("year")}-${p("month")}-${p("day")} ${p("hour")}:${p("minute")}:${p("second")}`;
}

export interface OpcionesPaykuAdapter {
  /** Token público de Payku (Bearer). */
  token: string;
  env: EntornoPayku;
  fetch?: typeof fetch;
  timeoutMs?: number;
  ahora?: () => number;
}

export class PaykuAdapter implements PaymentProvider {
  readonly nombre = "payku" as const;
  readonly #token: string;
  readonly #baseUrl: string;
  /** Host del checkout esperado para el ambiente (des.payku.cl o app.payku.cl). */
  readonly #hostCheckout: string;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;
  readonly #ahora: () => number;

  constructor(opciones: OpcionesPaykuAdapter) {
    if (!opciones.token || opciones.token.trim() === "") throw new ErrorPago("configuracion");
    this.#token = opciones.token;
    this.#baseUrl = resolverBaseUrlPayku(opciones.env);
    this.#hostCheckout = new URL(this.#baseUrl).hostname;
    this.#fetch = opciones.fetch ?? globalThis.fetch;
    this.#timeoutMs = opciones.timeoutMs ?? TIMEOUT_POR_DEFECTO_MS;
    this.#ahora = opciones.ahora ?? Date.now;
  }

  async crearCobro(input: CrearCobroInput): Promise<CobroCreado> {
    const datos = CrearCobroInputSchema.safeParse(input);
    if (!datos.success) throw new ErrorPago("entrada_invalida");
    const c = datos.data;
    if (c.expiraEn !== undefined && c.expiraEn < this.#ahora() + MIN_EXPIRACION_MS) {
      throw new ErrorPago("entrada_invalida");
    }
    const cuerpo: Record<string, string | number> = {
      email: c.emailPagador,
      order: c.referencia,
      subject: c.asunto,
      amount: c.monto,
      currency: "CLP",
      payment: PAGO_TODOS,
      urlreturn: c.urlRetorno,
      ...(c.urlNotificacion ? { urlnotify: c.urlNotificacion } : {}),
      ...(c.expiraEn !== undefined ? { expired: formatearExpiracionSantiago(c.expiraEn) } : {}),
    };
    const json = await this.#pedir(ENDPOINTS.crearTransaccion(), cuerpo);
    if (!esObjeto(json)) throw new ErrorPago("respuesta_invalida");
    const creado = CobroCreadoSchema.safeParse({ providerId: texto(json.id), url: texto(json.url) });
    if (!creado.success || !ID_PROVEEDOR.test(creado.data.providerId)) throw new ErrorPago("respuesta_invalida");
    // El link que verá el cliente solo puede apuntar al checkout de Payku del ambiente.
    if (new URL(creado.data.url).hostname !== this.#hostCheckout) throw new ErrorPago("respuesta_invalida");
    return creado.data;
  }

  async consultarCobro(providerId: string): Promise<EstadoCobroProveedor> {
    const json = await this.#pedir(ENDPOINTS.consultarTransaccion(providerId));
    if (!esObjeto(json)) throw new ErrorPago("respuesta_invalida");
    const estado = EstadoPaykuSchema.safeParse(json.status);
    if (!estado.success) throw new ErrorPago("respuesta_invalida");
    // Moneda: si viene y no es CLP, no se puede representar → error (nunca concilia).
    // Si no viene (p. ej. antes de pagar), es CLP porque kuadrAI solo crea cobros en CLP.
    const pago = esObjeto(json.payment) ? json.payment : undefined;
    const moneda = json.currency ?? pago?.currency;
    if (moneda !== undefined && moneda !== null && (typeof moneda !== "string" || moneda.toUpperCase() !== "CLP")) {
      throw new ErrorPago("respuesta_invalida");
    }
    const claveVerificacion = pago?.verification_key;
    if (claveVerificacion !== undefined && claveVerificacion !== null && typeof claveVerificacion !== "string") {
      throw new ErrorPago("respuesta_invalida");
    }
    const orden = typeof json.order === "number" ? String(json.order) : texto(json.order);
    const resultado = EstadoCobroProveedorSchema.safeParse({
      providerId: texto(json.id),
      estado: estado.data,
      referencia: orden,
      monto: parsearMontoPayku(json.amount),
      moneda: "CLP",
      ...(claveVerificacion ? { verificationKey: claveVerificacion } : {}),
    });
    if (!resultado.success) throw new ErrorPago("respuesta_invalida");
    return resultado.data;
  }

  async #pedir(endpoint: Endpoint, cuerpo?: Record<string, string | number>): Promise<unknown> {
    let respuesta: Response;
    try {
      respuesta = await this.#fetch(`${this.#baseUrl}${endpoint.ruta}`, {
        method: endpoint.metodo,
        headers: {
          Authorization: `Bearer ${this.#token}`,
          Accept: "application/json",
          ...(cuerpo ? { "Content-Type": "application/json" } : {}),
        },
        ...(cuerpo ? { body: JSON.stringify(cuerpo) } : {}),
        // Un redirect podría llevar el Bearer a otro endpoint: se corta.
        redirect: "error",
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (e) {
      const nombre = (e as { name?: unknown } | null)?.name;
      throw new ErrorPago(nombre === "TimeoutError" || nombre === "AbortError" ? "timeout" : "red");
    }
    let json: unknown;
    try {
      json = JSON.parse(await leerTextoConTope(respuesta, MAX_BYTES_RESPUESTA));
    } catch (e) {
      if (e instanceof ErrorPago) throw e;
      throw new ErrorPago(respuesta.ok ? "respuesta_invalida" : "http");
    }
    // Payku responde muchos errores con HTTP 200 y `status: "failed"`.
    const status = (json as { status?: unknown } | null)?.status;
    if (status === "failed") throw new ErrorPago("rechazado_por_proveedor");
    if (!respuesta.ok) throw new ErrorPago("http");
    return json;
  }
}
