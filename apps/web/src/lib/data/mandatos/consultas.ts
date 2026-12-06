import "server-only";

/**
 * Lecturas de mandatos (DAL, T-10c). Todo verifica la sesión: el uid pedido
 * debe ser el de `requerirSesion()`. De los freelancers solo se lee el nombre.
 */
import { AgreementSchema, COLLECTIONS, MandateSchema, type Mandate } from "@kuadrai/shared";
import { requerirSesion } from "@/lib/auth/session";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { firmaMandatoValida } from "./firma";
import { nombreCorto, RUTA_MANDATOS } from "./esquemas";

/** Tope de lectura (MVP). */
export const LIMITE_MANDATOS = 200;
const LIMITE_ACUERDOS = 200;

async function autorizar(uid: string): Promise<void> {
  const sesion = await requerirSesion(RUTA_MANDATOS);
  if (sesion.uid !== uid) throw new Error("No autorizado");
}

export interface MandatoVista {
  mandato: Mandate;
  firmaValida: boolean;
}

/** Mandatos del usuario, más recientes primero, con su firma verificada. */
export async function listarMandatos(uid: string): Promise<MandatoVista[]> {
  await autorizar(uid);
  const snap = await firestoreAdmin().collection(COLLECTIONS.mandates).where("ownerUid", "==", uid).limit(LIMITE_MANDATOS).get();
  const out: MandatoVista[] = [];
  for (const d of snap.docs) {
    const r = MandateSchema.safeParse({ ...d.data(), id: d.id });
    if (r.success && r.data.ownerUid === uid) out.push({ mandato: r.data, firmaValida: firmaMandatoValida(uid, r.data) });
  }
  return out.sort((a, b) => b.mandato.creadoEn - a.mandato.creadoEn || a.mandato.id.localeCompare(b.mandato.id));
}

export interface PrestadorVista {
  uid: string;
  nombre: string;
}

/** uid → nombre corto de los usuarios pedidos (solo `nombreVisible`). */
export async function nombresDeUsuarios(uids: readonly string[]): Promise<Map<string, string>> {
  const unicos = [...new Set(uids)];
  if (unicos.length === 0) return new Map();
  const db = firestoreAdmin();
  const snaps = await db.getAll(...unicos.map((u) => db.collection(COLLECTIONS.users).doc(u)));
  return new Map(snaps.map((s) => [s.id, nombreCorto(typeof s.get("nombreVisible") === "string" ? (s.get("nombreVisible") as string) : undefined)]));
}

/**
 * Freelancers con un acuerdo activo donde el usuario es el cliente
 * (`agreements.clienteUid`): son las únicas contrapartes que puede autorizar.
 */
export async function listarPrestadores(uid: string): Promise<PrestadorVista[]> {
  await autorizar(uid);
  const snap = await firestoreAdmin().collection(COLLECTIONS.agreements).where("clienteUid", "==", uid).limit(LIMITE_ACUERDOS).get();
  const uids = new Set<string>();
  for (const d of snap.docs) {
    const a = AgreementSchema.safeParse({ ...d.data(), id: d.id });
    if (a.success && a.data.clienteUid === uid && a.data.estado === "activo" && a.data.freelancerUid !== uid) uids.add(a.data.freelancerUid);
  }
  const nombres = await nombresDeUsuarios([...uids]);
  return [...uids].map((u) => ({ uid: u, nombre: nombres.get(u) ?? "tu prestador" })).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}
