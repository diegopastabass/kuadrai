import "server-only";

/**
 * Consentimiento SII en el servidor (Admin SDK): registrar la decisión,
 * verificarlo dentro de una transacción y revocarlo borrando lo importado.
 * Consultas solo por igualdad (ownerUid, tipo, institucion, estado): no
 * necesitan índice compuesto; el orden se resuelve en memoria. Se filtra por
 * `estado == "autorizado"` para que los rechazos acumulados no oculten un
 * consentimiento vigente detrás del límite.
 */
import { randomUUID } from "node:crypto";
import type { DocumentSnapshot, Transaction } from "firebase-admin/firestore";
import { COLLECTIONS, ConsentSchema, type Consent } from "@kuadrai/shared";
import { leerCabeza, registrarEnTransaccion } from "@/lib/audit/registrar";
import { firestoreAdmin } from "@/lib/firebase/admin";
import {
  DATOS_CONSENTIMIENTO_SII,
  elegirVigente,
  enLotes,
  FINALIDAD_CONSENTIMIENTO_SII,
  INSTITUCION_SII,
  prefijoImportado,
  TIPO_CONSENTIMIENTO_SII,
  vigenteHastaDesde,
  type DecisionConsentimiento,
  type OrigenSii,
} from "./consentimiento";
import { hoySantiago } from "./vencimientos";

/** Sin consentimiento autorizado y vigente: no se importa. Sin datos personales. */
export class SinConsentimientoError extends Error {
  constructor(readonly origen: OrigenSii) {
    super(`Sin consentimiento vigente para ${origen}`);
    this.name = "SinConsentimientoError";
  }
}

const MAX_CONSENTIMIENTOS = 100;

function consultaConsentimientos(uid: string, origen: OrigenSii) {
  return firestoreAdmin()
    .collection(COLLECTIONS.consents)
    .where("ownerUid", "==", uid)
    .where("tipo", "==", TIPO_CONSENTIMIENTO_SII)
    .where("institucion", "==", INSTITUCION_SII[origen])
    .where("estado", "==", "autorizado")
    .limit(MAX_CONSENTIMIENTOS);
}

function parsearConsentimientos(docs: readonly { id: string; data(): unknown }[], uid: string): Consent[] {
  const out: Consent[] = [];
  for (const d of docs) {
    const r = ConsentSchema.safeParse({ ...(d.data() as object), id: d.id });
    if (r.success && r.data.ownerUid === uid) out.push(r.data);
  }
  return out;
}

/** Fuera de transacción (página y prechequeo de las acciones). */
export async function consentimientoVigente(uid: string, origen: OrigenSii): Promise<Consent | undefined> {
  const snap = await consultaConsentimientos(uid, origen).get();
  return elegirVigente(parsearConsentimientos(snap.docs, uid), origen, hoySantiago(Date.now()));
}

/**
 * Dentro de la transacción de importación (antes de escribir): exige un
 * consentimiento vigente del dueño o lanza `SinConsentimientoError`.
 */
export async function exigirConsentimientoEnTx(tx: Transaction, uid: string, origen: OrigenSii): Promise<Consent> {
  const snap = await tx.get(consultaConsentimientos(uid, origen));
  const vigente = elegirVigente(parsearConsentimientos(snap.docs, uid), origen, hoySantiago(Date.now()));
  if (!vigente) throw new SinConsentimientoError(origen);
  return vigente;
}

/**
 * Registra la decisión (aceptar o rechazar) con su auditoría en la misma
 * transacción. Si ya hay uno vigente no se crea otro: aceptar de nuevo no
 * duplica y rechazar no aplica (para dejar de autorizar se revoca).
 */
