/**
 * Firma humana de "Pagar con wallet" (ADR-0008 §2, T-44c): JWS compacto HS256
 * (RFC 7515) de vida corta y un solo uso.
 *
 * - Clave: subclave propia derivada del pepper de tokens con el dominio
 *   `subclave:wallet-firma:v1` (mismo patrón que las otras subclaves). Una firma
 *   de mandato o de notificación no sirve aquí y viceversa.
 * - Claims: `uid`, `ppId`, `monto`, `dh` (hash del destino), `jti` aleatorio,
 *   `iat` y `exp` (segundos, 5 minutos).
 * - Verificación en tiempo constante, cabecera exacta (bloquea `alg: none`),
 *   base64url canónico en los tres segmentos (T-44d: una firma no tiene
 *   variantes que decodifiquen a los mismos bytes), vencimiento y uid de la sesión. El consumo del `jti` lo hace el servidor en
 *   la transacción (`idempotency/wallet-jti-{jti}`).
 *
 * El payload NO va cifrado (el navegador lo puede leer): solo lleva ids, el
 * monto y hashes; nunca la cuenta, el RUT ni el nombre del titular.
 *
 * Puro (solo `node:crypto`), sin `server-only`, para poder testearlo; solo lo
 * importa el servidor (`servidor.ts`).
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const CONTEXTO_SUBCLAVE = "subclave:wallet-firma:v1";
const HEADER = { alg: "HS256", typ: "JWT", kid: "wallet:v1" } as const;
const HEADER_B64 = Buffer.from(JSON.stringify(HEADER)).toString("base64url");
const SEGMENTO = /^[A-Za-z0-9_-]+$/;
const HEX64 = /^[0-9a-f]{64}$/;
const JTI = /^[A-Za-z0-9_-]{22,64}$/;
const ID_PP = /^[A-Za-z0-9_-]{1,50}$/;
const LARGO_MAXIMO_FIRMA = 2048;

/** Vida de la firma: 5 minutos (ADR-0008 §2). */
export const VIDA_FIRMA_WALLET_MS = 5 * 60_000;

export interface ClaimsFirmaWallet {
  v: 1;
  uid: string;
  ppId: string;
  /** Pesos chilenos, entero. */
  monto: number;
  /** `destinoHash(payoutAccountId, cuentaIndex, titularRutIndex)`. */
  dh: string;
  jti: string;
  /** Segundos epoch. */
  iat: number;
  /** Segundos epoch. */
  exp: number;
}

export type MotivoFirmaWalletInvalida = "formato" | "cabecera" | "firma" | "vencida" | "uid";

/** Subclave HS256 de la firma de wallet a partir del pepper de tokens. */
export function derivarClaveWallet(pepperTokens: string): string {
  if (typeof pepperTokens !== "string" || pepperTokens.length < 16) throw new Error("Pepper de tokens demasiado corto");
  return createHmac("sha256", pepperTokens).update(CONTEXTO_SUBCLAVE).digest("hex");
}

/**
 * Hash del destino del payout: cambia si la cuenta activa del cobrador cambia
 * (otro documento, otro número o otro titular). Los tres valores ya son ids o
 * blind indexes: el hash no revela nada de la cuenta.
 */
export function destinoHash(payoutAccountId: string, cuentaIndex: string, titularRutIndex: string): string {
  return createHash("sha256").update(`wallet-destino:v1\u0000${payoutAccountId}\u0000${cuentaIndex}\u0000${titularRutIndex}`).digest("hex");
}

/** sha256 de la firma completa: lo que se guarda (`payouts.firmaHash`), nunca la firma. */
export function hashFirma(firma: string): string {
  return createHash("sha256").update(firma).digest("hex");
}

/** base64url canónico: re-codificar lo decodificado da el mismo texto (sin bits de relleno distintos de cero). */
export const esBase64UrlCanonico = (s: string): boolean => SEGMENTO.test(s) && Buffer.from(s, "base64url").toString("base64url") === s;

