import "server-only";

/**
 * Admin SDK de Firebase (solo servidor). Inicialización perezosa e idempotente.
 * - Con emuladores: proyecto `demo-kuadrai` sin credenciales. `modoAdmin`
 *   lanza error (y no se inicializa nada) si se piden emuladores dentro de la
 *   plataforma o con un proyecto que no es `demo-*`.
 * - Sin emulador (App Hosting, proyecto `kuadrai`): `initializeApp()` sin
 *   argumentos; toma `FIREBASE_CONFIG` y las credenciales por defecto (ADC)
 *   que inyecta la plataforma. Nunca hay claves en el código.
 */
import { getApp, getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { modoAdmin } from "./entorno";

const PROYECTO_DEMO = "demo-kuadrai";
const HOST_EMULADOR_AUTH = "127.0.0.1:9099";
const HOST_EMULADOR_FIRESTORE = "127.0.0.1:8080";

export function appAdmin(): App {
  if (getApps().length > 0) return getApp();
  if (modoAdmin(process.env) === "emulador") {
    // El Admin SDK detecta el emulador por esta variable de entorno.
    process.env.FIREBASE_AUTH_EMULATOR_HOST ??= HOST_EMULADOR_AUTH;
    process.env.FIRESTORE_EMULATOR_HOST ??= HOST_EMULADOR_FIRESTORE;
    return initializeApp({ projectId: PROYECTO_DEMO });
  }
  return initializeApp();
}

export function authAdmin(): Auth {
  return getAuth(appAdmin());
}

/** Firestore con Admin SDK: el único que escribe (las reglas niegan toda escritura del cliente). */
export function firestoreAdmin(): Firestore {
  return getFirestore(appAdmin());
}
