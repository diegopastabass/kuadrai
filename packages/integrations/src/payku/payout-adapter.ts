import { firmarPayku, type ParametrosFirma } from "./payout-firma";

/**
 * Adaptador PayOut de Payku: SOLO sandbox (ADR-0008, docs/payku-payout-cl.md).
 *
 * - Falla cerrado fuera del sandbox: el constructor lanza si `PAYKU_ENV` no es
 *   `development`, si la URL base no es `https://des.payku.cl` o si corre en la
 *   plataforma (`K_SERVICE` / `FIREBASE_APP_HOSTING` / `RENDER`) sin `KUADRAI_PAYOUT_SANDBOX=1`.
 * - Solo dos endpoints, con método fijo: `POST /api/wallet/payout` y
 *   `GET /api/payoutv3/{id}`. Nada de withdraw, escrow ni marketplace.
 * - Timeout de 10 s. Un timeout, un error de red o una respuesta ilegible al
 *   crear lanzan `PayoutIncierto`: la plata pudo o no salir, así que NUNCA se
 *   reintenta solo (quien llama deja el payout en "incierto").
 * - Nunca loguea ni pone en errores la cuenta, el RUT, el nombre ni el email.
 *
 * Solo servidor: recibe los tokens por constructor; nunca llegan al navegador ni al LLM.
 */

export const PAYKU_SANDBOX_ORIGEN = "https://des.payku.cl";
export const RUTA_CREAR_PAYOUT = "/api/wallet/payout";
export const rutaConsultarPayout = (id: string) => `/api/payoutv3/${id}`;

/** Tope por payout mientras no exista segunda aprobación (ADR-0008 §8). */
export const MONTO_MAXIMO_PAYOUT_CLP = 300_000;
const TIMEOUT_POR_DEFECTO_MS = 10_000;
/** HTTP del POST en que la plata pudo haber salido: nunca se tratan como rechazo. */
const HTTP_INCIERTOS: ReadonlySet<number> = new Set([408, 409, 425]);
const MAX_BYTES_RESPUESTA = 64 * 1024;

export type CodigoErrorPayout =
  | "configuracion"
  | "fuera_de_sandbox"
  | "entrada_invalida"
  | "id_invalido"
  | "http"
  | "rechazado_por_proveedor"
  | "respuesta_invalida"
  | "no_encontrado"
  | "duplicado"
  | "incierto";

/** Error de payout. El mensaje es un código estable; `campo` (si viene) es el NOMBRE del campo, nunca su valor. */
export class ErrorPayout extends Error {
  readonly codigo: CodigoErrorPayout;
  readonly campo: string | undefined;
  constructor(codigo: CodigoErrorPayout, campo?: string) {
    super(`Error de payout: ${codigo}${campo ? ` (${campo})` : ""}`);
    this.name = "ErrorPayout";
    this.codigo = codigo;
    this.campo = campo;
  }
}

/** Timeout, error de red o respuesta ilegible: no se sabe si salió la plata. No se reintenta solo. */
export class PayoutIncierto extends ErrorPayout {
  constructor() {
    super("incierto");
    this.name = "PayoutIncierto";
  }
}

/** Estados que devuelve Payku para un payout (`GET /api/payoutv3/{id}`). */
export const ESTADOS_PAYKU_PAYOUT = ["pending", "processing", "success", "banking_error", "fraud_prevention"] as const;
export type EstadoPaykuPayout = (typeof ESTADOS_PAYKU_PAYOUT)[number];

export interface CuentaDestinoPayout {
  accountbank_name: string;
  /** RUT sin puntos ni guion, con DV (`111111111`). */
  accountbank_rut: string;
  /** Código de banco de 4 dígitos (`0001`, `0012`…). */
  accountbank_sbif: string;
  /** 1 Corriente · 2 Vista/Cuenta RUT · 3 Ahorro. */
  accountbank_type: "1" | "2" | "3";
  accountbank_num: string;
}

export interface CrearPayoutInput {
  /** Id del pago preparado (= id del documento `payouts/{id}`). */
  order: string;
  monto: number;
  email: string;
  subject: string;
  cuenta: CuentaDestinoPayout;
  urlNotify?: string | undefined;
}

export interface PayoutCreado {
  identificadorPayout: string;
  identificadorWallet?: string;
}

export interface EstadoPayoutConsultado {
  identificadorPayout: string;
  estado: EstadoPaykuPayout;
  /** `order` si Payku lo devuelve: quien llama debe compararlo con el id del payout. */
  order?: string;
  /** Monto si Payku lo devuelve (entero CLP): quien llama debe compararlo. */
  monto?: number;
  /** Payku trajo `reason_rejection`. El texto NO se propaga (puede traer datos del titular). */
  conMotivoRechazo: boolean;
}

