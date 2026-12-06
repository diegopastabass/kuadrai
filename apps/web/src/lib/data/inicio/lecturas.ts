import "server-only";

/**
 * Lecturas livianas de la vista Inicio (T-59). Antes Inicio llamaba a las
 * consultas completas de cada sección (miles de lecturas por render); aquí cada
 * fuente trae solo lo que `calcularResumenInicio` usa:
 *
 * - `count()` (agregación: una lectura por cada 1.000 entradas) donde basta un número.
 * - `select(...)` / `fieldMask` para traer solo los campos usados.
 * - `limit` siempre; si una lista llega a su tope, se marca `parcial`.
 *
 * Índices: solo filtros de igualdad / `in` (Firestore los resuelve juntando
 * índices de un campo) y nunca `orderBy`: lo que necesita orden se ordena en
 * memoria sobre un conjunto acotado. No requiere índices compuestos nuevos.
 *
 * NO verifica la sesión: la verifica una vez `obtenerResumenInicio` (que
 * compara el uid) antes de llamar a estas funciones. Cada consulta filtra por
 * `ownerUid == uid` y lo que se lee como lista se valida con Zod (los
 * documentos corruptos o ajenos se ignoran, sin loguear su contenido).
 */
import { BankMovementSchema, COLLECTIONS, ChargeSchema, ObligationSchema, ReconciliationSchema, type Charge } from "@kuadrai/shared";
import type { Query } from "firebase-admin/firestore";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { MAX_LIBRETAS } from "@/lib/data/fiado/esquemas";
import { cobrosValidos, libretaPropia, llegoAlLimite, MAX_COBROS_FIADO } from "@/lib/data/fiado/repositorio";
import { calcularSaldo, ESTADOS_COBRO_PAGADO } from "@/lib/data/fiado/saldo";
import { ESTADOS_POR_PAGAR } from "@/lib/data/pagos/preparar";
import type { EntradaInicio } from "./resumen";

/** Tope de cobros abiertos (enviados, pendientes y borradores) que lee Inicio. */
export const TOPE_COBROS_INICIO = 200;
/** Tope de conciliaciones confirmadas que suma "Cobrado y cuadrado". */
export const TOPE_CONFIRMADAS_INICIO = 200;
/**
 * Conciliaciones confirmadas más recientes (por `actualizadoEn`) cuyos
 * movimientos se leen para elegir "Lo último cuadrado" por fecha de cartola.
 */
export const CANDIDATOS_ULTIMOS = 10;
/** Tope de obligaciones no pagadas. */
export const TOPE_OBLIGACIONES_INICIO = 1000;
/** Tope de cualquier `count()` (cuesta 1 lectura por cada 1.000; nunca se alcanza en una pyme). */
export const TOPE_CONTEO = 10_000;

const ESTADOS_COBRO_ABIERTO: Charge["estado"][] = ["enviado", "pendiente", "borrador"];
const ESTADOS_VENTA_POR_PAGAR: Charge["estado"][] = ["enviado", "pendiente"];

const db = () => firestoreAdmin();
const deDueno = (coleccion: string, uid: string) => db().collection(coleccion).where("ownerUid", "==", uid);

async function contar(q: Query): Promise<number> {
  const snap = await q.limit(TOPE_CONTEO).count().get();
  return snap.data().count;
}

// ---------------------------------------------------------------- cobros

const CobroInicioSchema = ChargeSchema.pick({ id: true, ownerUid: true, asunto: true, monto: true, estado: true, creadoEn: true });

/**
 * Cobros enviados, pendientes y borradores, ordenados en memoria del más reciente
 * al más antiguo. `parcial`: llegó al tope; en ese caso el subconjunto que entrega
 * Firestore no tiene orden (no hay orderBy, para no exigir un índice compuesto) y
 * las cifras se muestran como "al menos".
 */
