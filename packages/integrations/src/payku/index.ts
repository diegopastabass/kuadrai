// Adaptadores de cobros (PayIn) de Payku. Ver el port en @kuadrai/shared/ports.
// Solo crear y consultar cobros: no hay pagos, transferencias, payouts, wallet, escrow ni anulaciones.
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
