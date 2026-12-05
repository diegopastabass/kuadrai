import type { PaymentProvider } from "@kuadrai/shared";
import { ErrorPago } from "./errores";
import { MockPaymentAdapter, type AlmacenMock } from "./mock-adapter";
import { PaykuAdapter, type EntornoPayku } from "./payku-adapter";

export interface EntornoPagos extends EntornoPayku {
  PAYKU_PUBLIC_TOKEN?: string | undefined;
}

export interface OpcionesFabrica {
  /**
   * Permite el proveedor mock cuando no hay token. Lo decide quien llama (en web:
   * solo emuladores, o `KUADRAI_PAGOS_DEMO=true` fuera de producción). Por
   * defecto `false`: sin token y sin permiso explícito, falla cerrado.
   */
  permitirMock?: boolean;
  almacenMock?: AlmacenMock;
  fetch?: typeof fetch;
}

/**
 * Elige el proveedor: con `PAYKU_PUBLIC_TOKEN` → Payku (development por defecto;
 * production bloqueada salvo `PAYKU_PERMITIR_PRODUCCION === "true"`). Sin token →
 * mock SOLO si `permitirMock`; si no, `ErrorPago("configuracion")`.
 */
export function crearPaymentProvider(env: EntornoPagos, opciones: OpcionesFabrica = {}): PaykuAdapter | MockPaymentAdapter {
  const token = env.PAYKU_PUBLIC_TOKEN?.trim();
  if (token) return new PaykuAdapter({ token, env, ...(opciones.fetch ? { fetch: opciones.fetch } : {}) });
  if (opciones.permitirMock === true) return new MockPaymentAdapter(opciones.almacenMock);
  throw new ErrorPago("configuracion");
}

export function esProveedorMock(p: PaymentProvider): p is MockPaymentAdapter {
  return p instanceof MockPaymentAdapter;
}
