import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Firma de mandatos (§6.0, "Mandatos para agentes"): JWS compacto HS256
 * (RFC 7515) ligado al uid de la sesión que lo firmó y al CONTENIDO del
 * mandato (operaciones, contrapartes, montos, vigencia, propósito y texto
 * legible). Si alguien cambia un campo en la base, o el mandato se usa con
 * otro uid, la verificación falla y el mandato no autoriza nada.
 *
 * La clave es una SUBCLAVE derivada del pepper de tokens (mismo patrón que
 * `firmaNotificacion` en cobros/politica.ts): nunca se firma con el pepper
 * directo, que también protege los tokenHash de confirmaciones.
 *
 * Módulo autocontenido (solo `node:crypto`): lo usan el servidor y el seed,
 * que debe producir firmas que el servidor acepte.
 */

const CONTEXTO_SUBCLAVE = "subclave:mandato-jws:v1";
const HEADER = { alg: "HS256", typ: "JWT", kid: "mandato:v1" } as const;
const HEADER_B64 = b64url(JSON.stringify(HEADER));
const SEGMENTO = /^[A-Za-z0-9_-]+$/;

/** Campos del mandato que quedan firmados (lo mutable, como `estado` o `usadoTotal`, no). */
export interface ContenidoMandato {
  id: string;
  ownerUid: string;
  operaciones: readonly string[];
  contraparteIds: readonly string[];
  maxPorOperacion: number;
  maxTotal: number;
  vigenteHasta: string;
  proposito: string;
  textoLegible: string;
  rangoNegociacion?: { tarifaMin?: number; tarifaMax?: number; plazoMaxDias?: number } | undefined;
}

interface ClaimsMandato {
  v: 1;
  /** uid de la sesión que firmó. */
  sub: string;
  /** id del mandato. */
  mid: string;
  /** sha256 (hex) del contenido canónico. */
  h: string;
  /** Emitido en (segundos). */
  iat: number;
}

export type MotivoFirmaInvalida = "formato" | "cabecera" | "firma" | "uid" | "mandato" | "contenido";

function b64url(texto: string | Buffer): string {
  return Buffer.from(texto).toString("base64url");
}

/** JSON con claves ordenadas (los arreglos conservan su orden): mismo contenido → mismo hash. */
function canonico(valor: unknown): string {
  if (valor === null || typeof valor !== "object") return JSON.stringify(valor);
  if (Array.isArray(valor)) return `[${valor.map(canonico).join(",")}]`;
  const obj = valor as Record<string, unknown>;
  const claves = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${claves.map((k) => `${JSON.stringify(k)}:${canonico(obj[k])}`).join(",")}}`;
}

/** Hash del contenido firmable (ignora campos extra que vengan en el objeto). */
export function hashContenidoMandato(m: ContenidoMandato): string {
  const contenido = {
    id: m.id,
    ownerUid: m.ownerUid,
    operaciones: [...m.operaciones],
    contraparteIds: [...m.contraparteIds],
    maxPorOperacion: m.maxPorOperacion,
    maxTotal: m.maxTotal,
    vigenteHasta: m.vigenteHasta,
    proposito: m.proposito,
    textoLegible: m.textoLegible,
    rangoNegociacion: m.rangoNegociacion,
  };
  return createHash("sha256").update(canonico(contenido)).digest("hex");
}

/** Subclave HS256 de mandatos a partir del pepper de tokens. */
export function derivarClaveMandato(pepperTokens: string): string {
  if (pepperTokens.length < 16) throw new Error("Pepper de tokens demasiado corto");
  return createHmac("sha256", pepperTokens).update(CONTEXTO_SUBCLAVE).digest("hex");
}

function mac(clave: string, entrada: string): Buffer {
  return createHmac("sha256", clave).update(entrada).digest();
}

/**
 * Firma el mandato para el uid de la sesión. `uid` debe ser `mandato.ownerUid`
 * (un usuario solo firma sus propios mandatos).
 */
export function firmarMandato(clave: string, uid: string, mandato: ContenidoMandato, emitidoEnMs: number): string {
  if (uid !== mandato.ownerUid) throw new Error("Solo el dueño firma su mandato");
  const claims: ClaimsMandato = { v: 1, sub: uid, mid: mandato.id, h: hashContenidoMandato(mandato), iat: Math.floor(emitidoEnMs / 1000) };
  const entrada = `${HEADER_B64}.${b64url(JSON.stringify(claims))}`;
  return `${entrada}.${mac(clave, entrada).toString("base64url")}`;
}

/**
 * Verifica la firma de un mandato para el uid de la sesión. Falla cerrado: un
 * JWS mal formado, con otra cabecera (p. ej. `alg: none`), otra clave, otro uid,
 * otro mandato o contenido alterado devuelve `ok: false`.
 */
export function verificarFirmaMandato(
  clave: string,
  firma: string,
  uid: string,
  mandato: ContenidoMandato,
): { ok: true } | { ok: false; motivo: MotivoFirmaInvalida } {
  const partes = typeof firma === "string" ? firma.split(".") : [];
  if (partes.length !== 3 || !partes.every((p) => SEGMENTO.test(p)) || firma.length > 2048) return { ok: false, motivo: "formato" };
  const [h, p, s] = partes as [string, string, string];
  // La cabecera debe ser EXACTAMENTE la nuestra (bloquea alg=none o cambios de algoritmo).
  if (h !== HEADER_B64) return { ok: false, motivo: "cabecera" };
  const esperado = mac(clave, `${h}.${p}`);
  const recibido = Buffer.from(s, "base64url");
  if (recibido.length !== esperado.length || !timingSafeEqual(recibido, esperado)) return { ok: false, motivo: "firma" };

  let claims: Partial<ClaimsMandato>;
  try {
    claims = JSON.parse(Buffer.from(p, "base64url").toString("utf8")) as Partial<ClaimsMandato>;
  } catch {
    return { ok: false, motivo: "formato" };
  }
  if (claims.v !== 1) return { ok: false, motivo: "formato" };
  if (claims.sub !== uid || mandato.ownerUid !== uid) return { ok: false, motivo: "uid" };
  if (claims.mid !== mandato.id) return { ok: false, motivo: "mandato" };
  if (claims.h !== hashContenidoMandato(mandato)) return { ok: false, motivo: "contenido" };
  return { ok: true };
}
