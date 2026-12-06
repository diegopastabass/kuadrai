/**
 * Lectura del cuerpo de la notificación de PayOut de Payku (`url_notify`), pura y
 * sin Next. El payload NO está firmado (docs/payku-payout-cl.md §5): de él solo se
 * toman `order` (para buscar el payout y validar `t`) e `identifier_payout`
 * (candidato para reconsultar). `status` se ignora y `customer` (datos del
 * titular) se descarta sin guardarlo ni loguearlo.
 */
import "server-only";

export interface NotificacionPayout {
  order: string;
  identifierPayout?: string;
}

const ORDER = /^[A-Za-z0-9_-]{1,50}$/;
const ID_PAYKU = /^[A-Za-z0-9_-]{1,80}$/;

const comoTexto = (v: unknown): string | undefined =>
  typeof v === "string" ? v : typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? String(v) : undefined;

/** JSON por defecto o form-urlencoded. `null` si no trae un `order` válido. */
export function parsearNotificacionPayout(texto: string, contentType: string | null): NotificacionPayout | null {
  let crudo: unknown;
  if (contentType?.toLowerCase().includes("application/x-www-form-urlencoded")) {
    crudo = Object.fromEntries(new URLSearchParams(texto));
  } else {
    try {
      crudo = JSON.parse(texto);
    } catch {
      return null;
    }
  }
  if (typeof crudo !== "object" || crudo === null || Array.isArray(crudo)) return null;
  const c = crudo as Record<string, unknown>;
  const order = comoTexto(c.order);
  if (!order || !ORDER.test(order)) return null;
  const id = comoTexto(c.identifier_payout);
  return { order, ...(id && ID_PAYKU.test(id) ? { identifierPayout: id } : {}) };
}
