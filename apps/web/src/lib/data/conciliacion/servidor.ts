import "server-only";

/**
 * Conciliación en el servidor (T-14): lee, llama al motor puro y escribe en
 * transacciones con su auditoría. Lo llaman las Server Actions de `acciones.ts`;
 * NO es una Server Action (recibe `uid`, que siempre se contrasta con la sesión).
 *
 * Reglas de plata:
 * - La cartola NUNCA marca pagado un cobro: eso lo decide la reconsulta a Payku
 *   (`cobros/conciliacion.ts`). Confirmar una conciliación solo pasa el cobro a
 *   "conciliado" si ya estaba "pagado" y queda cubierto entero.
 * - Con confianza ≥ 95 (y sin empate) el motor concilia solo; todo lo demás
 *   queda "propuesto" hasta que la persona confirme o rechace.
 * - Todo cambio va con su evento en la MISMA transacción. La auditoría lleva
 *   solo códigos y números: nunca la glosa, nombres ni RUT.
 */
import type { Transaction } from "firebase-admin/firestore";
import {
  BankMovementSchema,
  ChargeSchema,
  COLLECTIONS,
  ReceiptSchema,
  ReconciliationRuleSchema,
  ReconciliationSchema,
  TaxDocumentSchema,
  type BankMovement,
  type Charge,
  type Reconciliation,
  type Receipt,
  type TaxDocument,
} from "@kuadrai/shared";
import { requerirSesion } from "@/lib/auth/session";
import { leerCabeza, registrarEnTransaccion, type EntradaAuditoria } from "@/lib/audit/registrar";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { evaluarLimite, type ReglaLimite } from "@/lib/data/documentos/limite";
import {
  aplicadoPorObjetivo,
  claveObjetivo,
  construirCandidatos,
  ESTADOS_COBRO_CONCILIABLES,
  ESTADOS_DOCUMENTO_CONCILIABLES,
  montoEsperadoBoleta,
  movimientoConciliable,
  paresRechazados,
  reglaConciliable,
} from "./candidatos";
import { RUTA_CONCILIACION } from "./esquemas";
import { idConciliacion } from "./ids";
import { proponerConciliaciones, type PropuestaConciliacion, type TipoObjetivo } from "./motor";

/** Topes de lectura por usuario (MVP). */
export const LIMITES_LECTURA = {
  movimientos: 300,
  cobros: 500,
  documentos: 500,
  boletas: 500,
  conciliaciones: 2000,
  reglas: 200,
} as const;
/** Máximo de propuestas que se guardan por llamada (cada una es una transacción). */
export const MAX_PROPUESTAS_POR_LLAMADA = 50;

/** Límites de frecuencia en `rateLimits/{uid}` (un campo por acción, con merge). */
export const LIMITES_CONCILIACION = {
  conciliacionProponer: { max: 1, ventanaMs: 30_000 },
  conciliacionAccion: { max: 30, ventanaMs: 60_000 },
} as const satisfies Record<string, ReglaLimite>;

export const actorUsuario = (uid: string) => ({ tipo: "usuario" as const, id: uid });
const actorConciliacion = { tipo: "sistema" as const, id: "conciliacion" };

const col = (nombre: string) => firestoreAdmin().collection(nombre);

const COLECCION_OBJETIVO: Record<TipoObjetivo, string> = {
  charge: COLLECTIONS.charges,
  taxDocument: COLLECTIONS.taxDocuments,
  receipt: COLLECTIONS.receipts,
};

export async function autorizar(uid: string): Promise<void> {
  const sesion = await requerirSesion(RUTA_CONCILIACION);
  if (sesion.uid !== uid) throw new Error("No autorizado");
}

/** Consume un cupo. Devuelve los ms de espera (0 si se permite). */
export async function consumirCupo(uid: string, campo: keyof typeof LIMITES_CONCILIACION): Promise<number> {
  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.rateLimits).doc(uid);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const r = evaluarLimite(snap.get(campo), Date.now(), LIMITES_CONCILIACION[campo]);
    if (!r.permitido) return r.reintentarEnMs;
    tx.set(ref, { [campo]: r.siguiente }, { merge: true });
    return 0;
  });
}

