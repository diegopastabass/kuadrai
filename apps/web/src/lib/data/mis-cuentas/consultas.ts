import "server-only";

/**
 * Lecturas de "Mis cuentas" (patrón DAL, T-43). Llama `requerirSesion()`,
 * contrasta el uid pedido con el de la sesión y lee SOLO documentos cuyo
 * `ownerUid` es el de la sesión (consulta por igualdad + re-chequeo en
 * memoria). Los documentos se validan con Zod; los inválidos se descartan.
 * De las contrapartes solo sale `id` y `retieneHonorarios` (nunca campos sellados).
 */
import {
  AgreementSchema,
  COLLECTIONS,
  CounterpartySchema,
  ObligationSchema,
  ReceiptSchema,
  ServiceEntrySchema,
  TaxDocumentSchema,
} from "@kuadrai/shared";
import type { z } from "zod";
import { requerirSesion } from "@/lib/auth/session";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { hoySantiago } from "@/lib/data/documentos/vencimientos";
import { resumirCuentas, type ClienteRetencion, type ResumenMisCuentas } from "./resumen";

/** Tope de lectura por colección y usuario (MVP). Si se alcanza, la UI lo avisa. */
export const LIMITE_LECTURA = 1000;

export class AccesoDenegado extends Error {
  constructor() {
    super("Acceso denegado");
  }
}

export type CuentasDelUsuario =
  | { tipo: "sin_rol" }
  | { tipo: "ok"; resumen: ResumenMisCuentas; truncado: boolean };

async function leer<S extends z.ZodType<{ ownerUid: string }>>(coleccion: string, schema: S, dueno: string): Promise<{ datos: z.infer<S>[]; truncado: boolean }> {
  const snap = await firestoreAdmin().collection(coleccion).where("ownerUid", "==", dueno).limit(LIMITE_LECTURA).get();
  const datos: z.infer<S>[] = [];
  for (const d of snap.docs) {
    const r = schema.safeParse({ ...d.data(), id: d.id });
    // Defensa en profundidad: nunca usar un documento de otro dueño.
    if (r.success && (r.data as { ownerUid: string }).ownerUid === dueno) datos.push(r.data);
  }
  return { datos, truncado: snap.size >= LIMITE_LECTURA };
}

/**
 * Resumen de cuentas del usuario de la sesión.
 * @param uid uid que afirma el caller; debe ser el de la sesión.
 * @param opciones.hoy fecha fija para tests; si no viene, hoy en Chile (se lee
 *   DESPUÉS de `requerirSesion`, dentro del boundary de Suspense del caller).
 */
export async function obtenerMisCuentas(uid: string, opciones: { hoy?: string } = {}): Promise<CuentasDelUsuario> {
  const sesion = await requerirSesion("/mis-cuentas");
  if (sesion.uid !== uid) throw new AccesoDenegado();
  if (!sesion.roles.includes("freelancer")) return { tipo: "sin_rol" };
  const dueno = sesion.uid;
  const hoy = opciones.hoy ?? hoySantiago(Date.now());

  const [documentos, boletas, obligaciones, acuerdos, servicios, contrapartes] = await Promise.all([
    leer(COLLECTIONS.taxDocuments, TaxDocumentSchema, dueno),
    leer(COLLECTIONS.receipts, ReceiptSchema, dueno),
    leer(COLLECTIONS.obligations, ObligationSchema, dueno),
    leer(COLLECTIONS.agreements, AgreementSchema, dueno),
    leer(COLLECTIONS.services, ServiceEntrySchema, dueno),
    leer(COLLECTIONS.counterparties, CounterpartySchema, dueno),
  ]);

  // Solo acuerdos donde la persona es la freelancer; y servicios de esos acuerdos.
  const misAcuerdos = acuerdos.datos.filter((a) => a.freelancerUid === dueno);
  const idsAcuerdos = new Set(misAcuerdos.map((a) => a.id));
  const clientes: ClienteRetencion[] = contrapartes.datos.map((c) => ({ id: c.id, retieneHonorarios: c.retieneHonorarios }));

  const resumen = resumirCuentas({
    hoy,
    documentos: documentos.datos,
    boletas: boletas.datos,
    obligaciones: obligaciones.datos,
    acuerdos: misAcuerdos,
    servicios: servicios.datos.filter((s) => idsAcuerdos.has(s.agreementId)),
    clientes,
  });
  const truncado = [documentos, boletas, obligaciones, acuerdos, servicios, contrapartes].some((x) => x.truncado);
  return { tipo: "ok", resumen, truncado };
}
