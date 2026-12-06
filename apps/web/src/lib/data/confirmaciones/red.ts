/**
 * IP del cliente para el límite de frecuencia de la página pública. Pura.
 *
 * Cada proxy de confianza AGREGA una entrada al final de `x-forwarded-for`; lo
 * que viene antes lo puede inventar el cliente. Con `hops` proxies de confianza
 * (balanceador de Google + App Hosting), la IP real es `partes[len - hops]`.
 * `hops` sale de `KUADRAI_PROXY_HOPS` (por defecto 2). Con menos entradas que
 * `hops` (desarrollo local) se toma la primera; sin cabecera, una clave fija (el
 * límite por token sigue acotando).
 *
 * IPv6 se normaliza a su /64 (un mismo cliente controla todo el prefijo y lo
 * rotaría para saltarse el límite); IPv4 mapeada en IPv6 vuelve a IPv4; se
 * quitan corchetes y puerto.
 *
 * La IP nunca se guarda en claro: se usa solo para derivar un HMAC (`claveLimiteIp`).
 * En Render (ADR-0010) `render.yaml` fija `KUADRAI_PROXY_HOPS=1`.
 * TODO(plataforma): confirmar en el primer deploy cuántos saltos agrega Render.
 */

export const HOPS_POR_DEFECTO = 2;
const MAX_HOPS = 10;

/** Saltos de confianza desde el entorno; un valor inválido usa el por defecto. */
export function hopsDeConfianza(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.KUADRAI_PROXY_HOPS);
  return Number.isInteger(n) && n >= 1 && n <= MAX_HOPS ? n : HOPS_POR_DEFECTO;
}

/** Expande "2001:db8::1" a sus 8 grupos; null si no es IPv6 válida. */
function gruposIpv6(ip: string): string[] | null {
  if (!/^[0-9a-f:]+$/i.test(ip) || (ip.match(/::/g) ?? []).length > 1) return null;
  const [izq, der] = ip.includes("::") ? (ip.split("::") as [string, string]) : [ip, null];
  const a = izq ? izq.split(":") : [];
  const b = der === null ? [] : der ? der.split(":") : [];
  const faltan = 8 - a.length - b.length;
  if (der === null ? faltan !== 0 : faltan < 1) return null;
  const grupos = [...a, ...Array<string>(der === null ? 0 : faltan).fill("0"), ...b];
  if (grupos.length !== 8 || grupos.some((g) => g.length === 0 || g.length > 4)) return null;
  return grupos.map((g) => g.toLowerCase().replace(/^0+(?=.)/, ""));
}

/** Normaliza una IP para usarla como clave de límite. */
export function normalizarIp(cruda: string): string {
  let ip = cruda.trim();
  const conCorchetes = /^\[([^\]]+)\](?::\d+)?$/.exec(ip);
  if (conCorchetes) ip = conCorchetes[1]!;
  else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(ip)) ip = ip.slice(0, ip.lastIndexOf(":"));
  ip = ip.replace(/%.*$/, ""); // zona IPv6 (fe80::1%eth0)

  const mapeada = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapeada) return mapeada[1]!;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return ip;
  const grupos = ip.includes(":") ? gruposIpv6(ip) : null;
  if (grupos) return `${grupos.slice(0, 4).join(":")}::/64`;
  return ip.slice(0, 64) || "sin-ip";
}

export function ipDelCliente(xForwardedFor: string | null | undefined, hops: number = hopsDeConfianza()): string {
  const partes = (xForwardedFor ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (partes.length === 0) return "sin-ip";
  const ip = partes.length >= hops ? partes[partes.length - hops]! : partes[0]!;
  return normalizarIp(ip);
}
