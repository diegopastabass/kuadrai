import "server-only";

/**
 * Lecturas de honorarios (patrón DAL). Cada función llama `requerirSesion()` y
 * solo devuelve documentos cuyo `ownerUid` es el de la sesión: el `uid` que
 * recibe es una afirmación del caller que se contrasta con la sesión.
 * Los documentos se validan con Zod; los inválidos se descartan.
 * A la UI nunca llegan campos sellados (RUT, contacto) de las contrapartes.
 */
import {
  AgreementSchema,
  COLLECTIONS,
  CounterpartySchema,
  ReceiptSchema,
  ServiceEntrySchema,
  type Agreement,
  type Counterparty,
  type Receipt,
  type ServiceEntry,
} from "@kuadrai/shared";
import type { z } from "zod";
import { requerirSesion } from "@/lib/auth/session";
import { firestoreAdmin } from "@/lib/firebase/admin";

/** Contraparte sin PII: lo único que la UI necesita para elegir al cliente. */
export type ContraparteVisible = Pick<Counterparty, "id" | "nombre" | "tipo" | "retieneHonorarios">;

class AccesoDenegado extends Error {
  constructor() {
    super("Acceso denegado");
  }
}

/** Contrasta el uid pedido con el de la sesión. */
async function exigirDueno(uid: string): Promise<string> {
  const sesion = await requerirSesion();
  if (sesion.uid !== uid) throw new AccesoDenegado();
  return sesion.uid;
}

function parsear<S extends z.ZodType>(schema: S, datos: unknown): z.infer<S> | null {
  const r = schema.safeParse(datos);
  return r.success ? r.data : null;
}

/** Acuerdos del usuario (como freelancer dueño), del más reciente al más antiguo. */
export async function listarAcuerdos(uid: string): Promise<Agreement[]> {
  const dueno = await exigirDueno(uid);
  const snap = await firestoreAdmin().collection(COLLECTIONS.agreements).where("ownerUid", "==", dueno).get();
  return snap.docs
    .map((d) => parsear(AgreementSchema, d.data()))
    .filter((a): a is Agreement => a !== null && a.ownerUid === dueno)
    .sort((a, b) => b.creadoEn - a.creadoEn);
}

/** Un acuerdo, o `null` si no existe o no es del usuario (misma respuesta para no filtrar existencia). */
export async function obtenerAcuerdo(uid: string, id: string): Promise<Agreement | null> {
  const dueno = await exigirDueno(uid);
  if (!id || id.length > 128 || id.includes("/")) return null;
  const snap = await firestoreAdmin().collection(COLLECTIONS.agreements).doc(id).get();
  const acuerdo = snap.exists ? parsear(AgreementSchema, snap.data()) : null;
  return acuerdo && acuerdo.ownerUid === dueno ? acuerdo : null;
}

/** Registros de un acuerdo del usuario, ordenados por fecha. */
export async function listarRegistros(uid: string, agreementId: string): Promise<ServiceEntry[]> {
  const dueno = await exigirDueno(uid);
  // Igualdades sobre dos campos: Firestore las resuelve sin índice compuesto.
  const snap = await firestoreAdmin()
    .collection(COLLECTIONS.services)
    .where("ownerUid", "==", dueno)
    .where("agreementId", "==", agreementId)
    .get();
  return snap.docs
    .map((d) => parsear(ServiceEntrySchema, d.data()))
    .filter((s): s is ServiceEntry => s !== null && s.ownerUid === dueno)
    .sort((a, b) => (a.fecha === b.fecha ? a.creadoEn - b.creadoEn : a.fecha < b.fecha ? -1 : 1));
}

/** Tope de lectura de `listarRegistrosDelUsuario` (auditoría T-54: antes no tenía). */
export const MAX_REGISTROS_USUARIO = 1000;

/** Registros de todos los acuerdos del usuario (para los resúmenes de la lista). */
export async function listarRegistrosDelUsuario(uid: string): Promise<ServiceEntry[]> {
  const dueno = await exigirDueno(uid);
  const snap = await firestoreAdmin().collection(COLLECTIONS.services).where("ownerUid", "==", dueno).limit(MAX_REGISTROS_USUARIO).get();
  return snap.docs.map((d) => parsear(ServiceEntrySchema, d.data())).filter((s): s is ServiceEntry => s !== null && s.ownerUid === dueno);
}

/** Contrapartes que pueden ser cliente de un acuerdo (pymes y personas), sin PII. */
export async function listarContrapartes(uid: string): Promise<ContraparteVisible[]> {
  const dueno = await exigirDueno(uid);
  const snap = await firestoreAdmin().collection(COLLECTIONS.counterparties).where("ownerUid", "==", dueno).get();
  return snap.docs
    .map((d) => parsear(CounterpartySchema, d.data()))
    .filter((c): c is Counterparty => c !== null && c.ownerUid === dueno && (c.tipo === "pyme" || c.tipo === "persona"))
    .map(({ id, nombre, tipo, retieneHonorarios }) => ({ id, nombre, tipo, retieneHonorarios }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es-CL"));
}

/** Boletas del usuario de un acuerdo, más las que aún no tienen acuerdo (candidatas a vincular), de la más reciente a la más antigua. */
export async function listarBoletasParaAcuerdo(uid: string, agreementId: string): Promise<Receipt[]> {
  const dueno = await exigirDueno(uid);
  const snap = await firestoreAdmin().collection(COLLECTIONS.receipts).where("ownerUid", "==", dueno).get();
  return snap.docs
    .map((d) => parsear(ReceiptSchema, d.data()))
    .filter((r): r is Receipt => r !== null && r.ownerUid === dueno && (r.agreementId === agreementId || r.agreementId === undefined))
    .sort((a, b) => (a.fechaEmision === b.fechaEmision ? b.creadoEn - a.creadoEn : a.fechaEmision < b.fechaEmision ? 1 : -1));
}