/** Registra varios eventos en la misma transacción, encadenando la cabeza. */
export function auditar(tx: Transaction, cabeza: { hash: string; n: number }, entradas: EntradaAuditoria[]): void {
  let actual = cabeza;
  for (const e of entradas) {
    const ev = registrarEnTransaccion(tx, e, actual);
    actual = { hash: ev.hash, n: actual.n + 1 };
  }
}

/** Lee y valida docs del dueño; descarta los ilegibles o ajenos (doble chequeo de ownerUid). */
function propios<T extends { ownerUid: string }>(docs: Array<{ id: string; data(): unknown }>, uid: string, parse: (d: unknown) => { success: true; data: T } | { success: false }): T[] {
  const out: T[] = [];
  for (const d of docs) {
    const r = parse({ ...(d.data() as object), id: d.id });
    if (r.success && r.data.ownerUid === uid) out.push(r.data);
  }
  return out;
}

// ---------------------------------------------------------------- Confirmación (compartida por auto y manual)

export type MotivoFallo =
  | "movimiento_no_disponible"
  | "objetivo_no_disponible"
  | "objetivo_no_conciliable"
  | "direccion_no_calza"
  | "sobre_saldo"
  | "sobre_movimiento"
  | "auto_no_permitido";

export interface PlanConfirmacion {
  movimientos: string[];
  /** Todos los objetivos: se tocan SIEMPRE (`actualizadoEn`) para que dos confirmaciones concurrentes choquen. */
  objetivos: Array<{ tipo: TipoObjetivo; id: string }>;
  cobrosConciliados: string[];
  documentos: Array<{ id: string; estadoPago: TaxDocument["estadoPago"] }>;
}

/** Umbral de segunda aprobación de mover-plata-cl: sobre esto nunca se concilia solo. */
export const MAX_MONTO_AUTO = 300_000;

/**
 * Revalidación del servidor (no se confía en el `nivel` del motor): solo 1
 * movimiento y 1 cobro, por ≤ $300.000. Que el cobro esté "pagado" (verificado
 * en Payku) se comprueba dentro de la transacción en `planearConfirmacion`.
 */
export function estructuraPermiteAuto(p: Pick<PropuestaConciliacion, "nivel" | "movementIds" | "objetivos">): boolean {
  const [o] = p.objetivos;
  return p.nivel === "auto" && p.movementIds.length === 1 && p.objetivos.length === 1 && o !== undefined && o.tipo === "charge" && o.montoAplicado <= MAX_MONTO_AUTO;
}

type Lectura<T> = { ok: true; valor: T } | { ok: false; motivo: MotivoFallo };

/** Lee los movimientos dentro de la transacción: todos deben existir, ser del dueño y estar en un estado permitido. */
export async function leerMovimientos(
  tx: Transaction,
  uid: string,
  ids: readonly string[],
  permitidos: ReadonlySet<BankMovement["estado"]>,
): Promise<Lectura<BankMovement[]>> {
  const snaps = await tx.getAll(...ids.map((id) => col(COLLECTIONS.bankMovements).doc(id)));
  const out: BankMovement[] = [];
  for (const s of snaps) {
    const r = BankMovementSchema.safeParse({ ...s.data(), id: s.id });
    if (!s.exists || !r.success || r.data.ownerUid !== uid || !permitidos.has(r.data.estado)) return { ok: false, motivo: "movimiento_no_disponible" };
    out.push(r.data);
  }
  return { ok: true, valor: out };
}

/**
 * Lee (antes de escribir) lo necesario para confirmar `rec` y decide los
 * cambios. Verifica dueño, dirección, que lo aplicado no supere el saldo de
 * cada objetivo ni lo que suman los movimientos.
 */
