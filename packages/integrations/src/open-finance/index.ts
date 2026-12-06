// Finanzas abiertas (T-40e). Port en @kuadrai/shared (OpenFinanceProvider).
export {
  MockOpenFinanceAdapter,
  crearOpenFinanceProvider,
  fechaSantiago,
  type ConsentimientoVerificado,
  type OpcionesMockOpenFinance,
  type VerificadorConsentimiento,
} from "./mock-adapter";
export { ConsentimientoInvalidoError } from "@kuadrai/shared";
export { CARTOLA_DEMO, fechaMovimientoDemo, type MovimientoDemo } from "./cartola-demo";