/** Contrato común del adaptador real y del mock. */
export interface PayoutProvider {
  readonly nombre: "payku" | "mock";
  crearPayout(input: CrearPayoutInput): Promise<PayoutCreado>;
  consultarPayout(identificador: string): Promise<EstadoPayoutConsultado>;
}

// ------------------------------------------------------------------ Validación

/** `order`: ids de documento de kuadrAI (máx. 50 según la doc de Payku). */
export const ORDER_PAYOUT = /^[A-Za-z0-9_-]{1,50}$/;
/** `identifier_payout`: sin `/`, `.`, `?` ni `%`, para que no altere la ruta. */
export const ID_PAYOUT = /^[A-Za-z0-9_-]{1,80}$/;
const RUT_PAYKU = /^[0-9]{6,8}[0-9K]$/;
const SBIF = /^\d{4}$/;
const SBIF_BANCO_ESTADO = "0012";
const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

function dvRut(cuerpo: string): string {
  let suma = 0;
  let factor = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) {
    suma += Number(cuerpo[i]) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const r = 11 - (suma % 11);
  return r === 11 ? "0" : r === 10 ? "K" : String(r);
}

function textoValido(v: unknown, max: number): v is string {
  return typeof v === "string" && v.trim().length > 0 && v.length <= max && !CONTROL.test(v);
}

