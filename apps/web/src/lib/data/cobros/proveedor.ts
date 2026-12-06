import "server-only";
import { crearAlmacenMock, crearPaymentProvider, esProveedorMock, type AlmacenMock, type MockPaymentAdapter } from "@kuadrai/integrations/payku";
import type { PaymentProvider } from "@kuadrai/shared";
import { mockDePagosPermitido } from "./politica";

/**
 * Proveedor de cobros del servidor. El token solo se lee aquí; nunca va al navegador.
 * El mock existe SOLO si `mockDePagosPermitido` (emuladores, o modo demo en la
 * nube con `KUADRAI_DEMO=1` y SIN `PAYKU_PUBLIC_TOKEN`). Sin token y sin esa
 * condición, `obtenerProveedor()` lanza `ErrorPago("configuracion")`: falla cerrado.
 * El almacén del mock vive en `globalThis` para que acciones y route handlers
 * (que pueden cargarse como módulos distintos) vean los mismos cobros. En Cloud
 * Run se pierde al reiniciar la instancia: un cobro mock que el almacén ya no
 * conoce hace fallar la reconsulta (`no_encontrado`) y nunca queda pagado; solo
 * las acciones con sesión del dueño lo rehidratan, en estado `register`.
 */
const CLAVE_ALMACEN = Symbol.for("kuadrai.cobros.almacenMock");
type GlobalConAlmacen = typeof globalThis & { [CLAVE_ALMACEN]?: AlmacenMock };

function almacenMock(): AlmacenMock {
  const g = globalThis as GlobalConAlmacen;
  g[CLAVE_ALMACEN] ??= crearAlmacenMock();
  return g[CLAVE_ALMACEN];
}

export function obtenerProveedor(): PaymentProvider {
  return crearPaymentProvider(
    {
      PAYKU_PUBLIC_TOKEN: process.env.PAYKU_PUBLIC_TOKEN,
      PAYKU_ENV: process.env.PAYKU_ENV,
      PAYKU_PERMITIR_PRODUCCION: process.env.PAYKU_PERMITIR_PRODUCCION,
    },
    { permitirMock: mockDePagosPermitido(process.env), almacenMock: almacenMock() },
  );
}

/** ¿El proveedor activo es el mock? Misma condición que `obtenerProveedor`. */
export function proveedorEsMock(): boolean {
  return !process.env.PAYKU_PUBLIC_TOKEN?.trim() && mockDePagosPermitido(process.env);
}

/** El proveedor mock si es el activo y la demo está permitida; `null` en cualquier otro caso. */
export function proveedorMock(): MockPaymentAdapter | null {
  if (!proveedorEsMock()) return null;
  const p = obtenerProveedor();
  return esProveedorMock(p) ? p : null;
}

/** Estados de cobro en los que la demo ofrece "Simular pago (demo)". */
export const ESTADOS_COBRO_SIMULABLES = ["enviado", "pendiente"] as const;
