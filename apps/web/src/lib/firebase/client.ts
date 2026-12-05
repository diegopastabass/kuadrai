"use client";

/**
 * SDK web de Firebase (solo navegador). Orden de configuración:
 *  1. Emuladores (`NEXT_PUBLIC_USE_EMULATORS === "true"` o desarrollo): proyecto
 *     `demo-kuadrai` con una apiKey de relleno que el emulador acepta.
 *  2. Variables `NEXT_PUBLIC_FIREBASE_*`.
 *  3. JSON de `FIREBASE_WEBAPP_CONFIG` (lo inyecta App Hosting en el build).
 *  4. Último recurso: `initializeApp()` sin argumentos (autoinit del SDK).
 * No hay claves reales en el código. App Check se agrega en otra tarea.
 */
import { getApp, getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from "firebase/app";
import { connectAuthEmulator, getAuth, inMemoryPersistence, initializeAuth, type Auth } from "firebase/auth";
import { validarEmuladoresCliente } from "./entorno";

const PROYECTO_DEMO = "demo-kuadrai";
const HOST_EMULADOR_AUTH = "http://127.0.0.1:9099";

/** Emuladores si se piden explícitamente o si estamos en desarrollo. */
export const usaEmuladores =
  process.env.NEXT_PUBLIC_USE_EMULATORS === "true" || process.env.NODE_ENV === "development";

const CONFIG_EMULADOR: FirebaseOptions = {
  apiKey: "demo-api-key-solo-emulador",
  authDomain: `${PROYECTO_DEMO}.firebaseapp.com`,
  projectId: PROYECTO_DEMO,
};

function configDesdeVariablesPublicas(): FirebaseOptions | null {
  // Referencias literales a process.env para que Next las inyecte en el bundle.
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  if (!apiKey || !projectId) return null;
  return {
    apiKey,
    projectId,
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || `${projectId}.firebaseapp.com`,
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || undefined,
  };
}

function configDesdeAppHosting(): FirebaseOptions | null {
  // Solo llega al navegador si next.config.ts la expone (`env`); si no, es undefined.
  const crudo = process.env.FIREBASE_WEBAPP_CONFIG;
  if (!crudo) return null;
  try {
    const config = JSON.parse(crudo) as FirebaseOptions;
    return config && typeof config.apiKey === "string" && typeof config.projectId === "string" ? config : null;
  } catch {
    return null;
  }
}

export function appCliente(): FirebaseApp {
  if (getApps().length > 0) return getApp();
  const config = configDesdeVariablesPublicas() ?? configDesdeAppHosting();
  // Emuladores + build de producción + proyecto real = error (ver entorno.ts).
  validarEmuladoresCliente({
    emuladoresExplicitos: process.env.NEXT_PUBLIC_USE_EMULATORS === "true",
    produccion: process.env.NODE_ENV === "production",
    proyectoConfigurado: config?.projectId ?? null,
  });
  if (usaEmuladores) return initializeApp(CONFIG_EMULADOR);
  return config ? initializeApp(config) : initializeApp();
}

let authCliente: Auth | null = null;

/**
 * Auth del navegador con persistencia en memoria: la sesión real vive en la
 * cookie HttpOnly del servidor, así que no dejamos tokens en IndexedDB.
 */
export function authDelCliente(): Auth {
  if (authCliente) return authCliente;
  const app = appCliente();
  let auth: Auth;
  try {
    auth = initializeAuth(app, { persistence: inMemoryPersistence });
  } catch {
    // Ya inicializado (p. ej. recarga en caliente): reutilizamos la instancia.
    auth = getAuth(app);
  }
  if (usaEmuladores && !auth.emulatorConfig) {
    connectAuthEmulator(auth, HOST_EMULADOR_AUTH, { disableWarnings: true });
  }
  authCliente = auth;
  return auth;
}