function esUrlNotifyValida(v: string): boolean {
  if (v.length > 600) return false;
  try {
    const u = new URL(v);
    if (u.username || u.password) return false;
    if (u.protocol === "https:") return true;
    return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

/**
 * Valida la entrada con los largos de la doc de Payku Chile y arma el cuerpo del
 * POST. Lanza `ErrorPayout("entrada_invalida", campo)` sin el valor.
 */
export function construirCuerpoPayout(input: CrearPayoutInput): Record<string, string | number> {
  const e = (campo: string) => new ErrorPayout("entrada_invalida", campo);
  if (typeof input !== "object" || input === null) throw e("input");
  const { order, monto, email, subject, cuenta, urlNotify } = input;
  if (typeof order !== "string" || !ORDER_PAYOUT.test(order)) throw e("order");
  if (typeof monto !== "number" || !Number.isSafeInteger(monto) || monto <= 0) throw e("amount");
  if (monto > MONTO_MAXIMO_PAYOUT_CLP) throw e("amount");
  if (!textoValido(email, 50) || !EMAIL.test(email)) throw e("email");
  if (!textoValido(subject, 200)) throw e("subject");
  if (typeof cuenta !== "object" || cuenta === null) throw e("cuenta");
  if (!textoValido(cuenta.accountbank_name, 180)) throw e("accountbank_name");
  const rut = cuenta.accountbank_rut;
  if (typeof rut !== "string" || !RUT_PAYKU.test(rut) || dvRut(rut.slice(0, -1)) !== rut.slice(-1)) throw e("accountbank_rut");
  if (typeof cuenta.accountbank_sbif !== "string" || !SBIF.test(cuenta.accountbank_sbif)) throw e("accountbank_sbif");
  if (cuenta.accountbank_type !== "1" && cuenta.accountbank_type !== "2" && cuenta.accountbank_type !== "3") throw e("accountbank_type");
  const num = cuenta.accountbank_num;
  const maxNum = cuenta.accountbank_sbif === SBIF_BANCO_ESTADO ? 12 : 200;
  if (typeof num !== "string" || !/^\d+$/.test(num) || num.length > maxNum) throw e("accountbank_num");
  if (urlNotify !== undefined && (typeof urlNotify !== "string" || !esUrlNotifyValida(urlNotify))) throw e("url_notify");
  return {
    email,
    subject,
    currency: "CLP",
    order,
    amount: monto,
    accountbank_name: cuenta.accountbank_name,
    accountbank_rut: rut,
    accountbank_sbif: cuenta.accountbank_sbif,
    accountbank_type: cuenta.accountbank_type,
    accountbank_num: num,
    ...(urlNotify !== undefined ? { url_notify: urlNotify } : {}),
  };
}

// ------------------------------------------------------------------ Guard de sandbox

export interface EntornoPayout {
  PAYKU_ENV?: string | undefined;
  KUADRAI_PAYOUT_SANDBOX?: string | undefined;
  K_SERVICE?: string | undefined;
  FIREBASE_APP_HOSTING?: string | undefined;
  /** Render (deploy de la demo, ADR-0010). */
  RENDER?: string | undefined;
}

/**
 * Lanza `ErrorPayout("fuera_de_sandbox")` salvo que TODO indique sandbox:
 * `PAYKU_ENV === "development"`, origen exacto `https://des.payku.cl` y, en la
 * plataforma, la bandera explícita `KUADRAI_PAYOUT_SANDBOX === "1"`.
 */
export function exigirSandboxPayout(env: EntornoPayout, baseUrl: string): void {
  if (env.PAYKU_ENV !== "development") throw new ErrorPayout("fuera_de_sandbox");
  if (baseUrl !== PAYKU_SANDBOX_ORIGEN) throw new ErrorPayout("fuera_de_sandbox");
  const enPlataforma = Boolean(env.K_SERVICE || env.FIREBASE_APP_HOSTING || env.RENDER);
  if (enPlataforma && env.KUADRAI_PAYOUT_SANDBOX !== "1") throw new ErrorPayout("fuera_de_sandbox");
}

// ------------------------------------------------------------------ Respuestas

type Objeto = Record<string, unknown>;
const esObjeto = (v: unknown): v is Objeto => typeof v === "object" && v !== null && !Array.isArray(v);

/** Monto de Payku (número o string entero) a entero CLP; `null` si no se puede. */
function montoEntero(v: unknown): number | null {
  let n: number;
  if (typeof v === "number") n = v;
  else if (typeof v === "string" && /^\d{1,15}(\.0{1,2})?$/.test(v)) n = Number(v.split(".")[0]);
  else return null;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

async function leerTextoConTope(respuesta: Response): Promise<string> {
  const largo = Number(respuesta.headers.get("content-length") ?? "0");
  if (Number.isFinite(largo) && largo > MAX_BYTES_RESPUESTA) throw new ErrorPayout("respuesta_invalida");
  if (!respuesta.body) return "";
  const lector = respuesta.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES_RESPUESTA) {
      await lector.cancel().catch(() => undefined);
      throw new ErrorPayout("respuesta_invalida");
    }
    partes.push(value);
  }
  return Buffer.concat(partes).toString("utf8");
}

// ------------------------------------------------------------------ Adaptador

export interface OpcionesPaykuPayoutAdapter {
  /** Token público (Bearer). */
  tokenPublico: string;
  /** Token privado (solo para `Sign`). */
  tokenPrivado: string;
  env: EntornoPayout;
  /** Por defecto `https://des.payku.cl`; cualquier otro valor lanza. */
  baseUrl?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export class PaykuPayoutAdapter implements PayoutProvider {
  readonly nombre = "payku" as const;
  readonly #tokenPublico: string;
  readonly #tokenPrivado: string;
  readonly #baseUrl: string;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;

  constructor(opciones: OpcionesPaykuPayoutAdapter) {
    const baseUrl = opciones.baseUrl ?? PAYKU_SANDBOX_ORIGEN;
    exigirSandboxPayout(opciones.env, baseUrl);
    if (!opciones.tokenPublico?.trim() || !opciones.tokenPrivado?.trim()) throw new ErrorPayout("configuracion");
    this.#tokenPublico = opciones.tokenPublico;
    this.#tokenPrivado = opciones.tokenPrivado;
    this.#baseUrl = baseUrl;
    this.#fetch = opciones.fetch ?? globalThis.fetch;
    this.#timeoutMs = opciones.timeoutMs ?? TIMEOUT_POR_DEFECTO_MS;
  }

  /**
   * `POST /api/wallet/payout`. Devuelve el `identifier_payout` solo si Payku
   * respondió `status: "success"` con un identificador legible. `status: failed`
   * (aunque sea HTTP 200) o un 4xx → `rechazado_por_proveedor` (no salió plata).
   * Timeout, red, 5xx, 408/409/425, un 4xx que dice `status: success` o una
   * respuesta ilegible → `PayoutIncierto`.
   */
  async crearPayout(input: CrearPayoutInput): Promise<PayoutCreado> {
    const cuerpo = construirCuerpoPayout(input);
    const { respuesta, json } = await this.#pedir("POST", RUTA_CREAR_PAYOUT, cuerpo);
    // 408 (timeout), 409 (conflicto: ¿ya existe esa order?) y 425 (too early): pudo ejecutarse.
    if (HTTP_INCIERTOS.has(respuesta.status)) throw new PayoutIncierto();
    const status = esObjeto(json) ? json.status : undefined;
    if (status === "failed") throw new ErrorPayout("rechazado_por_proveedor");
    // T-48: un 4xx que igual afirma `status: success` es contradictorio y la plata pudo
    // salir. Rechazarlo dejaría el payout `fallido` y volvería el link (pago doble): incierto.
    if (respuesta.status >= 400 && respuesta.status < 500 && status === "success") throw new PayoutIncierto();
    if (respuesta.status >= 400 && respuesta.status < 500) throw new ErrorPayout("rechazado_por_proveedor");
    if (!respuesta.ok || !esObjeto(json) || status !== "success") throw new PayoutIncierto();
    const id = json.identifier_payout;
    const idTexto = typeof id === "number" && Number.isSafeInteger(id) ? String(id) : id;
    // Aceptado pero sin identificador legible: no se puede seguir → incierto.
    if (typeof idTexto !== "string" || !ID_PAYOUT.test(idTexto)) throw new PayoutIncierto();
    const wallet = json.identifier_wallet;
    const walletTexto = typeof wallet === "number" ? String(wallet) : wallet;
    return {
      identificadorPayout: idTexto,
      ...(typeof walletTexto === "string" && ID_PAYOUT.test(walletTexto) ? { identificadorWallet: walletTexto } : {}),
    };
  }

  /** `GET /api/payoutv3/{id}`. Revisa `status` del cuerpo, no solo el HTTP. */
  async consultarPayout(identificador: string): Promise<EstadoPayoutConsultado> {
    if (typeof identificador !== "string" || !ID_PAYOUT.test(identificador)) throw new ErrorPayout("id_invalido");
    const { respuesta, json } = await this.#pedir("GET", rutaConsultarPayout(identificador));
    if (respuesta.status === 404) throw new ErrorPayout("no_encontrado");
    if (!esObjeto(json)) throw new ErrorPayout(respuesta.ok ? "respuesta_invalida" : "http");
    if (json.status === "failed") throw new ErrorPayout("rechazado_por_proveedor");
    if (!respuesta.ok) throw new ErrorPayout("http");
    // Algunas respuestas de Payku anidan el recurso en `data`: si viene, el estado sale SOLO
    // de `data.status`. Si el `status` de arriba es un estado de payout y contradice al de
    // `data`, la respuesta es ambigua → falla cerrado.
    const p = esObjeto(json.data) ? json.data : json;
    if (p !== json && ESTADOS_PAYKU_PAYOUT.includes(json.status as EstadoPaykuPayout) && json.status !== p.status) {
      throw new ErrorPayout("respuesta_invalida");
    }
    const estado = p.status;
    if (!ESTADOS_PAYKU_PAYOUT.includes(estado as EstadoPaykuPayout)) throw new ErrorPayout("respuesta_invalida");
    const idResp = p.identifier_payout ?? p.identifier ?? p.id;
    const idRespTexto = typeof idResp === "number" ? String(idResp) : idResp;
    if (idRespTexto !== undefined && idRespTexto !== identificador) throw new ErrorPayout("respuesta_invalida");
    const order = typeof p.order === "number" ? String(p.order) : p.order;
    if (order !== undefined && order !== null && typeof order !== "string") throw new ErrorPayout("respuesta_invalida");
    let monto: number | undefined;
    if (p.amount !== undefined && p.amount !== null) {
      const m = montoEntero(p.amount);
      if (m === null) throw new ErrorPayout("respuesta_invalida");
      monto = m;
    }
    const moneda = p.currency;
    if (moneda !== undefined && moneda !== null && (typeof moneda !== "string" || moneda.toUpperCase() !== "CLP")) {
      throw new ErrorPayout("respuesta_invalida");
    }
    const motivo = p.reason_rejection;
    return {
      identificadorPayout: identificador,
      estado: estado as EstadoPaykuPayout,
      ...(typeof order === "string" ? { order } : {}),
      ...(monto !== undefined ? { monto } : {}),
      conMotivoRechazo: motivo !== undefined && motivo !== null && motivo !== "",
    };
  }

  async #pedir(metodo: "GET" | "POST", ruta: string, cuerpo?: Record<string, string | number>): Promise<{ respuesta: Response; json: unknown }> {
    const sign = firmarPayku(this.#tokenPrivado, ruta, (cuerpo ?? {}) as ParametrosFirma);
    let respuesta: Response;
    try {
      respuesta = await this.#fetch(`${this.#baseUrl}${ruta}`, {
        method: metodo,
        headers: {
          Authorization: `Bearer ${this.#tokenPublico}`,
          Sign: sign,
          Accept: "application/json",
          ...(cuerpo ? { "Content-Type": "application/json" } : {}),
        },
        ...(cuerpo ? { body: JSON.stringify(cuerpo) } : {}),
        // Un redirect podría llevar el Bearer y la firma a otro host: se corta.
        redirect: "error",
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch {
      // Timeout o red: sin respuesta → no se sabe qué pasó. Nunca se reintenta solo.
      throw new PayoutIncierto();
    }
    let texto: string;
    try {
      texto = await leerTextoConTope(respuesta);
    } catch (e) {
      if (e instanceof ErrorPayout && metodo === "GET") throw e;
      // El POST pudo haberse ejecutado aunque no podamos leer la respuesta.
      throw new PayoutIncierto();
    }
    let json: unknown = null;
    try {
      json = texto === "" ? null : JSON.parse(texto);
    } catch {
      json = null;
    }
    return { respuesta, json };
  }
}