export async function planearConfirmacion(
  tx: Transaction,
  uid: string,
  rec: Pick<Reconciliation, "movementIds" | "objetivos">,
  movimientos: readonly BankMovement[],
  opciones: { auto?: boolean } = {},
): Promise<Lectura<PlanConfirmacion>> {
  const abonos = movimientos.every((m) => m.monto > 0);
  const cargos = movimientos.every((m) => m.monto < 0);
  if (!abonos && !cargos) return { ok: false, motivo: "direccion_no_calza" };
  const totalMov = movimientos.reduce((a, m) => a + Math.abs(m.monto), 0);
  const totalAplicado = rec.objetivos.reduce((a, o) => a + o.montoAplicado, 0);
  if (totalAplicado > totalMov || rec.objetivos.some((o) => !Number.isSafeInteger(o.montoAplicado) || o.montoAplicado <= 0)) {
    return { ok: false, motivo: "sobre_movimiento" };
  }

  const snaps = await tx.getAll(...rec.objetivos.map((o) => col(COLECCION_OBJETIVO[o.tipo]).doc(o.id)));
  // RIESGO documentado: lo ya aplicado se suma con una consulta acotada a 2000
  // conciliaciones confirmadas. Con más, el saldo se subestimaría lo aplicado
  // (podría aceptar un sobrepago). Solución futura: un campo de saldo por
  // objetivo en `shared` (fuera de T-14). Las escrituras a cada objetivo en
  // `escribirConfirmacion` serializan confirmaciones concurrentes sobre él.
  const confirmadas = await tx.get(
    col(COLLECTIONS.reconciliations).where("ownerUid", "==", uid).where("estado", "==", "confirmado").limit(LIMITES_LECTURA.conciliaciones),
  );
  const aplicado = aplicadoPorObjetivo(propios(confirmadas.docs, uid, (d) => ReconciliationSchema.safeParse(d)));

  const plan: PlanConfirmacion = {
    movimientos: movimientos.map((m) => m.id),
    objetivos: rec.objetivos.map((o) => ({ tipo: o.tipo, id: o.id })),
    cobrosConciliados: [],
    documentos: [],
  };
  if (opciones.auto && !estructuraPermiteAuto({ nivel: "auto", movementIds: rec.movementIds, objetivos: rec.objetivos })) {
    return { ok: false, motivo: "auto_no_permitido" };
  }
  for (const [i, o] of rec.objetivos.entries()) {
    const s = snaps[i]!;
    if (!s.exists) return { ok: false, motivo: "objetivo_no_disponible" };
    const datos = { ...s.data(), id: s.id };
    const previo = aplicado.get(claveObjetivo(o.tipo, o.id)) ?? 0;
    const despues = previo + o.montoAplicado;

    if (o.tipo === "charge") {
      const r = ChargeSchema.safeParse(datos);
      if (!r.success || r.data.ownerUid !== uid) return { ok: false, motivo: "objetivo_no_disponible" };
      const c: Charge = r.data;
      if (!ESTADOS_COBRO_CONCILIABLES.has(c.estado)) return { ok: false, motivo: "objetivo_no_conciliable" };
      if (!abonos) return { ok: false, motivo: "direccion_no_calza" };
      if (despues > c.monto) return { ok: false, motivo: "sobre_saldo" };
      // Auto solo con el pago ya verificado en Payku: con el link activo, el cliente podría pagar dos veces.
      if (opciones.auto && c.estado !== "pagado") return { ok: false, motivo: "auto_no_permitido" };
      // Nunca "pagado" por la cartola: solo pagado (verificado en Payku) → conciliado.
      if (c.estado === "pagado" && despues === c.monto) plan.cobrosConciliados.push(c.id);
    } else if (o.tipo === "taxDocument") {
      const r = TaxDocumentSchema.safeParse(datos);
      if (!r.success || r.data.ownerUid !== uid) return { ok: false, motivo: "objetivo_no_disponible" };
      const d: TaxDocument = r.data;
      if (!(ESTADOS_DOCUMENTO_CONCILIABLES as readonly string[]).includes(d.estadoPago)) return { ok: false, motivo: "objetivo_no_conciliable" };
      if ((d.direccion === "emitido") !== abonos) return { ok: false, motivo: "direccion_no_calza" };
      if (despues > d.total) return { ok: false, motivo: "sobre_saldo" };
      plan.documentos.push({ id: d.id, estadoPago: despues === d.total ? "pagado" : "pagado_parcial" });
    } else {
      const r = ReceiptSchema.safeParse(datos);
      if (!r.success || r.data.ownerUid !== uid) return { ok: false, motivo: "objetivo_no_disponible" };
      const b: Receipt = r.data;
      if (!abonos) return { ok: false, motivo: "direccion_no_calza" };
      if (despues > montoEsperadoBoleta(b)) return { ok: false, motivo: "sobre_saldo" };
    }
  }
  return { ok: true, valor: plan };
}