export async function registrarDecisionConsentimiento(uid: string, d: DecisionConsentimiento): Promise<{ consentimiento: Consent; nuevo: boolean }> {
  const db = firestoreAdmin();
  return db.runTransaction(async (tx) => {
    const ahora = Date.now();
    const hoy = hoySantiago(ahora);
    const previos = parsearConsentimientos((await tx.get(consultaConsentimientos(uid, d.origen))).docs, uid);
    const cabeza = await leerCabeza(tx, uid);
    const vigente = elegirVigente(previos, d.origen, hoy);
    if (vigente) return { consentimiento: vigente, nuevo: false };

    const id = `cons-sii-${randomUUID()}`;
    const consentimiento = ConsentSchema.parse({
      id,
      ownerUid: uid,
      creadoEn: ahora,
      actualizadoEn: ahora,
      tipo: TIPO_CONSENTIMIENTO_SII,
      institucion: INSTITUCION_SII[d.origen],
      finalidad: FINALIDAD_CONSENTIMIENTO_SII,
      datos: [...DATOS_CONSENTIMIENTO_SII],
      // Rechazado: sin plazo real; se guarda hoy como vigencia nula.
      vigenteHasta: d.decision === "aceptar" ? vigenteHastaDesde(hoy, d.meses) : hoy,
      estado: d.decision === "aceptar" ? "autorizado" : "rechazado",
      ...(d.decision === "aceptar" ? { otorgadoEn: ahora } : {}),
    });
    tx.create(db.collection(COLLECTIONS.consents).doc(id), consentimiento);
    registrarEnTransaccion(
      tx,
      {
        ownerUid: uid,
        actor: { tipo: "usuario", id: uid },
        accion: d.decision === "aceptar" ? "consentimiento.otorgar" : "consentimiento.rechazar",
        recurso: { coleccion: COLLECTIONS.consents, id },
        resultado: "ok",
        motivo: `tipo=${TIPO_CONSENTIMIENTO_SII} origen=${d.origen}${d.decision === "aceptar" ? ` meses=${d.meses} hasta=${consentimiento.vigenteHasta}` : ""}`,
      },
      cabeza,
    );
    return { consentimiento, nuevo: true };
  });
}

export interface ResultadoRevocacion {
  consentimientosRevocados: number;
  documentosBorrados: number;
  obligacionesBorradas: number;
  /** T-46: boletas (`receipts`) creadas por la sincronización de la demo (ids `mock-rcpt-…`). */
  boletasBorradas: number;
  /**
   * T-46 (M-1): boletas de la demo que NO se borran porque ya respaldan algo:
   * tienen acuerdo o cruce, o las usa un pago preparado (y por ende un payout).
   * Borrarlas dejaría un pago sin su respaldo tributario.
   */
  boletasConservadas: number;
}

/** Ids del dueño en `coleccion` que empiezan con `prefijo` (y, si se pide, con ese `origen`). */
async function idsImportados(coleccion: string, uid: string, prefijo: string, origen?: OrigenSii): Promise<string[]> {
  let q = firestoreAdmin().collection(coleccion).where("ownerUid", "==", uid);
  if (origen) q = q.where("origen", "==", origen);
  const snap = await q.select("ownerUid").get();
  return snap.docs.map((d) => d.id).filter((id) => id.startsWith(prefijo));
}

/**
 * ¿Quedan datos importados de este origen? Permite borrar aunque el
 * consentimiento ya no esté vigente (venció, o una revocación anterior falló a
 * mitad del borrado). Lee como máximo 500 ids por colección.
 */
export async function hayImportados(uid: string, origen: OrigenSii): Promise<boolean> {
  const prefijo = prefijoImportado(origen);
  const docs = await firestoreAdmin()
    .collection(COLLECTIONS.taxDocuments)
    .where("ownerUid", "==", uid)
    .where("origen", "==", origen)
    .select("ownerUid")
    .limit(500)
    .get();
  if (docs.docs.some((d) => d.id.startsWith(prefijo.documentos))) return true;
  if (origen !== "mock") return false;
  const obl = await firestoreAdmin().collection(COLLECTIONS.obligations).where("ownerUid", "==", uid).select("ownerUid").limit(500).get();
  if (obl.docs.some((d) => d.id.startsWith(prefijo.obligaciones))) return true;
  // T-46: boletas creadas por la demo (`mock-rcpt-…`).
  const bol = await firestoreAdmin().collection(COLLECTIONS.receipts).where("ownerUid", "==", uid).where("origen", "==", origen).select("ownerUid").limit(500).get();
  return bol.docs.some((d) => d.id.startsWith(`${origen}-rcpt-`));
}

/**
 * Ids de boletas que referencia algún pago preparado del usuario. Si la lectura
 * no cabe en el límite, falla cerrado: se conservan todas las de la demo.
 */
async function boletasUsadasEnPagos(uid: string): Promise<{ has(id: string): boolean }> {
  const LIMITE = 1000;
  const snap = await firestoreAdmin().collection(COLLECTIONS.preparedPayments).where("ownerUid", "==", uid).select("receiptId").limit(LIMITE).get();
  if (snap.size >= LIMITE) return { has: () => true };
  const ids = new Set<string>();
  for (const d of snap.docs) {
    const r = d.get("receiptId");
    if (typeof r === "string" && r) ids.add(r);
  }
  return ids;
}

