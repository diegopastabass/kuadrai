/**
 * Credenciales y peppers de DEMO para el seed sintético.
 * SOLO para los emuladores de Firebase (proyecto `demo-*`): el CLI se niega a
 * correr contra cualquier otro destino. No son secretos ni protegen nada: nunca
 * usarlos en un proyecto real (ahí los peppers viven en Secret Manager).
 */
export const CLAVE_DEMO_EMULADOR = "kuadrai-demo";

/** Dominio reservado (.test, RFC 2606): ningún correo del seed es real. */
export const DOMINIO_DEMO = "demo.kuadrai.test";

/** Pepper de blind index (≥ 32 bytes, exigido por `blindIndex` de `@kuadrai/crypto`). Solo emuladores. */
export const PEPPER_BLIND_INDEX_DEMO = "kuadrai/seed/pepper-blind-index/solo-emuladores/v1";

/** Pepper de tokens de un solo uso (`hmacHex`), distinto del de blind index. Solo emuladores. */
export const PEPPER_TOKENS_DEMO = "kuadrai/seed/pepper-tokens/solo-emuladores/v1";
