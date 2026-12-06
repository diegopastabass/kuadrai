import "server-only";

/**
 * Lecturas para la pantalla /conciliacion (T-14). Verifica la sesión y el
 * dueño de cada documento (defensa en profundidad).
 */
import { BankMovementSchema, COLLECTIONS, ReconciliationSchema, type BankMovement, type Charge, type Reconciliation } from "@kuadrai/shared";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { autorizar } from "./servidor";

/** Tope de conciliaciones que se muestran (MVP). */
export const LIMITE_CONCILIACIONES_VISTA = 200;

export interface ConciliacionConMovimientos {
  conciliacion: Reconciliation;
  movimientos: BankMovement[];
  /**
   * Propuesta que aplica a un cobro cuyo link de Payku sigue activo (enviado o
   * pendiente): si se confirma, el cliente igual podría pagarlo otra vez.
   */
  cobroConLinkActivo: boolean;
}

/** Estados de cobro con el link de pago todavía pagable. */
const ESTADOS_LINK_ACTIVO: ReadonlySet<Charge["estado"]> = new Set(["enviado", "pendiente"]);

const ORDEN_ESTADO: Record<Reconciliation["estado"], number> = { propuesto: 0, confirmado: 1, rechazado: 2 };

export async function listarConciliaciones(uid: string): Promise<ConciliacionConMovimientos[]> {
  await autorizar(uid);
  const db = firestoreAdmin();
  const snap = await db.collection(COLLECTIONS.reconciliations).where("ownerUid", "==", uid).limit(LIMITE_CONCILIACIONES_VISTA).get();
  const conciliaciones: Reconciliation[] = [];
  for (const d of snap.docs) {
    const r = ReconciliationSchema.safeParse({ ...d.data(), id: d.id });
    if (r.success && r.data.ownerUid === uid) conciliaciones.push(r.data);
  }

  const ids = [...new Set(conciliaciones.flatMap((c) => c.movementIds))];
  const movSnaps = ids.length > 0 ? await db.getAll(...ids.map((id) => db.collection(COLLECTIONS.bankMovements).doc(id))) : [];
  const movimientos = new Map<string, BankMovement>();
  for (const s of movSnaps) {
    const r = BankMovementSchema.safeParse({ ...s.data(), id: s.id });
    if (s.exists && r.success && r.data.ownerUid === uid) movimientos.set(s.id, r.data);
  }

  // Cobros de las propuestas: ¿su link sigue activo? (solo estado, del mismo dueño).
  const idsCobro = [...new Set(conciliaciones.filter((c) => c.estado === "propuesto").flatMap((c) => c.objetivos.filter((o) => o.tipo === "charge").map((o) => o.id)))];
  const cobroSnaps = idsCobro.length > 0 ? await db.getAll(...idsCobro.map((id) => db.collection(COLLECTIONS.charges).doc(id))) : [];
  const linkActivo = new Set(
    cobroSnaps.filter((s) => s.exists && s.get("ownerUid") === uid && ESTADOS_LINK_ACTIVO.has(s.get("estado") as Charge["estado"])).map((s) => s.id),
  );

  return conciliaciones
    .sort((a, b) => ORDEN_ESTADO[a.estado] - ORDEN_ESTADO[b.estado] || b.confianza - a.confianza || b.creadoEn - a.creadoEn || a.id.localeCompare(b.id))
    .map((c) => ({
      conciliacion: c,
      movimientos: c.movementIds.flatMap((id) => movimientos.get(id) ?? []),
      cobroConLinkActivo: c.estado === "propuesto" && c.objetivos.some((o) => o.tipo === "charge" && linkActivo.has(o.id)),
    }));
}
