import "server-only";
/**
 * "Entender mi plata" (T-47): consultas y escrituras del servidor. Las Server
 * Actions de `./acciones` solo delegan aquí (este módulo admite `hoy` fijo
 * para tests).
 *
 * - Gastos y cartola: sesión → límite → consentimiento vigente de finanzas
 *   abiertas (`./acceso`, auditado) → proveedor (mock) → Explicador
 *   determinista de `@kuadrai/agents`. Sin consentimiento: `sin_consentimiento`.
 * - Deudas: sesión → lecturas propias (ownerUid = sesión, re-chequeo en
 *   memoria) → `armarDeudas`. No usa la cartola.
 * - Corregir categoría: regla propia en `expenseRules` (solo servidor) con
 *   auditoría `entender.regla_categoria` que lleva solo el código de categoría.
 */
import { z } from "zod";
import {
  categorizarMovimientos,
  leerCartola,
  resumirGastos,
  ETIQUETAS_CATEGORIA,
  AVISO_CARTOLA,
  type BuscarReglaPropia,
  type MovimientoCategorizado,
  type MovimientoEntrada,
} from "@kuadrai/agents";
import {
  COLLECTIONS,
  CategoriaMovimientoSchema,
  ChargeSchema,
  ConsentimientoInvalidoError,
  LedgerSchema,
  ObligationSchema,
  ReglaCategoriaSchema,
  TaxDocumentSchema,
  sumarDias,
  type CategoriaMovimiento,
  type Charge,
} from "@kuadrai/shared";
import { blindIndex } from "@kuadrai/crypto";
import { requerirSesion } from "@/lib/auth/session";
import { pepperBlindIndex } from "@/lib/crypto/sealer";
import { leerCabeza, registrarEnTransaccion } from "@/lib/audit/registrar";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { evaluarLimite, mensajeEspera, type ReglaLimite } from "@/lib/data/documentos/limite";
import { calcularSaldo } from "@/lib/data/fiado/saldo";
import { obtenerMisCuentas } from "@/lib/data/mis-cuentas/consultas";
import { hoySantiago } from "@/lib/data/finanzas-abiertas/vigencia";
import { autorizarLecturaCartola, type AccesoCartola } from "./acceso";
import { armarDeudas, type LibretaParaDeudas } from "./deudas";
import {
  AVISO_DEMO,
  ENLACE_CONSENTIMIENTO,
  RUTA_ENTENDER,
  TEXTOS_ERROR,
  TEXTOS_SIN_CONSENTIMIENTO,
  type EntradaCorregirCategoria,
  type ErrorEntender,
  type FuenteFinanzasAbiertas,
  type MotivoSinConsentimiento,
  type MovimientoVista,
  type ResultadoCartola,
  type ResultadoCorregirCategoria,
  type ResultadoGastos,
  type VistaDeudas,
} from "./tipos";

export class AccesoDenegado extends Error {
  constructor() {
    super("Acceso denegado");
  }
}

/** Lecturas de cartola (gastos + cartola): 30 por hora (`rateLimits/{uid}.entenderLectura`). */
export const LIMITE_LECTURA: ReglaLimite = { max: 30, ventanaMs: 3_600_000 };
export const CAMPO_LECTURA = "entenderLectura";
/** Correcciones de categoría: 60 por hora (`rateLimits/{uid}.entenderRegla`). */
export const LIMITE_REGLA: ReglaLimite = { max: 60, ventanaMs: 3_600_000 };
export const CAMPO_REGLA = "entenderRegla";
/** Máximo de reglas propias por persona. */
export const MAX_REGLAS = 200;
/** Tope de lectura por colección (MVP). */
export const LIMITE_LECTURA_DOCS = 1000;
/** Meses que se pueden elegir (el actual y los anteriores). */
export const MESES_ELEGIBLES = 3;

// ---------------------------------------------------------------- Utilidades

function sinConsentimiento(motivo: MotivoSinConsentimiento): ErrorEntender {
  return { ok: false, codigo: "sin_consentimiento", motivo, enlace: ENLACE_CONSENTIMIENTO, mensaje: TEXTOS_SIN_CONSENTIMIENTO[motivo] };
}
const error = (codigo: "entrada_invalida" | "limite" | "no_disponible", mensaje?: string): ErrorEntender => ({ ok: false, codigo, mensaje: mensaje ?? TEXTOS_ERROR[codigo] });

