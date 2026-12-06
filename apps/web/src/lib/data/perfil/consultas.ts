import "server-only";

/**
 * Estado del registro del usuario con sesión (T-55), para que la UI decida si
 * mostrar el formulario de perfil. No devuelve datos del perfil (ni RUT ni nombre).
 */
import { COLLECTIONS } from "@kuadrai/shared";
import { requerirSesion } from "@/lib/auth/session";
import { firestoreAdmin } from "@/lib/firebase/admin";
import type { EstadoPerfil } from "./esquemas";
import { registroAbierto } from "./politica";

export async function obtenerEstadoPerfil(): Promise<EstadoPerfil> {
  const { uid, roles } = await requerirSesion();
  const snap = await firestoreAdmin().collection(COLLECTIONS.users).doc(uid).get();
  return {
    tienePerfil: snap.exists,
    tieneRoles: roles.length > 0,
    registroAbierto: registroAbierto(process.env),
  };
}
