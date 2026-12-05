/** Validación pura del entorno del CLI: el seed solo corre contra emuladores `demo-*`. */
export const PROYECTO_POR_DEFECTO = "demo-kuadrai";

export type ResultadoEntorno = { ok: true; projectId: string } | { ok: false; errores: string[] };

export function validarEntornoEmulador(env: Readonly<Record<string, string | undefined>>): ResultadoEntorno {
  const errores: string[] = [];
  if (!env.FIRESTORE_EMULATOR_HOST?.trim()) {
    errores.push("Falta FIRESTORE_EMULATOR_HOST: el seed solo escribe en el emulador de Firestore.");
  }
  if (!env.FIREBASE_AUTH_EMULATOR_HOST?.trim()) {
    errores.push("Falta FIREBASE_AUTH_EMULATOR_HOST: el seed solo crea usuarios en el emulador de Auth.");
  }
  const projectId = env.GCLOUD_PROJECT?.trim() || PROYECTO_POR_DEFECTO;
  if (!projectId.startsWith("demo-")) {
    errores.push(`El proyecto "${projectId}" no empieza con "demo-": el seed nunca corre contra un proyecto real.`);
  }
  return errores.length > 0 ? { ok: false, errores } : { ok: true, projectId };
}