export async function leerCobrosInicio(uid: string): Promise<{ cobros: NonNullable<EntradaInicio["cobros"]>; parcial: boolean }> {
  const snap = await deDueno(COLLECTIONS.charges, uid)
    .where("estado", "in", ESTADOS_COBRO_ABIERTO)
    .select("id", "ownerUid", "asunto", "monto", "estado", "creadoEn")
    .limit(TOPE_COBROS_INICIO)
    .get();
  const cobros: Array<{ id: string; asunto: string; monto: number; estado: Charge["estado"]; creadoEn: number }> = [];
  for (const d of snap.docs) {
    const r = CobroInicioSchema.safeParse(d.data());
    if (r.success && r.data.ownerUid === uid) cobros.push({ id: r.data.id, asunto: r.data.asunto, monto: r.data.monto, estado: r.data.estado, creadoEn: r.data.creadoEn });
  }
  cobros.sort((a, b) => b.creadoEn - a.creadoEn);
  return { cobros: cobros.map(({ id, asunto, monto, estado }) => ({ id, asunto, monto, estado })), parcial: snap.size >= TOPE_COBROS_INICIO };
}

// ---------------------------------------------------------------- ventas

/** Ventas por chat (cobros `origen.tipo == venta_chat`) y cuántas esperan pago. */
export async function leerVentasInicio(uid: string): Promise<NonNullable<EntradaInicio["ventas"]>> {
  const base = deDueno(COLLECTIONS.charges, uid).where("origen.tipo", "==", "venta_chat");
  const [total, porPagar] = await Promise.all([contar(base), contar(base.where("estado", "in", ESTADOS_VENTA_POR_PAGAR))]);
  return { total, porPagar };
}

// ---------------------------------------------------------------- conciliaciones

const ConfirmadaSchema = ReconciliationSchema.pick({ ownerUid: true, estado: true, confianza: true, objetivos: true, movementIds: true, actualizadoEn: true });
const FechaMovimientoSchema = BankMovementSchema.pick({ ownerUid: true, fecha: true });
const AsuntoSchema = ChargeSchema.pick({ ownerUid: true, asunto: true });

/**
 * Confirmadas (para sumar), propuestas (solo el número) y, para "Lo último
 * cuadrado", la fecha de cartola de las `CANDIDATOS_ULTIMOS` confirmadas más
 * recientes y el asunto de sus cobros.
 */
export async function leerConciliacionesInicio(uid: string): Promise<NonNullable<EntradaInicio["conciliaciones"]>> {
  const base = deDueno(COLLECTIONS.reconciliations, uid);
  const [snap, porRevisar] = await Promise.all([
    base
      .where("estado", "==", "confirmado")
      .select("ownerUid", "estado", "confianza", "objetivos", "movementIds", "actualizadoEn")
      .limit(TOPE_CONFIRMADAS_INICIO)
      .get(),
    contar(base.where("estado", "==", "propuesto")),
  ]);
  const confirmadas = [];
  for (const d of snap.docs) {
    const r = ConfirmadaSchema.safeParse(d.data());
    if (r.success && r.data.ownerUid === uid && r.data.estado === "confirmado") confirmadas.push(r.data);
  }

  const candidatas = [...confirmadas].sort((a, b) => b.actualizadoEn - a.actualizadoEn).slice(0, CANDIDATOS_ULTIMOS);
  const idsMov = [...new Set(candidatas.flatMap((c) => c.movementIds))];
  const idsCobro = [...new Set(candidatas.flatMap((c) => c.objetivos.filter((o) => o.tipo === "charge").map((o) => o.id)))];

  const fechas = new Map<string, string>();
  if (idsMov.length > 0) {
    const snaps = await db().getAll(...idsMov.map((id) => db().collection(COLLECTIONS.bankMovements).doc(id)), { fieldMask: ["ownerUid", "fecha"] });
    for (const s of snaps) {
      const r = s.exists ? FechaMovimientoSchema.safeParse(s.data()) : null;
      if (r?.success && r.data.ownerUid === uid) fechas.set(s.id, r.data.fecha);
    }
  }

  // Sin el asunto se muestra "Cobro": una falla aquí no tumba la cifra.
  const asuntos: Array<{ id: string; asunto: string }> = [];
  if (idsCobro.length > 0) {
    try {
      const snaps = await db().getAll(...idsCobro.map((id) => db().collection(COLLECTIONS.charges).doc(id)), { fieldMask: ["ownerUid", "asunto"] });
      for (const s of snaps) {
        const r = s.exists ? AsuntoSchema.safeParse(s.data()) : null;
        if (r?.success && r.data.ownerUid === uid) asuntos.push({ id: s.id, asunto: r.data.asunto });
      }
    } catch {
      // Se sigue sin asuntos.
    }
  }

  const conMovimientos = new Set(candidatas);
  return {
    confirmadas: confirmadas.map((c) => ({
      conciliacion: { confianza: c.confianza, objetivos: c.objetivos, movementIds: c.movementIds, actualizadoEn: c.actualizadoEn },
      movimientos: conMovimientos.has(c) ? c.movementIds.flatMap((id) => (fechas.has(id) ? [{ fecha: fechas.get(id)! }] : [])) : [],
    })),
    porRevisar,
    parcial: snap.size >= TOPE_CONFIRMADAS_INICIO,
    asuntos,
  };
}

