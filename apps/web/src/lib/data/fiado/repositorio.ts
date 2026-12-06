import "server-only";
/**
 * Lecturas de la libreta de fiado con Admin SDK. Las consultas de cobros usan
 * solo filtros de igualdad (`ownerUid`, `origen.tipo`, `origen.id`), que Firestore
 * resuelve con índices simples.
 */
import { COLLECTIONS, ChargeSchema, LedgerSchema, type Charge, type Ledger } from "@kuadrai/shared";
import { requerirSesion } from "@/lib/auth/session";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { ID_LIBRETA, MAX_LIBRETAS, RUTA_FIADO } from "./esquemas";
import { calcularSaldo, ESTADOS_COBRO_EN_CURSO, type SaldoFiado } from "./saldo";

/** Si una consulta de cobros llega a este límite, el saldo no es confiable (podrían faltar pagos). */
export const MAX_COBROS_FIADO = 2_000;

export const llegoAlLimite = (docs: ReadonlyArray<unknown>) => docs.length >= MAX_COBROS_FIADO;

/** Consulta de los cobros `fiado` de una libreta (sirve dentro y fuera de una transacción). */
export function consultaCobrosLibreta(uid: string, ledgerId: string) {
  return firestoreAdmin()
    .collection(COLLECTIONS.charges)
    .where("ownerUid", "==", uid)
    .where("origen.tipo", "==", "fiado")
    .where("origen.id", "==", ledgerId)
    .limit(MAX_COBROS_FIADO);
}

/** Parsea cobros y descarta los corruptos o de otro dueño (sin loguear su contenido). */
export function cobrosValidos(docs: ReadonlyArray<{ data(): unknown }>, uid: string): Charge[] {
  const out: Charge[] = [];
  for (const d of docs) {
    const r = ChargeSchema.safeParse(d.data());
    if (r.success && r.data.ownerUid === uid && r.data.origen.tipo === "fiado") out.push(r.data);
  }
  return out;
}

/** Parsea una libreta y verifica que sea del usuario. */
export function libretaPropia(datos: unknown, uid: string): Ledger | null {
  const r = LedgerSchema.safeParse(datos);
  return r.success && r.data.ownerUid === uid ? r.data : null;
}

/** Lee una libreta del usuario (fuera de transacción). `null` si no existe o es ajena. */
export async function leerLibretaPropia(uid: string, ledgerId: string): Promise<Ledger | null> {
  if (!ID_LIBRETA.test(ledgerId)) return null;
  const snap = await firestoreAdmin().collection(COLLECTIONS.ledgers).doc(ledgerId).get();
  return snap.exists ? libretaPropia(snap.data(), uid) : null;
}

/** Cobros de la libreta y si la consulta llegó al límite (saldo no confiable). */
export async function leerCobrosLibreta(uid: string, ledgerId: string): Promise<{ cobros: Charge[]; completo: boolean }> {
  const snap = await consultaCobrosLibreta(uid, ledgerId).get();
  return { cobros: cobrosValidos(snap.docs, uid), completo: !llegoAlLimite(snap.docs) };
}

export interface MovimientoVista {
  id: string;
  tipo: "cargo" | "abono";
  monto: number;
  detalle: string;
  porLink: boolean;
  creadoEn: number;
}

export interface LinkAbierto {
  id: string;
  referencia: string;
  monto: number;
  estado: Charge["estado"];
  url?: string;
  creadoEn: number;
}

export interface LibretaVista {
  id: string;
  clienteNombre: string;
  tope?: number;
  saldo: SaldoFiado;
  /** false si la consulta de cobros llegó al límite: no se ofrece "Cobrar con link". */
  saldoConfiable: boolean;
  /** Movimientos de la libreta más los abonos por link pagados, más recientes primero. */
  movimientos: MovimientoVista[];
  linksAbiertos: LinkAbierto[];
  actualizadoEn: number;
}

const MAX_MOVIMIENTOS_VISTA = 30;

/**
 * Libretas del usuario con su saldo vigente (descuenta los cobros por link
 * pagados). DAL: verifica la sesión y que el `uid` pedido sea el de la sesión.
 */
export async function listarLibretas(uid: string): Promise<LibretaVista[]> {
  const sesion = await requerirSesion(RUTA_FIADO);
  if (sesion.uid !== uid) throw new Error("No autorizado");
  const db = firestoreAdmin();
  const [snapLibretas, snapCobros] = await Promise.all([
    db.collection(COLLECTIONS.ledgers).where("ownerUid", "==", uid).limit(MAX_LIBRETAS).get(),
    db.collection(COLLECTIONS.charges).where("ownerUid", "==", uid).where("origen.tipo", "==", "fiado").limit(MAX_COBROS_FIADO).get(),
  ]);
  const saldoConfiable = !llegoAlLimite(snapCobros.docs);
  const cobrosPorLibreta = new Map<string, Charge[]>();
  for (const c of cobrosValidos(snapCobros.docs, uid)) {
    const lista = cobrosPorLibreta.get(c.origen.id) ?? [];
    lista.push(c);
    cobrosPorLibreta.set(c.origen.id, lista);
  }

  const vistas: LibretaVista[] = [];
  for (const doc of snapLibretas.docs) {
    const libreta = libretaPropia(doc.data(), uid);
    if (!libreta) continue;
    const cobros = cobrosPorLibreta.get(libreta.id) ?? [];
    const saldo = calcularSaldo(libreta, cobros);
    const registrados = new Set(libreta.movimientos.map((m) => m.chargeId).filter(Boolean));
    const movimientos: MovimientoVista[] = [
      ...libreta.movimientos.map((m) => ({ id: m.id, tipo: m.tipo, monto: m.monto, detalle: m.detalle, porLink: Boolean(m.chargeId), creadoEn: m.creadoEn })),
      ...cobros
        .filter((c) => (c.estado === "pagado" || c.estado === "conciliado") && !registrados.has(c.id))
        .map((c) => ({ id: c.id, tipo: "abono" as const, monto: c.monto, detalle: `Abono por link ${c.referencia}`, porLink: true, creadoEn: c.pagadoEn ?? c.actualizadoEn })),
    ]
      .sort((a, b) => b.creadoEn - a.creadoEn)
      .slice(0, MAX_MOVIMIENTOS_VISTA);
    const linksAbiertos = cobros
      .filter((c) => ESTADOS_COBRO_EN_CURSO.has(c.estado))
      .sort((a, b) => b.creadoEn - a.creadoEn)
      .map((c) => ({ id: c.id, referencia: c.referencia, monto: c.monto, estado: c.estado, ...(c.url ? { url: c.url } : {}), creadoEn: c.creadoEn }));
    vistas.push({
      id: libreta.id,
      clienteNombre: libreta.clienteNombre,
      ...(libreta.tope !== undefined ? { tope: libreta.tope } : {}),
      saldo,
      saldoConfiable,
      movimientos,
      linksAbiertos,
      actualizadoEn: libreta.actualizadoEn,
    });
  }
  return vistas.sort((a, b) => b.saldo.saldo - a.saldo.saldo || a.clienteNombre.localeCompare(b.clienteNombre, "es"));
}
