/**
 * Reglas puras de cobros (sin SDK ni Next), testeadas en `politica.test.ts`:
 * cuándo se permite el proveedor mock, la firma por cobro del webhook, el
 * enfriamiento de reconsultas y el límite de cobros por hora.
 */
import { firmasIguales, hmacHex } from "@kuadrai/crypto";
import { enPlataforma, modoAdmin, type VariablesEntorno } from "../../firebase/entorno";

/**
 * El mock (y "Simular pago (demo)") solo existe en modo emulador de
 * `modoAdmin` (`next dev` o emulador explícito, siempre con proyecto demo-*),
 * para que nunca se escriban cobros mock en el Firestore real.
 * `KUADRAI_PAGOS_DEMO=true` documenta la intención, pero por sí sola no basta:
 * exige igualmente el modo emulador, fuera de producción y fuera de la plataforma.
 * Una configuración insegura de emuladores (modoAdmin lanza) lo niega.
 */
export function pagosDemoPermitidos(env: VariablesEntorno): boolean {
  let emulador: boolean;
  try {
    emulador = modoAdmin(env) === "emulador";
  } catch {
    return false;
  }
  if (!emulador || enPlataforma(env)) return false;
  if (env.KUADRAI_PAGOS_DEMO === "true") return env.NODE_ENV !== "production";
  return true;
}

/** Ids de documento que generamos (Firestore auto-id) o del seed. */
export const ID_COBRO = /^[A-Za-z0-9_-]{1,128}$/;

const CONTEXTO_FIRMA = "payku-notify:v1:";
const CONTEXTO_SUBCLAVE = "subclave:payku-notify:v1";

/**
 * Secreto por cobro que viaja en `urlnotify` (`t`). Se firma con una subclave
 * derivada del pepper de tokens, para no reutilizar el pepper (que también firma
 * los tokenHash de confirmaciones).
 */
export function firmaNotificacion(pepper: string, cobroId: string): string {
  return hmacHex(hmacHex(pepper, CONTEXTO_SUBCLAVE), `${CONTEXTO_FIRMA}${cobroId}`);
}

/** Valida `c` y `t` del webhook en tiempo constante. */
export function notificacionAutentica(pepper: string, c: string | null, t: string | null): c is string {
  if (!c || !t || !ID_COBRO.test(c)) return false;
  return firmasIguales(firmaNotificacion(pepper, c), t);
}

/** No se reconsulta a Payku el mismo cobro antes de 30 s (frena abuso del webhook). */
export const ENFRIAMIENTO_CONSULTA_MS = 30_000;
/** Enfriamiento propio de "Actualizar estado" (lo pide el usuario a mano). */
export const ENFRIAMIENTO_ACTUALIZAR_MS = 10_000;
/**
 * Backoff de intento: no se vuelve a llamar a Payku si hubo un INTENTO (exitoso
 * o no) hace menos de 10 s. Frena ráfagas durante una caída de Payku.
 */
export const BACKOFF_INTENTO_MS = 10_000;

/** Tope de configuración por cobro (más bajo que el máximo del port, 14 dígitos). */
export const MONTO_MAXIMO_COBRO_CLP = 5_000_000;

export const MAX_COBROS_POR_HORA = 20;
const HORA_MS = 60 * 60_000;

export interface VentanaLimite {
  ventanaInicio: number;
  n: number;
}

/**
 * Ventana fija de 1 hora (`rateLimits/{uid}.crearCobro = { ventanaInicio, n }`):
 * decide si se permite otro cobro y devuelve el valor a guardar.
 */
export function evaluarLimiteCobros(guardado: unknown, ahora: number): { permitido: boolean; ventana: VentanaLimite } {
  const g = guardado as Partial<VentanaLimite> | null | undefined;
  const valido =
    typeof g === "object" && g !== null &&
    typeof g.ventanaInicio === "number" && Number.isFinite(g.ventanaInicio) && g.ventanaInicio <= ahora &&
    typeof g.n === "number" && Number.isInteger(g.n) && g.n >= 0;
  if (!valido || ahora - (g.ventanaInicio as number) >= HORA_MS) return { permitido: true, ventana: { ventanaInicio: ahora, n: 1 } };
  const actual = { ventanaInicio: g.ventanaInicio as number, n: g.n as number };
  if (actual.n >= MAX_COBROS_POR_HORA) return { permitido: false, ventana: actual };
  return { permitido: true, ventana: { ventanaInicio: actual.ventanaInicio, n: actual.n + 1 } };
}
