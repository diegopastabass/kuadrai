// Adaptadores de Payku. Ver el port en @kuadrai/shared/ports.
// PayIn: crear y consultar cobros. PayOut: solo sandbox, desde la wallet propia y con firma humana (ADR-0008).
// Prohibidos: transferencias a terceros fuera del PayOut sandbox, retiros, escrow y anulaciones.
export { ErrorPago, type CodigoErrorPago } from "./errores";
export {
  PaykuAdapter,
  PAYKU_BASE_URL,
  resolverBaseUrlPayku,
  parsearMontoPayku,
  formatearExpiracionSantiago,
  type EntornoPayku,
  type OpcionesPaykuAdapter,
} from "./payku-adapter";
export { MockPaymentAdapter, crearAlmacenMock, URL_CHECKOUT_MOCK, type AlmacenMock, type OpcionesMock } from "./mock-adapter";
export { crearPaymentProvider, esProveedorMock, type EntornoPagos, type OpcionesFabrica } from "./fabrica";
export * from "./payout-index";
