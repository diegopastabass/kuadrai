import "server-only";
import { crearSealer, EnvKeyWrapper, type FieldSealer } from "@kuadrai/crypto";
// Única excepción a la regla de ESLint: solo se usa en modo emulador (ver abajo).
import { LocalKeyWrapper, PEPPER_BLIND_INDEX_DEMO, PEPPER_TOKENS_DEMO, kekDePrueba } from "@kuadrai/crypto/testing";
import { appAdmin } from "@/lib/firebase/admin";
import { modoAdmin } from "@/lib/firebase/entorno";

/**
 * Sellador de campos y peppers para el servidor.
 * - Emulador (proyecto demo-*): KEK y peppers de prueba, iguales a los del seed.
 * - Plataforma: KEK que la plataforma inyecta en `KUADRAI_KEK_B64` (variable secreta
 *   de Render, ADR-0010; antes Secret Manager vía App Hosting)
 *   (`EnvKeyWrapper`, ADR-0009). Si falta, tiene otro largo o es la KEK de prueba,
 *   lanza y no guarda nada en caché: nunca se cifra con la KEK de prueba fuera de
 *   los emuladores. Cloud KMS queda para después (plan de migración en el ADR).
 */
let cache: FieldSealer | undefined;

export function obtenerSealer(): FieldSealer {
  if (cache) return cache;
  if (modoAdmin(process.env) !== "emulador") {
    // Lanza KekInvalidaError (sin el valor) si la KEK no sirve.
    cache = crearSealer(new EnvKeyWrapper(process.env));
    return cache;
  }
  appAdmin(); // fija FIRESTORE_EMULATOR_HOST, que el guard de LocalKeyWrapper exige
  cache = crearSealer(new LocalKeyWrapper(kekDePrueba()));
  return cache;
}

function pepper(nombre: "KUADRAI_PEPPER_BLIND_INDEX" | "KUADRAI_PEPPER_TOKENS", demo: string): string {
  if (modoAdmin(process.env) === "emulador") return demo;
  const valor = process.env[nombre];
  if (!valor || Buffer.byteLength(valor) < 32) throw new Error(`${nombre} no configurado`);
  // Defensa en profundidad: fuera del emulador nunca se acepta el pepper de demo (firmas del seed).
  if (valor === demo) throw new Error(`${nombre} usa el valor de demo`);
  return valor;
}

/** Pepper de blind index (RUT, teléfono). Distinto del de tokens. */
export const pepperBlindIndex = () => pepper("KUADRAI_PEPPER_BLIND_INDEX", PEPPER_BLIND_INDEX_DEMO);
/** Pepper de tokens de un solo uso (links de confirmación). */
export const pepperTokens = () => pepper("KUADRAI_PEPPER_TOKENS", PEPPER_TOKENS_DEMO);