// ---------------------------------------------------------------- fiado

/**
 * Libretas con su saldo, igual que `listarLibretas` pero leyendo solo los
 * cobros de fiado PAGADOS o CONCILIADOS: son los únicos que mueven el saldo
 * (`calcularSaldo`), así que el resultado es el mismo con menos lecturas. Si esa
 * consulta llega a su tope, el saldo no es confiable. Diferencia con /fiado: allá
 * el tope se mide sobre todos los cobros de fiado (también los en curso), así que
 * con más de 2.000 /fiado puede decir "sin dato" mientras Inicio muestra la cifra.
 */
export async function leerFiadoInicio(uid: string): Promise<NonNullable<EntradaInicio["libretas"]>> {
  const [snapLibretas, snapCobros] = await Promise.all([
    deDueno(COLLECTIONS.ledgers, uid).limit(MAX_LIBRETAS).get(),
    deDueno(COLLECTIONS.charges, uid)
      .where("origen.tipo", "==", "fiado")
      .where("estado", "in", [...ESTADOS_COBRO_PAGADO])
      .limit(MAX_COBROS_FIADO)
      .get(),
  ]);
  const saldoConfiable = !llegoAlLimite(snapCobros.docs);
  const cobros = cobrosValidos(snapCobros.docs, uid);
  const out: Array<NonNullable<EntradaInicio["libretas"]>[number]> = [];
  for (const d of snapLibretas.docs) {
    const libreta = libretaPropia(d.data(), uid);
    if (!libreta) continue;
    const saldo = calcularSaldo(libreta, cobros.filter((c) => c.origen.id === libreta.id));
    out.push({ clienteNombre: libreta.clienteNombre, ...(libreta.tope !== undefined ? { tope: libreta.tope } : {}), saldo: { saldo: saldo.saldo }, saldoConfiable });
  }
  return out;
}

// ---------------------------------------------------------------- obligaciones

const ObligacionInicioSchema = ObligationSchema.pick({ ownerUid: true, tipo: true, descripcion: true, vencimiento: true, monto: true, estado: true });

