/**
 * Plan puro de escritura de documentos y obligaciones del SII (testeable sin
 * Firestore). `guardar.ts` lo ejecuta dentro de la transacción.
 * - Si un id ya existe con otro dueño, lanza `ConflictoDeDuenoError`.
 * - Conserva `creadoEn` y el `estadoPago` ya registrado: después de creado,
 *   el estado de pago es de la conciliación, no del conector.
 * - Una obligación ya pagada no vuelve a "pendiente/vencida".
 */
import {
  ObligationSchema,
  TaxDocumentSchema,
  type DocumentoSii,
  type ObligacionSii,
  type Obligation,
  type SealedBox,
  type TaxDocument,
} from "@kuadrai/shared";

export interface DocumentoAGuardar {
  id: string;
  documento: DocumentoSii;
  /** RUT de la contraparte ya sellado (AAD = uid + "taxDocuments/{id}") y su blind index. */
  rut?: { sealed: SealedBox; index: string };
}

export interface ObligacionAGuardar {
  id: string;
  obligacion: ObligacionSii;
}

export interface ConteoGuardado {
  documentosNuevos: number;
  documentosActualizados: number;
  obligacionesNuevas: number;
  obligacionesActualizadas: number;
}

/** Lo mínimo de un DocumentSnapshot que necesita el plan. */
export interface SnapshotPrevio {
  exists: boolean;
  get(campo: string): unknown;
}

export class ConflictoDeDuenoError extends Error {
  constructor() {
    super("Conflicto de id con otro dueño");
    this.name = "ConflictoDeDuenoError";
  }
}

export interface PlanGuardado {
  documentos: TaxDocument[];
  obligaciones: Obligation[];
  conteo: ConteoGuardado;
}

function creadoEnPrevio(previo: SnapshotPrevio | undefined, ahora: number): number {
  const v = previo?.exists ? previo.get("creadoEn") : undefined;
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : ahora;
}

export function planificarGuardado(
  uid: string,
  documentos: readonly DocumentoAGuardar[],
  obligaciones: readonly ObligacionAGuardar[],
  previosDocs: readonly (SnapshotPrevio | undefined)[],
  previosObl: readonly (SnapshotPrevio | undefined)[],
  ahora: number,
): PlanGuardado {
  for (const s of [...previosDocs, ...previosObl]) {
    if (s?.exists && s.get("ownerUid") !== uid) throw new ConflictoDeDuenoError();
  }
  const conteo: ConteoGuardado = { documentosNuevos: 0, documentosActualizados: 0, obligacionesNuevas: 0, obligacionesActualizadas: 0 };

  const docs = documentos.map((d, i) => {
    const previo = previosDocs[i];
    const existe = previo?.exists === true;
    const estadoPrevio = existe ? TaxDocumentSchema.shape.estadoPago.safeParse(previo.get("estadoPago")) : undefined;
    const registro = TaxDocumentSchema.parse({
      ...d.documento,
      ...(estadoPrevio?.success ? { estadoPago: estadoPrevio.data } : {}),
      ...(d.rut ? { rutSealed: d.rut.sealed, rutIndex: d.rut.index } : {}),
      id: d.id,
      ownerUid: uid,
      creadoEn: creadoEnPrevio(previo, ahora),
      actualizadoEn: ahora,
    });
    if (existe) conteo.documentosActualizados += 1;
    else conteo.documentosNuevos += 1;
    return registro;
  });

  const obls = obligaciones.map((o, i) => {
    const previo = previosObl[i];
    const existe = previo?.exists === true;
    const registro = ObligationSchema.parse({
      ...o.obligacion,
      ...(existe && previo.get("estado") === "pagada" ? { estado: "pagada" } : {}),
      id: o.id,
      ownerUid: uid,
      creadoEn: creadoEnPrevio(previo, ahora),
      actualizadoEn: ahora,
    });
    if (existe) conteo.obligacionesActualizadas += 1;
    else conteo.obligacionesNuevas += 1;
    return registro;
  });

  return { documentos: docs, obligaciones: obls, conteo };
}
