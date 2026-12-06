import "server-only";
import { COLLECTIONS, ChargeSchema, type Charge } from "@kuadrai/shared";
import { requerirSesion } from "@/lib/auth/session";
import { firestoreAdmin } from "@/lib/firebase/admin";

/** Fila de la lista de ventas por chat: sin el email sellado del comprador. */
export interface VentaListada {
  id: string;
  referencia: string;
  asunto: string;
  cliente?: string;
  monto: number;
  estado: Charge["estado"];
  provider: Charge["provider"];
  url?: string;
  creadoEn: number;
  reconsultaPendiente: boolean;
  /**
   * T-46: el correo que se le pasó a Payku es el del propio vendedor (venta por
   * WhatsApp sin el correo del comprador). La interfaz debe decir "comparte el
   * link o pide el correo del comprador". Ausente = no aplica.
   */
  pagadorEmailEsPropio?: true;
}

const MAX_VENTAS = 500;

/**
 * Cobros `venta_chat` del usuario, más recientes primero. DAL: verifica la
 * sesión y que el `uid` pedido sea el de la sesión. Solo filtros de igualdad
 * (`ownerUid`, `origen.tipo`), que Firestore resuelve con índices simples; el
 * orden se hace en memoria.
 */
export async function listarVentas(uid: string): Promise<VentaListada[]> {
  const sesion = await requerirSesion("/ventas");
  if (sesion.uid !== uid) throw new Error("No autorizado");
  const snap = await firestoreAdmin()
    .collection(COLLECTIONS.charges)
    .where("ownerUid", "==", uid)
    .where("origen.tipo", "==", "venta_chat")
    .limit(MAX_VENTAS)
    .get();
  const filas: VentaListada[] = [];
  for (const doc of snap.docs) {
    const r = ChargeSchema.safeParse(doc.data());
    if (!r.success || r.data.ownerUid !== uid || r.data.origen.tipo !== "venta_chat") continue;
    const c = r.data;
    filas.push({
      id: c.id,
      referencia: c.referencia,
      asunto: c.asunto,
      ...(c.pagadorNombre ? { cliente: c.pagadorNombre } : {}),
      monto: c.monto,
      estado: c.estado,
      provider: c.provider,
      ...(c.url ? { url: c.url } : {}),
      creadoEn: c.creadoEn,
      reconsultaPendiente: c.reconsultaPendiente === true,
      ...(c.pagadorEmailEsPropio === true ? { pagadorEmailEsPropio: true as const } : {}),
    });
  }
  return filas.sort((a, b) => b.creadoEn - a.creadoEn);
}
