import { createHmac } from "node:crypto";

/**
 * Firma `Sign` de Payku para PayOut (docs/payku-payout-cl.md §2). Solo servidor.
 *
 * TODO(sandbox): la firma es INFERIDA. La página de wallet solo muestra el marcador
 * `SHA256-REQUEST-PATH-VALUE-TOKEN-PRIVADO`; la receta sale de la sección general de
 * firma de Chile (`urlencode(path)`, `ksort(data)`, `key=urlencode(val)` unidos con
 * `&`, sin objetos ni arreglos, `concat = path & params`, HMAC-SHA256 con el token
 * privado). Hay que confirmarla con una prueba real en el sandbox antes de la demo.
 * La firma de los GET sin cuerpo no está documentada: se usa la misma receta sin
 * parámetros (queda `path&`).
 */

/** Valores que entran a la firma. Objetos, arreglos, null y undefined se excluyen. */
export type ParametrosFirma = Readonly<Record<string, unknown>>;

/**
 * `urlencode` de PHP: deja solo `A-Z a-z 0-9 - _ .`, el espacio va como `+` y todo lo
 * demás como `%XX` en mayúsculas sobre los bytes UTF-8. Difiere de
 * `encodeURIComponent` en `! * ' ( ) ~` y en el espacio.
 */
export function urlencodePhp(valor: string): string {
  return encodeURIComponent(valor)
    .replace(/[!'()*~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%20/g, "+");
}

function escalar(valor: unknown): string | null {
  if (typeof valor === "string") return valor;
  if (typeof valor === "number") return Number.isFinite(valor) ? String(valor) : null;
  if (typeof valor === "boolean") return valor ? "1" : "";
  return null;
}

/**
 * Cadena que se firma: `encodeURIComponent(path) + "&" + k1=v1&k2=v2…`, con las
 * claves escalares ordenadas por código (como `ksort` de PHP con claves string).
 */
export function cadenaFirmaPayku(path: string, parametros: ParametrosFirma = {}): string {
  const pares = Object.keys(parametros)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .flatMap((clave) => {
      const v = escalar(parametros[clave]);
      return v === null ? [] : [`${clave}=${urlencodePhp(v)}`];
    });
  return `${encodeURIComponent(path)}&${pares.join("&")}`;
}

/** HMAC-SHA256 en hex con el token privado. Lanza si el token está vacío. */
export function firmarPayku(tokenPrivado: string, path: string, parametros: ParametrosFirma = {}): string {
  if (!tokenPrivado || tokenPrivado.trim() === "") throw new Error("Firma Payku: token privado ausente");
  return createHmac("sha256", tokenPrivado).update(cadenaFirmaPayku(path, parametros)).digest("hex");
}