/** Borra en lotes de ≤ 400 por transacción, revalidando dueño (y origen) dentro de cada una. */
async function borrarEnLotes(
  coleccion: string,
  uid: string,
  ids: readonly string[],
  origen?: OrigenSii,
  conservar?: (s: DocumentSnapshot) => boolean,
  alConservar?: () => void,
): Promise<number> {
  const db = firestoreAdmin();
  let borrados = 0;
  for (const lote of enLotes(ids)) {
    borrados += await db.runTransaction(async (tx) => {
      const refs = lote.map((id) => db.collection(coleccion).doc(id));
      const snaps = await tx.getAll(...refs);
      let n = 0;
      snaps.forEach((s, i) => {
        if (!s.exists || s.get("ownerUid") !== uid) return;
        if (origen && s.get("origen") !== origen) return;
        if (conservar?.(s)) {
          alConservar?.();
          return;
        }
        tx.delete(refs[i]!);
        n += 1;
      });
      return n;
    });
  }
  return borrados;
}

/**
 * Revoca los consentimientos vigentes del origen (con auditoría en la misma
 * transacción, así no entra ninguna importación nueva) y luego borra lo que
 * trajo esa importación: taxDocuments con ese origen e id de importación y,
 * para la demo, sus obligaciones. Cierra con un evento con los conteos.
 */
export async function revocarYBorrar(uid: string, origen: OrigenSii): Promise<ResultadoRevocacion> {
  const db = firestoreAdmin();
  const consentimientosRevocados = await db.runTransaction(async (tx) => {
    const ahora = Date.now();
    const previos = parsearConsentimientos((await tx.get(consultaConsentimientos(uid, origen))).docs, uid);
    const cabeza = await leerCabeza(tx, uid);
    const aRevocar = previos.filter((c) => c.estado === "autorizado");
    for (const c of aRevocar) {
      tx.update(db.collection(COLLECTIONS.consents).doc(c.id), { estado: "revocado", revocadoEn: ahora, actualizadoEn: ahora });
    }
    registrarEnTransaccion(
      tx,
      {
        ownerUid: uid,
        actor: { tipo: "usuario", id: uid },
        accion: "consentimiento.revocar",
        recurso: { coleccion: COLLECTIONS.consents, id: `sii-${origen}` },
        resultado: "ok",
        motivo: `tipo=${TIPO_CONSENTIMIENTO_SII} origen=${origen} revocados=${aRevocar.length}`,
      },
      cabeza,
    );
    return aRevocar.length;
  });

  const prefijo = prefijoImportado(origen);
  const documentosBorrados = await borrarEnLotes(COLLECTIONS.taxDocuments, uid, await idsImportados(COLLECTIONS.taxDocuments, uid, prefijo.documentos, origen), origen);
  // El RCV no trae obligaciones; la demo sí (ids `mock-obl-…`).
  const obligacionesBorradas =
    origen === "mock" ? await borrarEnLotes(COLLECTIONS.obligations, uid, await idsImportados(COLLECTIONS.obligations, uid, prefijo.obligaciones)) : 0;
  // T-46: solo la demo crea boletas; nunca se tocan las del seed ni las manuales (otro prefijo u origen).
  // M-1: se conservan las que ya respaldan un acuerdo, un cruce o un pago preparado
  // (cualquier estado: también uno pagado necesita su boleta como rastro).
  let boletasConservadas = 0;
  let boletasBorradas = 0;
  if (origen === "mock") {
    const usadas = await boletasUsadasEnPagos(uid);
    boletasBorradas = await borrarEnLotes(
      COLLECTIONS.receipts,
      uid,
      await idsImportados(COLLECTIONS.receipts, uid, `${origen}-rcpt-`, origen),
      origen,
      (s) => usadas.has(s.id) || s.get("agreementId") != null || s.get("cruce") != null,
      () => {
        boletasConservadas += 1;
      },
    );
  }

  await db.runTransaction(async (tx) => {
    const cabeza = await leerCabeza(tx, uid);
    registrarEnTransaccion(
      tx,
      {
        ownerUid: uid,
        actor: { tipo: "usuario", id: uid },
        accion: "consentimiento.revocar",
        recurso: { coleccion: COLLECTIONS.taxDocuments, id: `sii-${origen}` },
        resultado: "ok",
        motivo: `origen=${origen} documentos_borrados=${documentosBorrados} obligaciones_borradas=${obligacionesBorradas}${boletasBorradas > 0 ? ` boletas_borradas=${boletasBorradas}` : ""}${boletasConservadas > 0 ? ` boletas_conservadas=${boletasConservadas}` : ""}`,
      },
      cabeza,
    );
  });
  return { consentimientosRevocados, documentosBorrados, obligacionesBorradas, boletasBorradas, boletasConservadas };
}
