import "server-only";

/**
 * Lectura de la vista "Modo cuadre" (T-15). Verifica la sesión y el dueño de
 * cada documento (defensa en profundidad). Todas las consultas son por igualdad
 * sobre `ownerUid` (y `in` sobre estado) con `limit()`: no necesitan índices
 * compuestos nuevos.
 */
import {
  BankMovementSchema,
  ChargeSchema,
  COLLECTIONS,
  ReceiptSchema,
  ReconciliationSchema,
  TaxDocumentSchema,
  type Charge,
} from "@kuadrai/shared";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { consentimientoCartolaVigente } from "@/lib/data/cartolas/servidor";
import { autorizar } from "@/lib/data/conciliacion/servidor";
import { consentimientoVigente } from "@/lib/data/documentos/consentimiento-servidor";
import type { VistaCuadre } from "./tipos";
import { armarVistaCuadre } from "./vista";

/** Topes de lectura (MVP). Si alguno se alcanza, la vista se marca `parcial`. */
export const LIMITES_CUADRE = {
  movimientos: 300,
  cobros: 300,
  documentos: 300,
  boletas: 200,
  conciliaciones: 500,
} as const;

const COBROS_LEIDOS: Charge["estado"][] = ["enviado", "pendiente", "pagado", "conciliado"];
const ESTADOS_LINK_ACTIVO: ReadonlySet<string> = new Set(["enviado", "pendiente"]);

function propios<T extends { ownerUid: string }>(docs: Array<{ id: string; data(): unknown }>, uid: string, parse: (d: unknown) => { success: true; data: T } | { success: false }): T[] {
  const out: T[] = [];
  for (const d of docs) {
    const r = parse({ ...(d.data() as object), id: d.id });
    if (r.success && r.data.ownerUid === uid) out.push(r.data);
  }
  return out;
}

function fechaCorta(fecha: string): string {
  const [a, m, d] = fecha.split("-");
  return `${d}-${m}-${a}`;
}

export async function obtenerCuadre(uid: string): Promise<VistaCuadre> {
  await autorizar(uid);
  const db = firestoreAdmin();
  const porDueno = (nombre: string) => db.collection(nombre).where("ownerUid", "==", uid);
  const [movSnap, cobrosSnap, docsSnap, boletasSnap, recSnap, consCartola, consRcv] = await Promise.all([
    porDueno(COLLECTIONS.bankMovements).limit(LIMITES_CUADRE.movimientos).get(),
    porDueno(COLLECTIONS.charges).where("estado", "in", COBROS_LEIDOS).limit(LIMITES_CUADRE.cobros).get(),
    porDueno(COLLECTIONS.taxDocuments).limit(LIMITES_CUADRE.documentos).get(),
    porDueno(COLLECTIONS.receipts).limit(LIMITES_CUADRE.boletas).get(),
    porDueno(COLLECTIONS.reconciliations).limit(LIMITES_CUADRE.conciliaciones).get(),
    consentimientoCartolaVigente(uid),
    consentimientoVigente(uid, "rcv_archivo"),
  ]);

  const cobros = propios(cobrosSnap.docs, uid, (d) => ChargeSchema.safeParse(d));
  return armarVistaCuadre({
    movimientos: propios(movSnap.docs, uid, (d) => BankMovementSchema.safeParse(d)),
    cobros,
    documentos: propios(docsSnap.docs, uid, (d) => TaxDocumentSchema.safeParse(d)),
    boletas: propios(boletasSnap.docs, uid, (d) => ReceiptSchema.safeParse(d)),
    conciliaciones: propios(recSnap.docs, uid, (d) => ReconciliationSchema.safeParse(d)),
    cobrosConLinkActivo: new Set(cobros.filter((c) => ESTADOS_LINK_ACTIVO.has(c.estado)).map((c) => c.id)),
    consentimientos: {
      cartola: consCartola ? fechaCorta(consCartola.vigenteHasta) : null,
      rcv: consRcv ? fechaCorta(consRcv.vigenteHasta) : null,
    },
    parcial:
      movSnap.size >= LIMITES_CUADRE.movimientos ||
      cobrosSnap.size >= LIMITES_CUADRE.cobros ||
      docsSnap.size >= LIMITES_CUADRE.documentos ||
      boletasSnap.size >= LIMITES_CUADRE.boletas ||
      recSnap.size >= LIMITES_CUADRE.conciliaciones,
  });
}
