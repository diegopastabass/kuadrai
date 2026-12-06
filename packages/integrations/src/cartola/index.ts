// Cartolas bancarias subidas por archivo (T-13): CSV/texto y XLSX.
export {
  ArchivoCartolaError,
  leerCartola,
  normalizarEncabezadoCartola,
  parsearFechaCartola,
  parsearMontoCartola,
  type CodigoAdvertenciaCartola,
  type CodigoErrorArchivoCartola,
  type CodigoErrorFilaCartola,
  type ErrorFilaCartola,
  type MovimientoCartola,
  type OpcionesCartola,
  type ResultadoCartola,
} from "./cartola";
export { enmascararGlosa, extraerNombreOrigen, extraerRut, limpiarGlosa, MAX_GLOSA, MAX_NOMBRE_ORIGEN } from "./glosa";
export { ArchivoXlsxError, decodificarEntidades, esZip, leerXlsx, LIMITES_XLSX, type Celda, type HojaXlsx, type LimitesXlsx } from "./xlsx";
