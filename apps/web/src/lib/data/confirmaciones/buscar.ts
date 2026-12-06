import "server-only";

/**
 * Búsqueda de una confirmación por su token (página pública y su acción).
 * Se busca por el HMAC (igualdad sobre un campo: índice automático) y se vuelve
 * a comparar en tiempo constante. Cero o más de un resultado → inválido.
 */
import type { Transaction } from "firebase-admin/firestore";
import { COLLECTIONS, ConfirmationSchema, type Confirmation } from "@kuadrai/shared";
import { firestoreAdmin } from "../../firebase/admin";
import { tokenCalza } from "./token";

export async function buscarConfirmacion(token: string, tokenHash: string, pepper: string, tx?: Transaction): Promise<Confirmation | null> {
  const consulta = firestoreAdmin().collection(COLLECTIONS.confirmations).where("tokenHash", "==", tokenHash).limit(2);
  const snap = tx ? await tx.get(consulta) : await consulta.get();
  if (snap.docs.length !== 1) return null;
  const r = ConfirmationSchema.safeParse(snap.docs[0]!.data());
  if (!r.success || !tokenCalza(token, r.data.tokenHash, pepper)) return null;
  return r.data;
}
