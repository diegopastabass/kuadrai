import "server-only";

/**
 * Cartolas por archivo en el servidor (T-13): consentimiento `cartola_subida`,
 * guardado de movimientos y revocación. Lo llaman las Server Actions de
 * `acciones.ts`; NO es una Server Action (recibe `uid` ya verificado).
 *
 * - Todo cambio va con su evento de auditoría en la MISMA transacción. La
 *   auditoría lleva solo códigos y conteos: nunca la glosa, nombres ni RUT.
 * - Consultas solo por igualdad: no requieren índices compuestos.
 */
import { randomUUID } from "node:crypto";
import { aadPara, blindIndexRut } from "@kuadrai/crypto";
import { BankMovementSchema, COLLECTIONS, ConsentSchema, type BankMovement, type Consent } from "@kuadrai/shared";
import type { Transaction } from "firebase-admin/firestore";
import { leerCabeza, registrarEnTransaccion } from "@/lib/audit/registrar";
import { obtenerSealer, pepperBlindIndex } from "@/lib/crypto/sealer";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { enLotes, vigenteHastaDesde } from "@/lib/data/documentos/consentimiento";
import { evaluarLimite, type ReglaLimite } from "@/lib/data/documentos/limite";
import { hoySantiago } from "@/lib/data/finanzas-abiertas/vigencia";
import { PREFIJO_MOVIMIENTO_ARCHIVO, type PlanCartola } from "./plan";
import { DATOS_CONSENTIMIENTO_CARTOLA, FINALIDAD_CARTOLA, INSTITUCION_CARTOLA, TIPO_CONSENTIMIENTO_CARTOLA } from "./tipos";

/** Sin consentimiento `cartola_subida` vigente: no se importa. */
export class SinConsentimientoCartolaError extends Error {
  constructor() {
    super("Sin consentimiento vigente para subir cartolas");
    this.name = "SinConsentimientoCartolaError";
  }
}

const col = (nombre: string) => firestoreAdmin().collection(nombre);
const MAX_CONSENTIMIENTOS = 100;

// ---------------------------------------------------------------- Límite de frecuencia

export const LIMITES_CARTOLA = {
  /** 10 subidas de cartola por hora. */
  cartolaUpload: { max: 10, ventanaMs: 3_600_000 },
} as const satisfies Record<string, ReglaLimite>;

/** Consume un cupo en `rateLimits/{uid}`. Devuelve los ms de espera (0 si se permite). */
export async function consumirCupoCartola(uid: string): Promise<number> {
  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.rateLimits).doc(uid);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const r = evaluarLimite(snap.get("cartolaUpload"), Date.now(), LIMITES_CARTOLA.cartolaUpload);
    if (!r.permitido) return r.reintentarEnMs;
    tx.set(ref, { cartolaUpload: r.siguiente }, { merge: true });
    return 0;
  });
}

// ---------------------------------------------------------------- Consentimiento

function consultaConsentimientos(uid: string) {
  return col(COLLECTIONS.consents)
    .where("ownerUid", "==", uid)
    .where("tipo", "==", TIPO_CONSENTIMIENTO_CARTOLA)
    .where("estado", "==", "autorizado")
    .limit(MAX_CONSENTIMIENTOS);
}

function vigenteDe(docs: readonly { id: string; data(): unknown }[], uid: string, hoy: string): Consent | undefined {
  const out: Consent[] = [];
  for (const d of docs) {
    const r = ConsentSchema.safeParse({ ...(d.data() as object), id: d.id });
    if (r.success && r.data.ownerUid === uid && r.data.tipo === TIPO_CONSENTIMIENTO_CARTOLA && r.data.estado === "autorizado" && r.data.vigenteHasta >= hoy) out.push(r.data);
  }
  return out.sort((a, b) => b.creadoEn - a.creadoEn)[0];
}

const hoy = () => hoySantiago(new Date());

/** Fuera de transacción (página y prechequeo de la acción). */
export async function consentimientoCartolaVigente(uid: string): Promise<Consent | undefined> {
  return vigenteDe((await consultaConsentimientos(uid).get()).docs, uid, hoy());
}

