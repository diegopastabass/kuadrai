// Finanzas abiertas (T-40e). Port en @kuadrai/shared (OpenFinanceProvider).
import {
  crearOpenFinanceProvider as crearMockOpenFinance,
  type MockOpenFinanceAdapter,
  type OpcionesMockOpenFinance,
} from "./mock-adapter";

export {
  MockOpenFinanceAdapter,
  fechaSantiago,
  type ConsentimientoVerificado,
  type OpcionesMockOpenFinance,
  type VerificadorConsentimiento,
} from "./mock-adapter";
export { ConsentimientoInvalidoError } from "@kuadrai/shared";
export { CARTOLA_DEMO, fechaMovimientoDemo, type MovimientoDemo } from "./cartola-demo";

/** El mock de finanzas abiertas se pidió en la plataforma sin `KUADRAI_DEMO=1`. */
export class OpenFinanceNoConfiguradoError extends Error {
  constructor() {
    super("Finanzas abiertas no configuradas: el mock solo corre en la plataforma con KUADRAI_DEMO=1");
    this.name = "OpenFinanceNoConfiguradoError";
  }
}

/**
 * Elige el proveedor de finanzas abiertas. Hoy solo existe el mock, cuya cartola
 * sintética es LA MISMA para todos los usuarios: en la plataforma (`K_SERVICE` /
 * `FIREBASE_APP_HOSTING` / `RENDER`) solo se permite con la bandera explícita `KUADRAI_DEMO=1`
 * (despliegue de demo con datos sintéticos); sin ella falla cerrado para no
 * mostrarle a una persona real movimientos que no son suyos. Fuera de la
 * plataforma (tests, emuladores, local) devuelve el mock.
 */
export function crearOpenFinanceProvider(
  env: Readonly<Record<string, string | undefined>>,
  opciones: OpcionesMockOpenFinance,
): MockOpenFinanceAdapter {
  const enPlataforma = Boolean(env.K_SERVICE || env.FIREBASE_APP_HOSTING || env.RENDER);
  if (enPlataforma && env.KUADRAI_DEMO !== "1") throw new OpenFinanceNoConfiguradoError();
  return crearMockOpenFinance(env, opciones);
}
