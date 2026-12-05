import "server-only";
import { crearAlmacenMock, crearPaymentProvider, esProveedorMock, type AlmacenMock, type MockPaymentAdapter } from "@kuadrai/integrations/payku";
import type { PaymentProvider } from "@kuadrai/shared";
import { pagosDemoPermitidos } from "./politica";

/**
 * Proveedor de cobros del servidor. El token solo se lee aquí; nunca va al navegador.
 * El mock existe SOLO si `pagosDemoPermitidos` (emuladores, o
 * `KUADRAI_PAGOS_DEMO=true` fuera de producción). Sin token y sin esa condición,
 * `obtenerProveedor()` lanza `ErrorPago("configuracion")`: falla cerrado.
 * El almacén del mock vive en `globalThis` para que acciones y route handlers
 * (que pueden cargarse como módulos distintos) vean los mismos cobros.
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
    { permitirMock: pagosDemoPermitidos(process.env), almacenMock: almacenMock() },
  );
}

/** ¿El proveedor activo es el mock? Misma condición que `obtenerProveedor`. */
export function proveedorEsMock(): boolean {
  return !process.env.PAYKU_PUBLIC_TOKEN?.trim() && pagosDemoPermitidos(process.env);
}

/** El proveedor mock si es el activo y la demo está permitida; `null` en cualquier otro caso. */
export function proveedorMock(): MockPaymentAdapter | null {
  if (!proveedorEsMock()) return null;
  const p = obtenerProveedor();
  return esProveedorMock(p) ? p : null;
}

/** Estados de cobro en los que la demo ofrece "Simular pago (demo)". */
export const ESTADOS_COBRO_SIMULABLES = ["enviado", "pendiente"] as const;