const mac = (clave: string, entrada: string) => createHmac("sha256", clave).update(entrada).digest();

/** Emite la firma. `jti` se genera aquí (128 bits aleatorios) salvo que el test lo fije. */
export function emitirFirmaWallet(
  clave: string,
  datos: { uid: string; ppId: string; monto: number; destinoHash: string },
  ahoraMs: number,
  jti: string = randomBytes(16).toString("base64url"),
): { firma: string; claims: ClaimsFirmaWallet; expiraEn: number } {
  if (!ID_PP.test(datos.ppId) || !Number.isSafeInteger(datos.monto) || datos.monto <= 0 || !HEX64.test(datos.destinoHash) || !datos.uid) {
    throw new Error("Datos de firma de wallet inválidos");
  }
  const iat = Math.floor(ahoraMs / 1000);
  const claims: ClaimsFirmaWallet = { v: 1, uid: datos.uid, ppId: datos.ppId, monto: datos.monto, dh: datos.destinoHash, jti, iat, exp: iat + VIDA_FIRMA_WALLET_MS / 1000 };
  const entrada = `${HEADER_B64}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}`;
  return { firma: `${entrada}.${mac(clave, entrada).toString("base64url")}`, claims, expiraEn: claims.exp * 1000 };
}

function claimsValidos(c: unknown): c is ClaimsFirmaWallet {
  if (typeof c !== "object" || c === null) return false;
  const x = c as Record<string, unknown>;
  return (
    x.v === 1 &&
    typeof x.uid === "string" &&
    x.uid.length > 0 &&
    x.uid.length <= 128 &&
    typeof x.ppId === "string" &&
    ID_PP.test(x.ppId) &&
    typeof x.monto === "number" &&
    Number.isSafeInteger(x.monto) &&
    x.monto > 0 &&
    typeof x.dh === "string" &&
    HEX64.test(x.dh) &&
    typeof x.jti === "string" &&
    JTI.test(x.jti) &&
    typeof x.iat === "number" &&
    Number.isSafeInteger(x.iat) &&
    typeof x.exp === "number" &&
    Number.isSafeInteger(x.exp) &&
    x.exp > x.iat &&
    x.exp - x.iat <= VIDA_FIRMA_WALLET_MS / 1000
  );
}

/**
 * Verifica la firma para el uid de la sesión. Falla cerrado: formato raro,
 * otra cabecera, otra clave, contenido alterado, vencida (o emitida en el
 * futuro) u otro uid devuelven `ok: false`.
 */
export function verificarFirmaWallet(
  clave: string,
  firma: unknown,
  uidSesion: string,
  ahoraMs: number,
): { ok: true; claims: ClaimsFirmaWallet } | { ok: false; motivo: MotivoFirmaWalletInvalida } {
  if (typeof firma !== "string" || firma.length > LARGO_MAXIMO_FIRMA) return { ok: false, motivo: "formato" };
  const partes = firma.split(".");
  if (partes.length !== 3 || !partes.every(esBase64UrlCanonico)) return { ok: false, motivo: "formato" };
  const [h, p, s] = partes as [string, string, string];
  if (h !== HEADER_B64) return { ok: false, motivo: "cabecera" };
  const esperado = mac(clave, `${h}.${p}`);
  const recibido = Buffer.from(s, "base64url");
  if (recibido.length !== esperado.length || !timingSafeEqual(recibido, esperado)) return { ok: false, motivo: "firma" };

  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
  } catch {
    return { ok: false, motivo: "formato" };
  }
  if (!claimsValidos(claims)) return { ok: false, motivo: "formato" };
  const ahoraS = Math.floor(ahoraMs / 1000);
  // Vencida, o emitida "en el futuro" (más de 60 s de desfase de reloj): no vale.
  if (ahoraS >= claims.exp || claims.iat > ahoraS + 60) return { ok: false, motivo: "vencida" };
  if (claims.uid !== uidSesion) return { ok: false, motivo: "uid" };
  return { ok: true, claims };
}
