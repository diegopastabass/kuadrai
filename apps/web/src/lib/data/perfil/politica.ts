/**
 * Reglas puras del registro (T-55, sin SDK ni Next), testeadas en `politica.test.ts`.
 *
 * Con la apiKey pública cualquiera puede crear un usuario de Firebase Auth por
 * REST, así que `crearPerfil` es la puerta real: decide quién obtiene perfil y
 * roles. En la nube queda CERRADO por defecto.
 */
import { enPlataforma, modoAdmin, type VariablesEntorno } from "../../firebase/entorno";

/** Intentos de `crearPerfil` por uid: 5 cada 24 h (la unicidad del RUT no debe ser un oráculo barato). */
export const LIMITE_CREAR_PERFIL = { max: 5, ventanaMs: 24 * 60 * 60_000 } as const;

/**
 * ¿Se aceptan registros nuevos?
 * - En el emulador (modo emulador de `modoAdmin`, proyecto demo-*, fuera de la plataforma): sí.
 * - En cualquier otro lado, solo con `KUADRAI_REGISTRO_ABIERTO === "1"` (valor exacto).
 *   La variable NO está en `apphosting.yaml`: abrir el registro es una decisión explícita.
 * - Una configuración insegura de emuladores (modoAdmin lanza) lo niega.
 */
export function registroAbierto(env: VariablesEntorno): boolean {
  let emulador: boolean;
  try {
    emulador = modoAdmin(env) === "emulador";
  } catch {
    return false;
  }
  if (emulador && !enPlataforma(env)) return true;
  return env.KUADRAI_REGISTRO_ABIERTO === "1";
}
