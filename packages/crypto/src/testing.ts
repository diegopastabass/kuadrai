/**
 * Utilidades SOLO para tests, CI, seed y emuladores (`@kuadrai/crypto/testing`).
 * Nunca se importan desde código de producción; por eso no salen en `index.ts`.
 *
 * Regla para el futuro `KmsKeyWrapper`: debe rechazar en `unwrap` todo `kmsKeyVersion` que
 * empiece con `local/`, para que un box sellado con la KEK de prueba nunca se acepte en producción.
 */
export { LocalKeyWrapper, kekDePrueba } from "./local-key-wrapper";
