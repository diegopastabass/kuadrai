// Adaptadores del SII (W2, T-08/09). Port: `SiiConnector` en @kuadrai/shared.
export { crearSiiConnector } from "./fabrica";
export {
  RCV_COLUMNAS_VERIFICADAS,
  rutEmisorNormalizado,
  tieneBoletasHonorarios,
  type BoletaHonorariosSii,
  type ContribuyenteSii,
  type FuenteBoletasHonorarios,
} from "./boletas-honorarios";
export {
  AVISO_IVA_DIGITAL,
  avisosDocumento,
  FUENTE_OBLIGACIONES_MOCK,
  FUENTE_TIPO_CAMBIO_DEMO,
  MAX_MESES_CONSULTA,
  mesesEntre,
  minorAClp,
  MockSiiAdapter,
  perfilPorDefecto,
  type CodigoErrorSii,
  type OpcionesMockSii,
  type PerfilSii,
} from "./mock-sii-adapter";
export {
  COLUMNAS_RCV,
  parsearFechaRcv,
  parsearMontoRcv,
  RcvArchivoAdapter,
  type CampoRcv,
  type CodigoErrorFila,
  type ErrorFilaRcv,
  type FilaRcv,
  type OpcionesRcv,
  type ResultadoRcv,
} from "./rcv-archivo-adapter";
export {
  ArchivoCsvError,
  decodificarCsv,
  esCeldaPeligrosa,
  LIMITES_CSV_POR_DEFECTO,
  parsearCsv,
  type CodigoErrorArchivo,
  type LimitesCsv,
} from "./csv";
export { ProveedorAdapter, ProveedorNoConfiguradoError } from "./proveedor-adapter";
export { fechaEnSantiago } from "./fechas";