async function exigirConsentimientoEnTx(tx: Transaction, uid: string): Promise<Consent> {
  const vigente = vigenteDe((await tx.get(consultaConsentimientos(uid))).docs, uid, hoy());
  if (!vigente) throw new SinConsentimientoCartolaError();
  return vigente;
}

export type DecisionCartola = { decision: "aceptar"; meses: number } | { decision: "rechazar" };

/** Registra la decisión con su auditoría. Si ya hay uno vigente, no se crea otro. */
export async function registrarDecisionCartola(uid: string, d: DecisionCartola): Promise<{ consentimiento: Consent; nuevo: boolean }> {
  const db = firestoreAdmin();
  return db.runTransaction(async (tx) => {
    const ahora = Date.now();
    const fecha = hoySantiago(new Date(ahora));
    const vigente = vigenteDe((await tx.get(consultaConsentimientos(uid))).docs, uid, fecha);
    const cabeza = await leerCabeza(tx, uid);
    if (vigente) return { consentimiento: vigente, nuevo: false };
    const id = `cons-cartola-${randomUUID()}`;
    const consentimiento = ConsentSchema.parse({
      id,
      ownerUid: uid,
      creadoEn: ahora,
      actualizadoEn: ahora,
      tipo: TIPO_CONSENTIMIENTO_CARTOLA,
      institucion: INSTITUCION_CARTOLA,
      finalidad: FINALIDAD_CARTOLA,
      datos: [...DATOS_CONSENTIMIENTO_CARTOLA],
      vigenteHasta: d.decision === "aceptar" ? vigenteHastaDesde(fecha, d.meses) : fecha,
      estado: d.decision === "aceptar" ? "autorizado" : "rechazado",
      ...(d.decision === "aceptar" ? { otorgadoEn: ahora } : {}),
    } satisfies Consent);
    tx.create(col(COLLECTIONS.consents).doc(id), consentimiento);
    registrarEnTransaccion(
      tx,
      {
        ownerUid: uid,
        actor: { tipo: "usuario", id: uid },
        accion: d.decision === "aceptar" ? "consentimiento.otorgar" : "consentimiento.rechazar",
        recurso: { coleccion: COLLECTIONS.consents, id },
        resultado: "ok",
        motivo: `tipo=${TIPO_CONSENTIMIENTO_CARTOLA}${d.decision === "aceptar" ? ` meses=${d.meses} hasta=${consentimiento.vigenteHasta}` : ""}`,
      },
      cabeza,
    );
    return { consentimiento, nuevo: true };
  });
}

export interface RevocacionCartola {
  revocados: number;
  borrados: number;
  /** Movimientos conservados porque ya están en una conciliación (propuesta o confirmada). */
  conservados: number;
}

/** Estados que se pueden borrar al revocar: los que no están en ninguna conciliación. */
const BORRABLES: ReadonlySet<BankMovement["estado"]> = new Set(["sin_conciliar", "ignorado"]);

/**
 * Revoca (con auditoría, así no entra ninguna importación nueva) y borra los
 * movimientos subidos por archivo que no están en una conciliación. Cierra con
 * un evento con los conteos.
 */
