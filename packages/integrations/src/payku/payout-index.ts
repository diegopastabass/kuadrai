// PayOut de Payku: SOLO sandbox (ADR-0008). Barril para reexportar desde ./index.ts
// con `export * from "./payout-index";` (lo integra el líder).
export {
  PaykuPayoutAdapter,
  ErrorPayout,
  PayoutIncierto,
  exigirSandboxPayout,
  construirCuerpoPayout,
  PAYKU_SANDBOX_ORIGEN,
  MONTO_MAXIMO_PAYOUT_CLP,
  ESTADOS_PAYKU_PAYOUT,
  ID_PAYOUT,
  ORDER_PAYOUT,
  type CodigoErrorPayout,
  type CrearPayoutInput,
  type CuentaDestinoPayout,
  type EntornoPayout,
  type EstadoPaykuPayout,
  type EstadoPayoutConsultado,
  type OpcionesPaykuPayoutAdapter,
  type PayoutCreado,
  type PayoutProvider,
} from "./payout-adapter";
export { firmarPayku, cadenaFirmaPayku, urlencodePhp, type ParametrosFirma } from "./payout-firma";
export {
  MockPayoutAdapter,
  crearAlmacenPayoutMock,
  idPayoutMock,
  MONTOS_SANDBOX_APROBADOS,
  MONTOS_SANDBOX_RECHAZADOS,
  type AlmacenPayoutMock,
} from "./payout-mock";
export { crearPayoutProvider, esPayoutMock, type EntornoPayoutFabrica, type OpcionesFabricaPayout } from "./payout-fabrica";
