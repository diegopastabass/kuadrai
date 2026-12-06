/**
 * Lógica pura de selección de entorno de Firebase (sin SDK). Evita que una
 * configuración de emuladores llegue a la plataforma o a un proyecto real:
 * con emuladores, Auth acepta tokens sin firma real, así que mezclar ambos
 * mundos sería un bypass de autenticación. Tests en `entorno.test.ts`.
 */

export const PREFIJO_DEMO = "demo-";

export type VariablesEntorno = Readonly<Record<string, string | undefined>>;

export class EntornoFirebaseInseguro extends Error {
  constructor(motivo: string) {
    super(`Configuración de Firebase insegura: ${motivo}`);
    this.name = "EntornoFirebaseInseguro";
  }
}

function esDemo(proyecto: string): boolean {
  return proyecto.startsWith(PREFIJO_DEMO);
}

/** projectId del entorno de servidor: `GCLOUD_PROJECT` o `FIREBASE_CONFIG.projectId`. */
export function proyectoDelServidor(env: VariablesEntorno): string | null {
  const gcloud = env.GCLOUD_PROJECT?.trim();
  if (gcloud) return gcloud;
  const crudo = env.FIREBASE_CONFIG;
  if (!crudo) return null;
  try {
    const config: unknown = JSON.parse(crudo);
    if (config && typeof config === "object" && "projectId" in config) {
      const id = (config as { projectId: unknown }).projectId;
      return typeof id === "string" && id.trim() ? id.trim() : null;
    }
  } catch {
    // FIREBASE_CONFIG también puede ser una ruta a un archivo: no la leemos.
  }
  return null;
}

/**
 * ¿Corremos en la plataforma (Cloud Run / App Hosting / Render)? Render define
 * `RENDER=true` en todos sus servicios (deploy de la demo, ADR-0010).
 */
export function enPlataforma(env: VariablesEntorno): boolean {
  return Boolean(env.K_SERVICE || env.FIREBASE_APP_HOSTING || env.RENDER);
}

/** ¿El servidor pide emuladores? */
export function adminPideEmuladores(env: VariablesEntorno): boolean {
  return (
    env.NEXT_PUBLIC_USE_EMULATORS === "true" ||
    env.NODE_ENV === "development" ||
    Boolean(env.FIREBASE_AUTH_EMULATOR_HOST)
  );
}

/**
 * Decide cómo inicializar el Admin SDK. Lanza `EntornoFirebaseInseguro` si se
 * piden emuladores en la plataforma o con un proyecto que no es `demo-*`.
 */
export function modoAdmin(env: VariablesEntorno): "emulador" | "plataforma" {
  if (!adminPideEmuladores(env)) return "plataforma";
  if (enPlataforma(env)) {
    throw new EntornoFirebaseInseguro("emuladores pedidos dentro de la plataforma");
  }
  const proyecto = proyectoDelServidor(env);
  if (proyecto !== null && !esDemo(proyecto)) {
    throw new EntornoFirebaseInseguro("emuladores pedidos con un proyecto que no es demo-*");
  }
  return "emulador";
}

/**
 * Equivalente del navegador: `NEXT_PUBLIC_USE_EMULATORS=true` en un build de
 * producción con un proyecto configurado que no es `demo-*` es un error.
 */
export function validarEmuladoresCliente(entrada: {
  emuladoresExplicitos: boolean;
  produccion: boolean;
  proyectoConfigurado: string | null;
}): void {
  const { emuladoresExplicitos, produccion, proyectoConfigurado } = entrada;
  if (emuladoresExplicitos && produccion && proyectoConfigurado && !esDemo(proyectoConfigurado)) {
    throw new EntornoFirebaseInseguro("emuladores pedidos en producción con un proyecto que no es demo-*");
  }
}
