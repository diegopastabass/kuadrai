import "server-only";

/**
 * Admin SDK de Firebase (solo servidor). Inicialización perezosa e idempotente.
 * - Con emuladores: proyecto `demo-kuadrai` sin credenciales.
 * - Sin emulador (App Hosting, proyecto `kuadrai`): `initializeApp()` sin
 *   argumentos; toma `FIREBASE_CONFIG` y las credenciales por defecto (ADC)
 *   que inyecta la plataforma. Nunca hay claves en el código.
 */
import { getApp, getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";

const PROYECTO_DEMO = "demo-kuadrai";
const HOST_EMULADOR_AUTH = "127.0.0.1:9099";

function usaEmuladores(): boolean {
  return (
    process.env.NEXT_PUBLIC_USE_EMULATORS === "true" ||
    process.env.NODE_ENV === "development" ||
    Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST)
  );
}

export function appAdmin(): App {
  if (getApps().length > 0) return getApp();
  if (usaEmuladores()) {
    // El Admin SDK detecta el emulador por esta variable de entorno.
    process.env.FIREBASE_AUTH_EMULATOR_HOST ??= HOST_EMULADOR_AUTH;
    return initializeApp({ projectId: PROYECTO_DEMO });
  }
  return initializeApp();
}

export function authAdmin(): Auth {
  return getAuth(appAdmin());
}
