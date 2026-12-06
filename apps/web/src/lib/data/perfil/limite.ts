import "server-only";

/**
 * Límite de intentos de `crearPerfil`: 5 cada 24 h por uid, en
 * `rateLimits/{uid}.crearPerfil`. Reutiliza la ventana fija pura de documentos y
 * escribe con `merge` SOLO su campo, para no pisar los de otras acciones.
 */
import { COLLECTIONS } from "@kuadrai/shared";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { evaluarLimite, type ResultadoLimite } from "@/lib/data/documentos/limite";
import { LIMITE_CREAR_PERFIL } from "./politica";

export const CAMPO_LIMITE_CREAR_PERFIL = "crearPerfil";

export async function consumirLimiteCrearPerfil(uid: string, ahora: () => number = Date.now): Promise<ResultadoLimite> {
  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.rateLimits).doc(uid);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const r = evaluarLimite(snap.exists ? snap.get(CAMPO_LIMITE_CREAR_PERFIL) : undefined, ahora(), LIMITE_CREAR_PERFIL);
    if (r.permitido) tx.set(ref, { [CAMPO_LIMITE_CREAR_PERFIL]: r.siguiente }, { merge: true });
    return r;
  });
}
