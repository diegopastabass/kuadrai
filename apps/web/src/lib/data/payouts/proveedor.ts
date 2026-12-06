import "server-only";
import {
  crearAlmacenPayoutMock,
  crearPayoutProvider,
  type AlmacenPayoutMock,
  type PayoutProvider,
} from "@kuadrai/integrations/payku";
import { pagosDemoPermitidos } from "../cobros/politica";

/**
 * Proveedor de payouts del servidor (ADR-0008). Los tokens solo se leen aquí.
 * - Emuladores (`pagosDemoPermitidos`): siempre el mock, sin red (aunque haya tokens).
 * - El modo demo en la nube (`KUADRAI_DEMO=1`) NO habilita el PayOut mock
 *   (payments-risk T-53): en la nube los cobros mock no se pueden preparar, así
 *   que un PayOut mock solo podría recaer sobre cobros Payku sandbox reales y
 *   marcarlos "pagados" sin que se mueva plata. En la nube: sandbox o nada.
 * - Si no: `PaykuPayoutAdapter`, que falla cerrado fuera del sandbox
 *   (`PAYKU_ENV=development`, `https://des.payku.cl` y, en la plataforma,
 *   `KUADRAI_PAYOUT_SANDBOX=1`). Sin tokens lanza `ErrorPayout("configuracion")`.
 * El almacén del mock vive en `globalThis` para que acciones y route handlers lo compartan.
 * Si el servidor del emulador se reinicia, consultar un payout que el almacén ya
 * no conoce lanza `no_encontrado` (consulta fallida, el estado no cambia).
 */
const CLAVE_ALMACEN = Symbol.for("kuadrai.payouts.almacenMock");
type GlobalConAlmacen = typeof globalThis & { [CLAVE_ALMACEN]?: AlmacenPayoutMock };

function almacenMock(): AlmacenPayoutMock {
  const g = globalThis as GlobalConAlmacen;
  g[CLAVE_ALMACEN] ??= crearAlmacenPayoutMock();
  return g[CLAVE_ALMACEN];
}

export function obtenerProveedorPayout(): PayoutProvider {
  const env = process.env;
  return crearPayoutProvider(
    {
      PAYKU_PUBLIC_TOKEN: env.PAYKU_PUBLIC_TOKEN,
      PAYKU_PRIVATE_TOKEN: env.PAYKU_PRIVATE_TOKEN,
      PAYKU_ENV: env.PAYKU_ENV,
      KUADRAI_PAYOUT_SANDBOX: env.KUADRAI_PAYOUT_SANDBOX,
      K_SERVICE: env.K_SERVICE,
      FIREBASE_APP_HOSTING: env.FIREBASE_APP_HOSTING,
      RENDER: env.RENDER,
    },
    { permitirMock: pagosDemoPermitidos(env), almacenMock: almacenMock() },
  );
}
