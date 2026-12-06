import "server-only";

/**
 * Lecturas de documentos tributarios y obligaciones (DAL). Siempre filtra por
 * `ownerUid` y verifica que el uid pedido sea el de la sesión. Consulta solo
 * por `ownerUid` (índice simple, sin índices compuestos) y filtra en memoria
 * con la lógica pura de `./filtros`.
 */
import { COLLECTIONS, ObligationSchema, TaxDocumentSchema, type Obligation, type TaxDocument } from "@kuadrai/shared";
import { requerirSesion } from "@/lib/auth/session";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { filtrarDocumentos, type FiltrosDocumentos } from "./filtros";
import { hoySantiago, resumenPorOrigen, type ResumenPorOrigen } from "./vencimientos";
import { ORIGENES_SII, type OrigenSii } from "./consentimiento";
import { consentimientoVigente, hayImportados } from "./consentimiento-servidor";

/** Tope de lectura por usuario (MVP). Si se alcanza, la UI lo avisa. */
export const LIMITE_LECTURA = 1000;

async function autorizar(uid: string): Promise<void> {
  const sesion = await requerirSesion("/documentos");
  if (sesion.uid !== uid) throw new Error("No autorizado");
}

export interface ListadoDocumentos {
  documentos: TaxDocument[];
  /** Total del usuario antes de filtrar (para distinguir "sin documentos" de "sin resultados"). */
  totalSinFiltrar: number;
  truncado: boolean;
  /**
   * Impagos por cobrar y por pagar sobre TODOS los documentos del usuario (no
   * solo los filtrados), separados por origen: la demo nunca se suma con tus
   * archivos del SII.
   */
  resumen: ResumenPorOrigen;
}

export async function listarDocumentos(uid: string, filtros: FiltrosDocumentos): Promise<ListadoDocumentos> {
  await autorizar(uid);
  const snap = await firestoreAdmin().collection(COLLECTIONS.taxDocuments).where("ownerUid", "==", uid).limit(LIMITE_LECTURA).get();
  const validos: TaxDocument[] = [];
  for (const d of snap.docs) {
    const r = TaxDocumentSchema.safeParse({ ...d.data(), id: d.id });
    // Defensa en profundidad: nunca mostrar un documento de otro dueño.
    if (r.success && r.data.ownerUid === uid) validos.push(r.data);
  }
  return { documentos: filtrarDocumentos(validos, filtros), totalSinFiltrar: validos.length, resumen: resumenPorOrigen(validos), truncado: snap.size >= LIMITE_LECTURA };
}

export async function listarObligaciones(uid: string): Promise<Obligation[]> {
  await autorizar(uid);
  const snap = await firestoreAdmin().collection(COLLECTIONS.obligations).where("ownerUid", "==", uid).limit(LIMITE_LECTURA).get();
  const out: Obligation[] = [];
  for (const d of snap.docs) {
    const r = ObligationSchema.safeParse({ ...d.data(), id: d.id });
    if (r.success && r.data.ownerUid === uid) out.push(r.data);
  }
  return out;
}

/** Fecha de hoy en Chile ("YYYY-MM-DD"), fuera del render (las reglas de React piden componentes puros). */
export async function fechaDeHoy(): Promise<string> {
  return hoySantiago(Date.now());
}

export interface ConsentimientoSiiVista {
  vigenteHasta: string;
}

/** Por origen: ¿quedan datos importados? (para ofrecer borrarlos aunque no haya consentimiento vigente). */
export async function listarImportadosSii(uid: string): Promise<Record<OrigenSii, boolean>> {
  await autorizar(uid);
  const pares = await Promise.all(ORIGENES_SII.map(async (o) => [o, await hayImportados(uid, o)] as const));
  return Object.fromEntries(pares) as Record<OrigenSii, boolean>;
}

/** Consentimiento SII vigente por origen (para decidir qué muestra la página). */
export async function listarConsentimientosSii(uid: string): Promise<Record<OrigenSii, ConsentimientoSiiVista | null>> {
  await autorizar(uid);
  const pares = await Promise.all(ORIGENES_SII.map(async (o) => [o, await consentimientoVigente(uid, o)] as const));
  return Object.fromEntries(pares.map(([o, c]) => [o, c ? { vigenteHasta: c.vigenteHasta } : null])) as Record<OrigenSii, ConsentimientoSiiVista | null>;
}
