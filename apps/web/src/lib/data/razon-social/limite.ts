import "server-only";

/**
 * Límite de frecuencia de la búsqueda/confirmación de razón social:
 * 30 por minuto por usuario, en `rateLimits/{uid}.razonSocial`. Reutiliza la
 * ventana fija pura de documentos y escribe con `merge` SOLO su campo, para no
 * pisar los de otras acciones (`siiSync`, `rcvUpload`, …).
 */
import { COLLECTIONS } from "@kuadrai/shared";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { evaluarLimite, type ReglaLimite, type ResultadoLimite } from "@/lib/data/documentos/limite";

export const CAMPO_LIMITE_RAZON_SOCIAL = "razonSocial";
export const LIMITE_RAZON_SOCIAL: ReglaLimite = { max: 30, ventanaMs: 60_000 };

export async function consumirLimiteRazonSocial(uid: string, ahora: () => number = Date.now): Promise<ResultadoLimite> {
  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.rateLimits).doc(uid);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const r = evaluarLimite(snap.exists ? snap.get(CAMPO_LIMITE_RAZON_SOCIAL) : undefined, ahora(), LIMITE_RAZON_SOCIAL);
    if (r.permitido) tx.set(ref, { [CAMPO_LIMITE_RAZON_SOCIAL]: r.siguiente }, { merge: true });
    return r;
  });
}
