/**
 * Credenciales y peppers de DEMO para el seed sintético.
 * SOLO para los emuladores de Firebase (proyecto `demo-*`): el CLI se niega a
 * correr contra cualquier otro destino. No son secretos ni protegen nada: nunca
 * usarlos en un proyecto real (ahí los peppers viven en Secret Manager).
 */
export const CLAVE_DEMO_EMULADOR = "kuadrai-demo";

/** Dominio reservado (.test, RFC 2606): ningún correo del seed es real. */
export const DOMINIO_DEMO = "demo.kuadrai.test";

/** Peppers de demo: viven en @kuadrai/crypto/testing para que seed y app calcen. Solo emuladores. */
export { PEPPER_BLIND_INDEX_DEMO, PEPPER_TOKENS_DEMO } from "@kuadrai/crypto/testing";
