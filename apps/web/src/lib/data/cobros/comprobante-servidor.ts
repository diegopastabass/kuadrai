import "server-only";

/**
 * Lectura del comprobante de pago (T-58). Solo el dueño del cobro, solo si está
 * pagado; cualquier otro caso devuelve null (la página responde "no encontrado",
 * sin distinguir "no existe" de "no es tuyo"). Nunca se loguea el contenido.
 */
import { COLLECTIONS, ChargeSchema, EstadoPayoutSchema } from "@kuadrai/shared";
import { idPagoPreparado } from "@/lib/data/pagos/preparar";
import { requerirSesion } from "@/lib/auth/session";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { quitarInvisibles } from "@/lib/data/mandatos/esquemas";
import { armarComprobante, type ComprobanteVista } from "./comprobante";
import { ID_COBRO } from "./politica";

/** Ruta de la página del comprobante (la arma el carril D). */
export function rutaComprobante(chargeId: string): string {
  return `/cobros/${encodeURIComponent(chargeId)}/comprobante`;
}

export async function obtenerComprobante(chargeId: string): Promise<ComprobanteVista | null> {
  const valido = ID_COBRO.test(chargeId);
  const sesion = await requerirSesion(valido ? rutaComprobante(chargeId) : "/cobros");
  if (!valido) return null;
  const db = firestoreAdmin();
  const [snap, perfil, payout] = await Promise.all([
    db.collection(COLLECTIONS.charges).doc(chargeId).get(),
    db.collection(COLLECTIONS.users).doc(sesion.uid).get(),
    db.collection(COLLECTIONS.payouts).doc(idPagoPreparado(chargeId)).get(),
  ]);
  if (!snap.exists) return null;
  const r = ChargeSchema.safeParse(snap.data());
  if (!r.success || r.data.ownerUid !== sesion.uid || r.data.id !== chargeId) return null;
  const visible = perfil.exists ? perfil.get("nombreVisible") : undefined;
  // El nombre completo ("Camila · Cerámica"), sin caracteres de control ni bidi.
  const cobrador = typeof visible === "string" ? quitarInvisibles(visible).trim().slice(0, 80) : "";
  // Pagado con la wallet de la pyme: payout `success` de este cobro y de este cobrador.
  const pagadoConWallet =
    payout.exists &&
    EstadoPayoutSchema.safeParse(payout.get("estado")).data === "success" &&
    payout.get("chargeId") === chargeId &&
    payout.get("cobradorId") === sesion.uid;
  return armarComprobante(r.data, cobrador, Date.now(), pagadoConWallet);
}