async function exigirSesion(uid?: string): Promise<string> {
  const sesion = await requerirSesion(RUTA_ENTENDER);
  // Frontera DAL: nunca se confía en un uid que no sea el de la sesión.
  if (uid !== undefined && sesion.uid !== uid) throw new AccesoDenegado();
  return sesion.uid;
}

/** Consume un cupo de `rateLimits/{uid}.{campo}`; devuelve ms de espera (0 = permitido). */
async function consumirCupo(uid: string, campo: string, regla: ReglaLimite): Promise<number> {
  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.rateLimits).doc(uid);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const r = evaluarLimite(snap.exists ? snap.get(campo) : undefined, Date.now(), regla);
    if (!r.permitido) return r.reintentarEnMs;
    tx.set(ref, { [campo]: r.siguiente }, { merge: true });
    return 0;
  });
}

/** "YYYY-MM" desplazado `n` meses. */
export function sumarMesesMes(mes: string, n: number): string {
  const [y, m] = mes.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

/** Último día del mes "YYYY-MM". */
function finDeMes(mes: string): string {
  return sumarDias(`${sumarMesesMes(mes, 1)}-01`, -1);
}

/** Meses elegibles desde hoy: el actual y los anteriores, del más reciente al más antiguo. */
export function mesesDisponibles(hoy: string): string[] {
  const actual = hoy.slice(0, 7);
  return Array.from({ length: MESES_ELEGIBLES }, (_, i) => sumarMesesMes(actual, -i));
}

const MesSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

/**
 * Valida el mes pedido. Por defecto, el último mes COMPLETO (el anterior al
 * actual): a comienzos de mes el mes en curso casi no tiene movimientos.
 */
function resolverMes(mes: unknown, hoy: string): string | null {
  const disponibles = mesesDisponibles(hoy);
  if (mes === undefined || mes === null || mes === "") return disponibles[1]!;
  const r = MesSchema.safeParse(mes);
  return r.success && disponibles.includes(r.data) ? r.data : null;
}

/**
 * Huella de una glosa para las reglas propias: HMAC-SHA256 con el pepper de blind
 * index (no se guarda la glosa). Sin pepper, quien leyera la colección podría
 * probar glosas comunes ("Compra supermercado") y recuperarlas. Las reglas v1
 * (sha256 sin pepper, solo datos de demo) dejan de calzar y se ignoran.
 */
export function claveRegla(uid: string, claveGlosa: string): string {
  // Con el uid: la misma glosa da huellas distintas por usuario (no se cruzan cuentas).
  return blindIndex(`expense-rule:v2:${uid}:${claveGlosa}`, pepperBlindIndex());
}

const idRegla = (uid: string, clave: string) => `${uid}_${clave}`;

/** Reglas propias del dueño (solo las suyas, validadas). */
async function leerReglasPropias(uid: string): Promise<Map<string, CategoriaMovimiento>> {
  const snap = await firestoreAdmin().collection(COLLECTIONS.expenseRules).where("ownerUid", "==", uid).limit(MAX_REGLAS).get();
  const mapa = new Map<string, CategoriaMovimiento>();
  for (const d of snap.docs) {
    const r = ReglaCategoriaSchema.safeParse(d.data());
    if (r.success && r.data.ownerUid === uid && d.id === idRegla(uid, r.data.claveRegla)) mapa.set(r.data.claveRegla, r.data.categoria);
  }
  return mapa;
}

function buscadorDe(uid: string, reglas: Map<string, CategoriaMovimiento>): BuscarReglaPropia | undefined {
  if (reglas.size === 0) return undefined;
  return (clave) => reglas.get(claveRegla(uid, clave));
}

function vistaMovimiento(uid: string, m: MovimientoCategorizado): MovimientoVista {
  return {
    id: m.id,
    fecha: m.fecha,
    monto: m.monto,
    glosa: m.glosa,
    categoria: m.categoria,
    etiquetaCategoria: ETIQUETAS_CATEGORIA[m.categoria],
    regla: m.regla,
    confianza: m.confianza,
    esOtros: m.esOtros,
    glosaSospechosa: m.glosaSospechosa,
    claveRegla: claveRegla(uid, m.claveGlosa),
  };
}

function fuenteDe(a: Extract<AccesoCartola, { ok: true }>): FuenteFinanzasAbiertas {
  return { institucion: a.institucion, vigenteHasta: a.vigenteHasta, consumido: a.consumido, demo: a.proveedor.nombre === "mock" };
}

const aEntrada = (m: { cuentaId: string; fecha: string; monto: number; glosaEnmascarada: string }): MovimientoEntrada => ({
  cuentaId: m.cuentaId,
  fecha: m.fecha,
  monto: m.monto,
  glosa: m.glosaEnmascarada,
});

interface OpcionesLectura {
  mes?: unknown;
  consentId?: string;
  /** Fecha fija para tests. */
  hoy?: string;
  /** uid que afirma el caller; si viene, debe ser el de la sesión. */
  uid?: string;
}

/** Común a gastos y cartola: sesión, límite, mes, consentimiento y movimientos desde `desde` hasta hoy. */
async function leerMovimientos(
  uso: "gastos" | "cartola",
  o: OpcionesLectura,
  desdeDe: (mes: string) => string,
): Promise<ErrorEntender | { ok: true; uid: string; mes: string; hoy: string; acceso: Extract<AccesoCartola, { ok: true }>; movimientos: MovimientoEntrada[]; saldoHoy: number | null }> {
  const uid = await exigirSesion(o.uid);
  const hoy = o.hoy ?? hoySantiago();
  const mes = resolverMes(o.mes, hoy);
  if (!mes) return error("entrada_invalida");
  const espera = await consumirCupo(uid, CAMPO_LECTURA, LIMITE_LECTURA);
  if (espera > 0) return error("limite", mensajeEspera(espera));

  const acceso = await autorizarLecturaCartola(uid, uso, o.consentId);
  if (!acceso.ok) return sinConsentimiento(acceso.motivo);
  try {
    const [movs, saldos] = await Promise.all([
      acceso.proveedor.obtenerMovimientos(acceso.consentId, desdeDe(mes), hoy),
      acceso.conSaldos ? acceso.proveedor.obtenerSaldos(acceso.consentId) : Promise.resolve(null),
    ]);
    const saldoHoy = saldos ? saldos.reduce((s, x) => s + x.disponible, 0) : null;
    return { ok: true, uid, mes, hoy, acceso, movimientos: movs.map(aEntrada), saldoHoy };
  } catch (e) {
    // Revocado entre medio (el proveedor relee Firestore): se corta igual.
    if (e instanceof ConsentimientoInvalidoError) return sinConsentimiento(e.codigo);
    throw e;
  }
}

// ---------------------------------------------------------------- Gastos

/** Gastos por categoría del mes elegido contra el anterior. Cada llamada es un acceso auditado. */
export async function obtenerGastos(o: OpcionesLectura = {}): Promise<ResultadoGastos> {
  const r = await leerMovimientos("gastos", o, (mes) => `${sumarMesesMes(mes, -1)}-01`);
  if (!r.ok) return r;
  const reglas = await leerReglasPropias(r.uid);
  const { movimientos } = categorizarMovimientos(r.movimientos, buscadorDe(r.uid, reglas));
  const resumen = resumirGastos(movimientos, r.mes);
  return {
    ok: true,
    mes: resumen.mes,
    mesAnterior: resumen.mesAnterior,
    mesesDisponibles: mesesDisponibles(r.hoy),
    mesEnCurso: r.mes === r.hoy.slice(0, 7),
    totalGastos: resumen.totalGastos,
    totalGastosMesAnterior: resumen.totalGastosMesAnterior,
    totalEntradas: resumen.totalEntradas,
    categorias: resumen.categorias,
    masCrecio: resumen.masCrecio,
    sinMesAnterior: resumen.sinMesAnterior,
    frase: resumen.frase,
    otros: resumen.otros,
    avisos: r.acceso.proveedor.nombre === "mock" ? [...resumen.avisos, AVISO_DEMO] : resumen.avisos,
    movimientos: movimientos
      .filter((m) => m.fecha.startsWith(r.mes))
      .reverse()
      .map((m) => vistaMovimiento(r.uid, m)),
    fuente: fuenteDe(r.acceso),
  };
}

// ---------------------------------------------------------------- Cartola

/** Cartola del mes elegido explicada en fichas. Historial: los 2 meses anteriores. */
export async function obtenerCartola(o: OpcionesLectura = {}): Promise<ResultadoCartola> {
  const r = await leerMovimientos("cartola", o, (mes) => `${sumarMesesMes(mes, -2)}-01`);
  if (!r.ok) return r;
  const desde = `${r.mes}-01`;
  const finMes = finDeMes(r.mes);
  const hasta = finMes < r.hoy ? finMes : r.hoy;
  const reglas = await leerReglasPropias(r.uid);
  // Saldo al cierre del período = saldo de hoy menos lo que se movió después.
  const despues = r.movimientos.filter((m) => m.fecha > hasta).reduce((s, m) => s + m.monto, 0);
  const lectura = leerCartola({
    movimientos: r.movimientos.filter((m) => m.fecha >= desde && m.fecha <= hasta),
    historial: r.movimientos.filter((m) => m.fecha < desde),
    saldoFinal: r.saldoHoy === null ? null : r.saldoHoy - despues,
    desde,
    hasta,
    reglaPropia: buscadorDe(r.uid, reglas),
  });
  return {
    ok: true,
    mes: r.mes,
    mesesDisponibles: mesesDisponibles(r.hoy),
    desde,
    hasta,
    cantidad: lectura.cantidad,
    saldoInicial: lectura.saldoInicial,
    saldoFinal: lectura.saldoFinal,
    totalEntradas: lectura.totalEntradas,
    totalSalidas: lectura.totalSalidas,
    neto: lectura.neto,
    grandes: lectura.grandes,
    recurrentes: lectura.recurrentes,
    raros: lectura.raros,
    glosasMarcadas: lectura.glosasMarcadas,
    fichas: lectura.fichas,
    aviso: r.acceso.proveedor.nombre === "mock" ? `${AVISO_CARTOLA} ${AVISO_DEMO}` : AVISO_CARTOLA,
    fuente: fuenteDe(r.acceso),
  };
}

// ---------------------------------------------------------------- Deudas

async function leer<S extends z.ZodType<{ ownerUid: string }>>(coleccion: string, schema: S, dueno: string): Promise<{ datos: z.infer<S>[]; truncado: boolean }> {
  const snap = await firestoreAdmin().collection(coleccion).where("ownerUid", "==", dueno).limit(LIMITE_LECTURA_DOCS).get();
  const datos: z.infer<S>[] = [];
  for (const d of snap.docs) {
    const r = schema.safeParse({ ...d.data(), id: d.id });
    // Defensa en profundidad: nunca usar un documento de otro dueño.
    if (r.success && (r.data as { ownerUid: string }).ownerUid === dueno) datos.push(r.data);
  }
  return { datos, truncado: snap.size >= LIMITE_LECTURA_DOCS };
}

/** Lo que me deben y lo que debo, en un lugar. No lee la cartola ni necesita consentimiento. */
export async function obtenerDeudas(o: { hoy?: string; uid?: string } = {}): Promise<VistaDeudas> {
  const sesion = await requerirSesion(RUTA_ENTENDER);
  if (o.uid !== undefined && sesion.uid !== o.uid) throw new AccesoDenegado();
  const uid = sesion.uid;
  const hoy = o.hoy ?? hoySantiago();

  const [libretas, cobros, obligaciones, documentos] = await Promise.all([
    leer(COLLECTIONS.ledgers, LedgerSchema, uid),
    leer(COLLECTIONS.charges, ChargeSchema, uid),
    leer(COLLECTIONS.obligations, ObligationSchema, uid),
    leer(COLLECTIONS.taxDocuments, TaxDocumentSchema, uid),
  ]);
  // PPM y renta calculados por el copiloto: solo para quien boletea (mis-cuentas ya filtra por dueño).
  const cuentas = sesion.roles.includes("freelancer") ? await obtenerMisCuentas(uid, { hoy }) : null;

  const cobrosPorLibreta = new Map<string, Charge[]>();
  for (const c of cobros.datos) {
    if (c.origen.tipo !== "fiado") continue;
    cobrosPorLibreta.set(c.origen.id, [...(cobrosPorLibreta.get(c.origen.id) ?? []), c]);
  }
  const vistaLibretas: LibretaParaDeudas[] = libretas.datos.map((l) => ({
    id: l.id,
    clienteNombre: l.clienteNombre,
    saldo: calcularSaldo(l, cobrosPorLibreta.get(l.id) ?? []),
    saldoConfiable: !cobros.truncado,
  }));

  return armarDeudas({
    hoy,
    libretas: vistaLibretas,
    cobros: cobros.datos,
    obligaciones: obligaciones.datos,
    documentosRecibidos: documentos.datos.filter((d) => d.direccion === "recibido"),
    pasosTributarios: cuentas?.tipo === "ok" ? cuentas.resumen.pasos : [],
    truncado: [libretas, cobros, obligaciones, documentos].some((x) => x.truncado) || (cuentas?.tipo === "ok" && cuentas.truncado),
  });
}

// ---------------------------------------------------------------- Corregir categoría

const CorregirSchema = z.strictObject({
  claveRegla: z.string().regex(/^[0-9a-f]{64}$/),
  categoria: CategoriaMovimientoSchema,
});

/**
 * Guarda una regla propia: "las glosas como esta van en tal categoría". Se
 * aplica en las próximas lecturas (si el signo es compatible). No lee la cartola.
 */
export async function guardarCategoria(entrada: unknown): Promise<ResultadoCorregirCategoria> {
  const uid = await exigirSesion();
  const r = CorregirSchema.safeParse(entrada);
  if (!r.success) return error("entrada_invalida");
  const { claveRegla: clave, categoria } = r.data satisfies EntradaCorregirCategoria;
  const espera = await consumirCupo(uid, CAMPO_REGLA, LIMITE_REGLA);
  if (espera > 0) return error("limite", mensajeEspera(espera));

  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.expenseRules).doc(idRegla(uid, clave));

  return db.runTransaction(async (tx): Promise<ResultadoCorregirCategoria> => {
    const cabeza = await leerCabeza(tx, uid);
    const snap = await tx.get(ref);
    // El tope se cuenta dentro de la transacción: dos creaciones a la vez no lo pasan.
    const existentes = await tx.get(db.collection(COLLECTIONS.expenseRules).where("ownerUid", "==", uid).limit(MAX_REGLAS));
    if (snap.exists) {
      const previa = ReglaCategoriaSchema.safeParse(snap.data());
      // Un documento ajeno o corrupto con este id nunca se reescribe.
      if (!previa.success || previa.data.ownerUid !== uid) return error("no_disponible");
      if (previa.data.categoria === categoria) return { ok: true, mensaje: "Esa categoría ya estaba guardada." };
    } else if (existentes.size >= MAX_REGLAS) {
      return error("limite", "Llegaste al máximo de categorías personalizadas.");
    }
    const ahora = Date.now();
    const creadoEn = snap.exists ? (ReglaCategoriaSchema.parse(snap.data()).creadoEn) : ahora;
    tx.set(ref, ReglaCategoriaSchema.parse({ id: ref.id, ownerUid: uid, creadoEn, actualizadoEn: ahora, claveRegla: clave, categoria }));
    registrarEnTransaccion(
      tx,
      {
        ownerUid: uid,
        actor: { tipo: "usuario", id: uid },
        accion: "entender.regla_categoria",
        recurso: { coleccion: COLLECTIONS.expenseRules, id: ref.id },
        resultado: "ok",
        // Solo el código de la categoría: ni la glosa ni montos.
        motivo: `categoria=${categoria};${snap.exists ? "actualizar" : "crear"}`,
      },
      cabeza,
    );
    return { ok: true, mensaje: `Listo: desde ahora movimientos como este van en “${ETIQUETAS_CATEGORIA[categoria]}”.` };
  });
}
