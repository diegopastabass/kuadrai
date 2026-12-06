/**
 * Utilidades SOLO para tests, CI, seed y emuladores (`@kuadrai/crypto/testing`).
 * Nunca se importan desde código de producción; por eso no salen en `index.ts`.
 *
 * Regla para todo `KeyWrapper` de producción (hoy `EnvKeyWrapper`; mañana uno de Cloud KMS):
 * debe rechazar en `unwrap` todo `kmsKeyVersion` que empiece con `local/`, para que un box
 * sellado con la KEK de prueba nunca se acepte en producción.
 */
export { LocalKeyWrapper, kekDePrueba } from "./local-key-wrapper";

/**
 * Peppers de DEMO compartidos por el seed y la app en modo emulador, para que
 * los blind index calcen. No son secretos: en un proyecto real los peppers viven
 * en Secret Manager (KUADRAI_PEPPER_BLIND_INDEX / KUADRAI_PEPPER_TOKENS).
 */
export const PEPPER_BLIND_INDEX_DEMO = "kuadrai/seed/pepper-blind-index/solo-emuladores/v1";
export const PEPPER_TOKENS_DEMO = "kuadrai/seed/pepper-tokens/solo-emuladores/v1";