export async function revocarCartolas(uid: string): Promise<RevocacionCartola> {
  const db = firestoreAdmin();
  const revocados = await db.runTransaction(async (tx) => {
    const ahora = Date.now();
    const snap = await tx.get(consultaConsentimientos(uid));
    const cabeza = await leerCabeza(tx, uid);
    const aRevocar = snap.docs.filter((d) => d.get("ownerUid") === uid && d.get("estado") === "autorizado");
    for (const d of aRevocar) tx.update(d.ref, { estado: "revocado", revocadoEn: ahora, actualizadoEn: ahora });
    registrarEnTransaccion(
      tx,
      {
        ownerUid: uid,
        actor: { tipo: "usuario", id: uid },
        accion: "consentimiento.revocar",
        recurso: { coleccion: COLLECTIONS.consents, id: "cartola-archivo" },
        resultado: "ok",
        motivo: `tipo=${TIPO_CONSENTIMIENTO_CARTOLA} revocados=${aRevocar.length}`,
      },
      cabeza,
    );
    return aRevocar.length;
  });

  const ids = (await col(COLLECTIONS.bankMovements).where("ownerUid", "==", uid).select("ownerUid").limit(5_000).get()).docs
    .map((d) => d.id)
    .filter((id) => id.startsWith(PREFIJO_MOVIMIENTO_ARCHIVO));
  let borrados = 0;
  let conservados = 0;
  for (const lote of enLotes(ids)) {
    const r = await db.runTransaction(async (tx) => {
      const refs = lote.map((id) => col(COLLECTIONS.bankMovements).doc(id));
      const snaps = await tx.getAll(...refs);
      const cabeza = await leerCabeza(tx, uid);
      let b = 0;
      let c = 0;
      snaps.forEach((s, i) => {
        if (!s.exists || s.get("ownerUid") !== uid) return;
        if (!BORRABLES.has(s.get("estado") as BankMovement["estado"])) return void c++;
        tx.delete(refs[i]!);
        b++;
      });
      registrarEnTransaccion(
        tx,
        {
          ownerUid: uid,
          actor: { tipo: "usuario", id: uid },
          accion: "cartola.borrar",
          recurso: { coleccion: COLLECTIONS.bankMovements, id: "cartola-archivo" },
          resultado: "ok",
          motivo: `borrados=${b} conservados=${c}`,
        },
        cabeza,
      );
      return { b, c };
    });
    borrados += r.b;
    conservados += r.c;
  }
  return { revocados, borrados, conservados };
}

// ---------------------------------------------------------------- Guardar

export interface ConteoCartola {
  nuevos: number;
  repetidos: number;
}

/**
 * Sella la glosa original y el RUT (AAD = uid + ruta del movimiento) y guarda en
 * UNA transacción: exige el consentimiento vigente, lee los ids (para no pisar
 * movimientos ya importados, que pueden estar conciliados) y crea solo los nuevos,
 * con su evento de auditoría.
 */
export async function guardarCartola(uid: string, plan: PlanCartola, motivo: (c: ConteoCartola) => string): Promise<ConteoCartola> {
  const sealer = obtenerSealer();
  const pepper = pepperBlindIndex();
  const ahora = Date.now();
  const docs: BankMovement[] = [];
  for (const m of plan.movimientos) {
    const ruta = `${COLLECTIONS.bankMovements}/${m.id}`;
    const aad = aadPara(uid, ruta);
    docs.push(
      BankMovementSchema.parse({
        id: m.id,
        ownerUid: uid,
        creadoEn: ahora,
        actualizadoEn: ahora,
        fecha: m.fecha,
        monto: m.monto,
        glosaEnmascarada: m.glosaEnmascarada,
        glosaSealed: await sealer.seal(m.glosaOriginal, aad),
        ...(m.rutOrigen ? { rutOrigenSealed: await sealer.seal(m.rutOrigen, aad), rutOrigenIndex: blindIndexRut(m.rutOrigen, pepper) } : {}),
        ...(m.nombreOrigen ? { nombreOrigen: m.nombreOrigen } : {}),
        banco: plan.banco,
        cartolaId: plan.cartolaId,
        estado: "sin_conciliar",
      } satisfies BankMovement),
    );
  }

  const db = firestoreAdmin();
  return db.runTransaction(async (tx) => {
    await exigirConsentimientoEnTx(tx, uid);
    const refs = docs.map((d) => col(COLLECTIONS.bankMovements).doc(d.id));
    const snaps = refs.length > 0 ? await tx.getAll(...refs) : [];
    const cabeza = await leerCabeza(tx, uid);
    let nuevos = 0;
    snaps.forEach((s, i) => {
      // Ya existe (aunque sea de otra persona, por colisión improbable): no se toca.
      if (s.exists) return;
      tx.create(refs[i]!, docs[i]!);
      nuevos++;
    });
    const conteo = { nuevos, repetidos: docs.length - nuevos };
    registrarEnTransaccion(
      tx,
      {
        ownerUid: uid,
        actor: { tipo: "usuario", id: uid },
        accion: "cartola.importar",
        recurso: { coleccion: COLLECTIONS.bankMovements, id: plan.cartolaId },
        resultado: "ok",
        motivo: motivo(conteo),
      },
      cabeza,
    );
    return conteo;
  });
}