export function escribirConfirmacion(tx: Transaction, plan: PlanConfirmacion, ahora: number): void {
  for (const id of plan.movimientos) tx.update(col(COLLECTIONS.bankMovements).doc(id), { estado: "conciliado", actualizadoEn: ahora });
  const conciliados = new Set(plan.cobrosConciliados);
  const estadosDoc = new Map(plan.documentos.map((d) => [d.id, d.estadoPago]));
  for (const o of plan.objetivos) {
    // Siempre se escribe el objetivo (aunque no cambie de estado): dos confirmaciones
    // concurrentes sobre el mismo documento chocan y una se reintenta con el saldo nuevo.
    const cambios: Record<string, unknown> = { actualizadoEn: ahora };
    if (o.tipo === "charge" && conciliados.has(o.id)) cambios.estado = "conciliado";
    if (o.tipo === "taxDocument" && estadosDoc.has(o.id)) cambios.estadoPago = estadosDoc.get(o.id);
    tx.update(col(COLECCION_OBJETIVO[o.tipo]).doc(o.id), cambios);
  }
}

export const motivoPlan = (p: PlanConfirmacion) => `movimientos=${p.movimientos.length};cobrosConciliados=${p.cobrosConciliados.length};documentos=${p.documentos.length}`;

// ---------------------------------------------------------------- Proponer

export interface ResumenProponer {
  propuestas: number;
  nuevas: number;
  automaticas: number;
}

type ResultadoGuardado = "nueva" | "automatica" | "duplicada" | "omitida";

const SOLO_SIN_CONCILIAR: ReadonlySet<BankMovement["estado"]> = new Set(["sin_conciliar"]);

async function guardarPropuesta(uid: string, p: PropuestaConciliacion): Promise<ResultadoGuardado> {
  const id = idConciliacion(uid, p.movementIds, p.objetivos);
  const ref = col(COLLECTIONS.reconciliations).doc(id);
  try {
    return await firestoreAdmin().runTransaction(async (tx): Promise<ResultadoGuardado> => {
      // Lecturas primero.
      if ((await tx.get(ref)).exists) return "duplicada";
      const movs = await leerMovimientos(tx, uid, p.movementIds, SOLO_SIN_CONCILIAR);
      if (!movs.ok) return "omitida";
      let plan: Lectura<PlanConfirmacion> | null = null;
      if (p.nivel === "auto") {
        plan = estructuraPermiteAuto(p) ? await planearConfirmacion(tx, uid, p, movs.valor, { auto: true }) : { ok: false, motivo: "auto_no_permitido" };
      }
      const cabeza = await leerCabeza(tx, uid);

      const ahora = Date.now();
      const auto = plan?.ok === true;
      // Si el servidor no permite el auto, queda como propuesta (máximo 94) y se explica.
      const confianza = auto || p.confianza < 95 ? p.confianza : 94;
      const justificacion = plan && !plan.ok ? [...p.justificacion, "No la cuadramos sola: revísala y confírmala tú."].slice(0, 20) : p.justificacion;
      const rec: Reconciliation = ReconciliationSchema.parse({
        id,
        ownerUid: uid,
        creadoEn: ahora,
        actualizadoEn: ahora,
        movementIds: p.movementIds,
        objetivos: p.objetivos,
        confianza,
        justificacion,
        origen: p.origen,
        estado: auto ? "confirmado" : "propuesto",
      } satisfies Reconciliation);
      tx.create(ref, rec);

      const base = `confianza=${p.confianza};nivel=${p.nivel};caso=${p.caso};origen=${p.origen};empate=${p.empate ? 1 : 0};movimientos=${p.movementIds.length};objetivos=${p.objetivos.length}`;
      const eventos: EntradaAuditoria[] = [
        {
          ownerUid: uid,
          actor: actorConciliacion,
          accion: "conciliacion.proponer",
          recurso: { coleccion: COLLECTIONS.reconciliations, id },
          resultado: "ok",
          motivo: plan && !plan.ok ? `${base};autoFallido=${plan.motivo}` : base,
        },
      ];
      if (plan?.ok) {
        escribirConfirmacion(tx, plan.valor, ahora);
        eventos.push({
          ownerUid: uid,
          actor: actorConciliacion,
          accion: "conciliacion.confirmar",
          recurso: { coleccion: COLLECTIONS.reconciliations, id },
          resultado: "ok",
          motivo: `auto=1;confianza=${p.confianza};${motivoPlan(plan.valor)}`,
        });
      } else {
        for (const mid of p.movementIds) tx.update(col(COLLECTIONS.bankMovements).doc(mid), { estado: "propuesto", actualizadoEn: ahora });
      }
      auditar(tx, cabeza, eventos);
      return auto ? "automatica" : "nueva";
    });
  } catch (err) {
    // Carrera con otra llamada: la conciliación ya existe (create sobre existente).
    if ((err as { code?: number }).code === 6) return "duplicada";
    throw err;
  }
}