/** Obligaciones no pagadas (la más próxima se elige en memoria en `resumen`). */
export async function leerObligacionesInicio(uid: string): Promise<NonNullable<EntradaInicio["obligaciones"]>> {
  const snap = await deDueno(COLLECTIONS.obligations, uid)
    .where("estado", "in", ["pendiente", "vencida"])
    .select("ownerUid", "tipo", "descripcion", "vencimiento", "monto", "estado")
    .limit(TOPE_OBLIGACIONES_INICIO)
    .get();
  const out: Array<NonNullable<EntradaInicio["obligaciones"]>[number]> = [];
  for (const d of snap.docs) {
    const r = ObligacionInicioSchema.safeParse(d.data());
    if (r.success && r.data.ownerUid === uid) {
      const { tipo, descripcion, vencimiento, monto, estado } = r.data;
      out.push({ tipo, descripcion, vencimiento, monto, estado });
    }
  }
  return out;
}

// ---------------------------------------------------------------- conteos

/** Alertas por responder (`abierta`) y alertas con retención interna activa. */
export async function leerAlertasInicio(uid: string): Promise<NonNullable<EntradaInicio["alertas"]>> {
  const base = deDueno(COLLECTIONS.alerts, uid);
  const [abiertas, retenciones] = await Promise.all([contar(base.where("estado", "==", "abierta")), contar(base.where("retencion.activa", "==", true))]);
  return { abiertas, retenciones };
}

/**
 * Pagos preparados guardados como `listo`. No se re-evalúan mandato, cobro ni
 * boleta (eso lo hace /pagos al mostrarlos): Inicio no afirma que se puedan pagar.
 */
export const TOPE_PAGOS_INICIO = 100;

/**
 * Auditoría T-59: como /pagos, solo cuentan los pagos cuyo cobro (del cobrador)
 * sigue esperando pago y sin un payout de wallet activo (existe y no es
 * `fallido`). Un pago ya pagado por el link sigue `listo` hasta volver a
 * preparar: contarlo daría una tarea falsa.
 */
export async function leerPagosInicio(uid: string): Promise<NonNullable<EntradaInicio["pagos"]>> {
  const snap = await deDueno(COLLECTIONS.preparedPayments, uid).where("estado", "==", "listo").select("ownerUid", "chargeId", "cobradorId").limit(TOPE_PAGOS_INICIO).get();
  const pagos = snap.docs
    .map((d) => ({ id: d.id, ownerUid: d.get("ownerUid"), chargeId: d.get("chargeId"), cobradorId: d.get("cobradorId") }))
    .filter((p): p is { id: string; ownerUid: string; chargeId: string; cobradorId: string } => p.ownerUid === uid && typeof p.chargeId === "string" && p.chargeId.length > 0 && typeof p.cobradorId === "string");
  if (pagos.length === 0) return { preparados: 0 };
  const base = db();
  const [cobros, payouts] = await Promise.all([
    base.getAll(...pagos.map((p) => base.collection(COLLECTIONS.charges).doc(p.chargeId)), { fieldMask: ["ownerUid", "estado"] }),
    base.getAll(...pagos.map((p) => base.collection(COLLECTIONS.payouts).doc(p.id)), { fieldMask: ["estado"] }),
  ]);
  let preparados = 0;
  pagos.forEach((p, i) => {
    const c = cobros[i];
    const po = payouts[i];
    if (!c?.exists || c.get("ownerUid") !== p.cobradorId || !ESTADOS_POR_PAGAR.has(c.get("estado") as Charge["estado"])) return;
    // Payout en curso, hecho o ilegible: no se invita a pagar (falla cerrado).
    if (!po || po.exists && po.get("estado") !== "fallido") return;
    preparados++;
  });
  return { preparados };
}

/** Registros de servicio sin enviar (`registrado`) y esperando confirmación (`enviado`). */
export async function leerHonorariosInicio(uid: string): Promise<NonNullable<EntradaInicio["honorarios"]>> {
  const base = deDueno(COLLECTIONS.services, uid);
  const [porEnviar, porConfirmar] = await Promise.all([contar(base.where("estado", "==", "registrado")), contar(base.where("estado", "==", "enviado"))]);
  return { porEnviar, porConfirmar };
}
