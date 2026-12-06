import "server-only";

/**
 * Lecturas para "Cobrar esta boleta" (patrón DAL): cobros del acuerdo y boletas
 * del acuerdo, solo del dueño de la sesión. La regla vive en `cobro-boleta.ts`.
 */
import { AgreementSchema, ChargeSchema, COLLECTIONS, ReceiptSchema, type Agreement, type Charge, type Receipt } from "@kuadrai/shared";
import { requerirSesion } from "@/lib/auth/session";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { asignarCobros, puedeCobrarBoleta, type CobroDeAcuerdo } from "./cobro-boleta";

/** Tope de lectura: un acuerdo de demo tiene unos pocos cobros y boletas. */
const LIMITE_LECTURA = 200;

/** Cómo se ve la boleta en la interfaz: se puede cobrar, o ya tiene cobro. */
export type EstadoCobroBoleta =
  | { tipo: "cobrable"; monto: number }
  | { tipo: "cobrada"; referencia: string; estado: Charge["estado"] }
  | { tipo: "no_cobrable" };

/** Cobros vivos o no del acuerdo, creados por el dueño (origen "acuerdo"). */
async function leerCobrosDeAcuerdo(uid: string, agreementId: string): Promise<CobroDeAcuerdo[]> {
  const snap = await firestoreAdmin()
    .collection(COLLECTIONS.charges)
    .where("ownerUid", "==", uid)
    .where("origen.tipo", "==", "acuerdo")
    .where("origen.id", "==", agreementId)
    .limit(LIMITE_LECTURA)
    .get();
  const cobros: CobroDeAcuerdo[] = [];
  for (const d of snap.docs) {
    const c = ChargeSchema.safeParse(d.data());
    if (c.success && c.data.ownerUid === uid && c.data.origen.tipo === "acuerdo" && c.data.origen.id === agreementId) {
      cobros.push({ id: c.data.id, referencia: c.data.referencia, monto: c.data.monto, estado: c.data.estado, creadoEn: c.data.creadoEn });
    }
  }
  return cobros;
}

/** Boletas del acuerdo emitidas por el dueño. */
async function leerBoletasDeAcuerdo(uid: string, agreementId: string): Promise<Receipt[]> {
  const snap = await firestoreAdmin()
    .collection(COLLECTIONS.receipts)
    .where("ownerUid", "==", uid)
    .where("agreementId", "==", agreementId)
    .limit(LIMITE_LECTURA)
    .get();
  const boletas: Receipt[] = [];
  for (const d of snap.docs) {
    const r = ReceiptSchema.safeParse(d.data());
    if (r.success && r.data.ownerUid === uid && r.data.agreementId === agreementId) boletas.push(r.data);
  }
  return boletas;
}

/** Acuerdo del dueño como freelancer (o `null`). */
async function leerAcuerdoPropio(uid: string, agreementId: string): Promise<Agreement | null> {
  const snap = await firestoreAdmin().collection(COLLECTIONS.agreements).doc(agreementId).get();
  const a = snap.exists ? AgreementSchema.safeParse(snap.data()) : null;
  return a?.success && a.data.ownerUid === uid && a.data.freelancerUid === uid ? a.data : null;
}

/** Contrasta el uid pedido con el de la sesión (patrón DAL). */
async function exigirDueno(uid: string): Promise<void> {
  const sesion = await requerirSesion();
  if (sesion.uid !== uid) throw new Error("Acceso denegado");
}

/** Acuerdo propio, sus boletas y sus cobros, para decidir si una boleta se puede cobrar. */
export async function leerContextoCobroBoleta(uid: string, agreementId: string): Promise<{ acuerdo: Agreement | null; boletas: Receipt[]; cobros: CobroDeAcuerdo[] }> {
  await exigirDueno(uid);
  const [acuerdo, boletas, cobros] = await Promise.all([leerAcuerdoPropio(uid, agreementId), leerBoletasDeAcuerdo(uid, agreementId), leerCobrosDeAcuerdo(uid, agreementId)]);
  return { acuerdo, boletas, cobros };
}

/** receiptId → estado de cobro, para las boletas del acuerdo (las sin vincular no se cobran). */
export async function estadoCobroDeBoletas(uid: string, agreementId: string): Promise<Record<string, EstadoCobroBoleta>> {
  await exigirDueno(uid);
  const [boletas, cobros] = await Promise.all([leerBoletasDeAcuerdo(uid, agreementId), leerCobrosDeAcuerdo(uid, agreementId)]);
  const asignacion = asignarCobros(boletas, cobros);
  const salida: Record<string, EstadoCobroBoleta> = {};
  for (const b of boletas) {
    const r = puedeCobrarBoleta(b, asignacion);
    salida[b.id] = r.ok
      ? { tipo: "cobrable", monto: r.monto }
      : r.motivo === "ya_cobrada" && r.cobro
        ? { tipo: "cobrada", referencia: r.cobro.referencia, estado: r.cobro.estado }
        : { tipo: "no_cobrable" };
  }
  return salida;
}