/**
 * Busca coincidencias para los movimientos `sin_conciliar` del dueño y guarda
 * las propuestas (ids deterministas: repetir no duplica). Con ≥ 95 confirma sola.
 */
export async function proponer(uid: string): Promise<ResumenProponer> {
  await autorizar(uid);
  const porDueno = (nombre: string) => col(nombre).where("ownerUid", "==", uid);
  // Solo igualdades e `in`: no requieren índice compuesto.
  const [movSnap, cobrosSnap, conciliadosSnap, docsSnap, boletasSnap, recSnap, reglasSnap] = await Promise.all([
    porDueno(COLLECTIONS.bankMovements).where("estado", "==", "sin_conciliar").limit(LIMITES_LECTURA.movimientos).get(),
    // Solo cobros conciliables: los viejos no gastan el tope.
    porDueno(COLLECTIONS.charges).where("estado", "in", [...ESTADOS_COBRO_CONCILIABLES]).limit(LIMITES_LECTURA.cobros).get(),
    // De los conciliados basta su origen (su documento o boleta ya no compite).
    porDueno(COLLECTIONS.charges).where("estado", "==", "conciliado").select("ownerUid", "origen").limit(LIMITES_LECTURA.cobros).get(),
    porDueno(COLLECTIONS.taxDocuments).where("estadoPago", "in", [...ESTADOS_DOCUMENTO_CONCILIABLES]).limit(LIMITES_LECTURA.documentos).get(),
    porDueno(COLLECTIONS.receipts).limit(LIMITES_LECTURA.boletas).get(),
    porDueno(COLLECTIONS.reconciliations).limit(LIMITES_LECTURA.conciliaciones).get(),
    porDueno(COLLECTIONS.rules).limit(LIMITES_LECTURA.reglas).get(),
  ]);

  const movimientos = propios(movSnap.docs, uid, (d) => BankMovementSchema.safeParse(d)).filter((m) => m.estado === "sin_conciliar");
  const conciliaciones = propios(recSnap.docs, uid, (d) => ReconciliationSchema.safeParse(d));
  const candidatos = construirCandidatos({
    cobros: propios(cobrosSnap.docs, uid, (d) => ChargeSchema.safeParse(d)),
    documentos: propios(docsSnap.docs, uid, (d) => TaxDocumentSchema.safeParse(d)),
    boletas: propios(boletasSnap.docs, uid, (d) => ReceiptSchema.safeParse(d)),
    conciliaciones,
    origenesConciliados: conciliadosSnap.docs.flatMap((d) => {
      const origen = d.get("origen.id");
      return d.get("ownerUid") === uid && typeof origen === "string" ? [origen] : [];
    }),
  });
  const reglas = propios(reglasSnap.docs, uid, (d) => ReconciliationRuleSchema.safeParse(d)).map(reglaConciliable);

  const propuestas = proponerConciliaciones({
    movimientos: movimientos.map(movimientoConciliable),
    candidatos,
    reglas,
    paresRechazados: paresRechazados(conciliaciones),
  }).slice(0, MAX_PROPUESTAS_POR_LLAMADA);

  const resumen: ResumenProponer = { propuestas: propuestas.length, nuevas: 0, automaticas: 0 };
  for (const p of propuestas) {
    const r = await guardarPropuesta(uid, p);
    if (r === "nueva") resumen.nuevas++;
    if (r === "automatica") resumen.automaticas++;
  }
  return resumen;
}
