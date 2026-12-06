// Razón social por RUT (T-41). Port en @kuadrai/shared (RazonSocialProvider).
// Solo datos propios del usuario + validación; sin scraping ni proveedores pagados.
export {
  AVISO_FANTASIA,
  claveComparacion,
  combinarCandidatos,
  MAX_RAZON_SOCIAL,
  normalizarRazonSocial,
  pareceRazonSocial,
  PESO_FUENTE,
  type CandidatoRazonSocial,
  type FuenteRazonSocial,
  type SugerenciaRazonSocial,
} from "./heuristicas";
export { DatosPropiosAdapter, RutInvalidoError, validarRut, type IndexadorRut, type LectorDatosPropios } from "./datos-propios-adapter";
export { FuenteNoConfiguradaError, FuenteOficialAdapter } from "./fuente-oficial-adapter";
