"use server";

import "server-only";
import type { Transaction } from "firebase-admin/firestore";
import { refresh } from "next/cache";
import { AlertSchema, BankMovementSchema, COLLECTIONS, MandateSchema, type Alert, type EvidenciaCompra } from "@kuadrai/shared";
import { requerirSesion } from "@/lib/auth/session";
import { leerCabeza, registrarEnTransaccion, type EntradaAuditoria } from "@/lib/audit/registrar";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { evaluarLimite, mensajeEspera, type ReglaLimite } from "@/lib/data/documentos/limite";
import { hoySantiago, sumarDias } from "@/lib/data/finanzas-abiertas/vigencia";
import { consultaRetencionesActivas, idAlertaCompra, RUTA_ALERTAS } from "./consultas";
import { CONFIG_COMPRAS_SOSPECHOSAS, detectarComprasSospechosas, severidadDe } from "./detector";
import { ALCANCE_RETENCION_COMPRA, LevantarRetencionSchema, ResponderAlertaSchema, RevisarAlertaPagoDobleSchema, resumenAlerta } from "./esquemas";

/**
 * Server Actions de alertas de compras sospechosas con RETENCIÓN INTERNA (T-42).
 *
 * kuadrAI no retiene plata ni bloquea nada en el banco. Retener = la alerta
 * queda con `retencion.activa`, los mandatos `vigente` del dueño pasan a
 * `suspendido` y no se prepara ningún pago ni cobro automático hasta que la
 * persona responda. Cada cambio va con su auditoría en la MISMA transacción;
 * la auditoría lleva solo códigos y números (nunca la glosa).
 *
 * Invariante: todo mandato suspendido por una retención figura en
 * `mandatosSuspendidos` de al menos una alerta con retención activa. Al cerrar
 * una retención mientras otra sigue activa, sus mandatos se TRANSFIEREN a las
 * otras alertas activas; se reactivan solo al cerrar la última.
 */

export type ResultadoAlerta = { ok: true; mensaje: string } | { ok: false; mensaje: string };

/** Tope de movimientos que se leen para analizar (MVP), los más recientes primero. */
const LIMITE_MOVIMIENTOS = 2000;
/** Lo que admite `RetencionInternaSchema.mandatosSuspendidos`. */
const MAX_MANDATOS = 100;
/** Historia que se lee: la máxima del detector más la ventana de revisión (13 × 30 + 30 días). */
const DIAS_HISTORIA = CONFIG_COMPRAS_SOSPECHOSAS.mesesMaxHistoria * 30 + CONFIG_COMPRAS_SOSPECHOSAS.ventanaRevisionDias;
/** 1 análisis cada 30 s por usuario (`rateLimits/{uid}.analizarAlertas`). */
const LIMITE_ANALISIS: ReglaLimite = { max: 1, ventanaMs: 30_000 };

const alertas = () => firestoreAdmin().collection(COLLECTIONS.alerts);
const mandatos = () => firestoreAdmin().collection(COLLECTIONS.mandates);

type Cabeza = { hash: string; n: number };

/** Registra varios eventos en la misma transacción, encadenando la cabeza. */
function auditar(tx: Transaction, cabeza: Cabeza, entradas: EntradaAuditoria[]): void {
  let actual = cabeza;
  for (const e of entradas) {
    const ev = registrarEnTransaccion(tx, e, actual);
    actual = { hash: ev.hash, n: actual.n + 1 };
  }
}

const actorUsuario = (uid: string) => ({ tipo: "usuario" as const, id: uid });
const actorRiesgo = { tipo: "sistema" as const, id: "riesgo" };

// ---------------------------------------------------------------- Analizar

/** Consume el cupo de análisis del usuario. Devuelve los ms de espera si no hay cupo. */
async function consumirCupoAnalisis(uid: string): Promise<number> {
  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.rateLimits).doc(uid);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const r = evaluarLimite(snap.get("analizarAlertas"), Date.now(), LIMITE_ANALISIS);
    if (!r.permitido) return r.reintentarEnMs;
    tx.set(ref, { analizarAlertas: r.siguiente }, { merge: true });
    return 0;
  });
}

export async function analizarMovimientos(): Promise<ResultadoAlerta> {
  const { uid } = await requerirSesion(RUTA_ALERTAS);
  const espera = await consumirCupoAnalisis(uid);
  if (espera > 0) return { ok: false, mensaje: mensajeEspera(espera) };

  const ahora = Date.now();
  const hoy = hoySantiago(new Date(ahora));
  // Índice compuesto: bankMovements (ownerUid ASC, fecha DESC).
  const snap = await firestoreAdmin()
    .collection(COLLECTIONS.bankMovements)
    .where("ownerUid", "==", uid)
    .where("fecha", ">=", sumarDias(hoy, -DIAS_HISTORIA))
    .orderBy("fecha", "desc")
    .limit(LIMITE_MOVIMIENTOS)
    .get();
  const movimientos = [];
  for (const d of snap.docs) {
    const r = BankMovementSchema.safeParse({ ...d.data(), id: d.id });
    if (r.success && r.data.ownerUid === uid) movimientos.push(r.data);
  }

  const evidencias = detectarComprasSospechosas(movimientos, { hoy });

  let nuevas = 0;
  let sobreTope = 0;
  for (const e of evidencias) {
    const r = await crearAlertaConRetencion(uid, e);
    if (r !== "duplicada") nuevas++;
    if (r === "creada_sobre_tope") sobreTope++;
  }

  if (nuevas > 0) refresh();
  if (evidencias.length === 0) return { ok: true, mensaje: "Revisamos tus movimientos: no encontramos compras fuera de lo habitual." };
  if (nuevas === 0) return { ok: true, mensaje: "Revisamos tus movimientos: no hay compras raras nuevas desde la última revisión." };
  const encontradas = nuevas === 1 ? "Encontramos 1 compra que parece rara. Revísala abajo" : `Encontramos ${nuevas} compras que parecen raras. Revísalas abajo`;
  if (sobreTope > 0) {
    return {
      ok: true,
      mensaje: `${encontradas}. Tienes más de ${MAX_MANDATOS} mandatos vigentes, así que no pudimos pausarlos uno por uno, pero kuadrAI no preparará pagos ni cobros hasta que respondas. Te recomendamos revocar los mandatos que no uses.`,
    };
  }
  return { ok: true, mensaje: `${encontradas}: tus agentes quedan en pausa hasta que respondas.` };
}

type ResultadoCreacion = "creada" | "creada_sobre_tope" | "duplicada";

/**
 * Crea la alerta con retención activa, suspende TODOS los mandatos vigentes y
 * audita, en una transacción. Si hay más de 100 mandatos vigentes no suspende
 * ninguno (nunca una suspensión parcial), pero crea igual la alerta con
 * `retencion.activa` y `mandatosSuspendidos: []`: `hayRetencionActiva*`
 * bloquea pagos y cobros (falla cerrado).
 */
async function crearAlertaConRetencion(uid: string, e: EvidenciaCompra): Promise<ResultadoCreacion> {
  const db = firestoreAdmin();
  const id = idAlertaCompra(uid, e.movimientoId);
  const ref = alertas().doc(id);
  try {
    return await db.runTransaction(async (tx): Promise<ResultadoCreacion> => {
      // Lecturas primero.
      const existente = await tx.get(ref);
      if (existente.exists) return "duplicada";
      // MAX + 1 para detectar que hay más de los que caben.
      const vigentesSnap = await tx.get(mandatos().where("ownerUid", "==", uid).where("estado", "==", "vigente").limit(MAX_MANDATOS + 1));
      const cabeza = await leerCabeza(tx, uid);

      const sobreTope = vigentesSnap.size > MAX_MANDATOS;
      // Se suspenden todos los documentos vigentes del dueño, también los que no validen el esquema.
      const docsVigentes = sobreTope ? [] : vigentesSnap.docs.filter((d) => d.get("ownerUid") === uid && d.get("estado") === "vigente");
      const vigentes = docsVigentes.map((d) => d.id);
      const invalidos = new Set(docsVigentes.filter((d) => !MandateSchema.safeParse({ ...d.data(), id: d.id }).success).map((d) => d.id));
      const ahora = Date.now();
      const severidad = severidadDe(e);
      const alerta: Alert = AlertSchema.parse({
        id,
        ownerUid: uid,
        creadoEn: ahora,
        actualizadoEn: ahora,
        tipo: "compra_sospechosa",
        severidad,
        estado: "abierta",
        resumen: resumenAlerta(e),
        evidencia: e,
        retencion: { activa: true, desde: ahora, alcance: [...ALCANCE_RETENCION_COMPRA], mandatosSuspendidos: vigentes },
      } satisfies Alert);

      tx.create(ref, alerta);
      for (const mid of vigentes) tx.update(mandatos().doc(mid), { estado: "suspendido", actualizadoEn: ahora });
      auditar(tx, cabeza, [
        {
          ownerUid: uid,
          actor: actorUsuario(uid),
          accion: "riesgo.alerta_crear",
          recurso: { coleccion: COLLECTIONS.alerts, id },
          resultado: "ok",
          motivo:
            `reglas=${e.reglas.join(",")};severidad=${severidad};multiploX100=${e.multiploX100};mesesHistoria=${e.mesesHistoria};mandatosSuspendidos=${vigentes.length}` +
            (sobreTope ? `;mandatos_sobre_tope=${MAX_MANDATOS}` : ""),
        },
        ...vigentes.map(
          (mid): EntradaAuditoria => ({
            ownerUid: uid,
            actor: actorRiesgo,
            accion: "mandato.suspender",
            recurso: { coleccion: COLLECTIONS.mandates, id: mid },
            resultado: "ok",
            motivo: invalidos.has(mid) ? `alerta=${id};mandato_invalido=1` : `alerta=${id}`,
            mandateId: mid,
          }),
        ),
      ]);
      return sobreTope ? "creada_sobre_tope" : "creada";
    });
  } catch (err) {
    // Carrera con otro análisis: la alerta ya fue creada (create sobre existente).
    if ((err as { code?: number }).code === 6) return "duplicada";
    throw err;
  }
}

// ---------------------------------------------------------------- Cerrar una retención

interface PlanCierre {
  reactivar: string[];
  expirar: string[];
  /** Mandatos suspendidos que no validan el esquema: no se reactivan (se auditan). */
  invalidosQuedan: string[];
  /** Otras alertas activas cuya lista cambia: reciben los mandatos aún suspendidos de esta y se podan. */
  transferencias: Array<{ alerta: Alert; lista: string[]; agregados: number; podados: number }>;
  retenidoPorOtra: boolean;
}

/**
 * Lee (dentro de la transacción, antes de escribir) cómo cerrar la retención
 * de `alerta`:
 * - mandatos de su lista que sigan `suspendido` y vencidos → `expirado`;
 * - si NO queda otra alerta activa: los suspendidos no vencidos → `vigente`
 *   (los que no validan el esquema quedan suspendidos y se auditan);
 * - si queda otra alerta activa: los aún suspendidos se agregan a la lista de
 *   cada otra alerta activa (unión), podando de esas listas los ids que ya no
 *   estén `suspendido`. Si alguna lista superaría el tope, devuelve `null`:
 *   falla cerrado y no se cierra nada.
 */
async function planearCierre(tx: Transaction, uid: string, alerta: Alert, hoy: string): Promise<PlanCierre | null> {
  const activasSnap = await tx.get(consultaRetencionesActivas(uid));
  const otras: Alert[] = [];
  for (const d of activasSnap.docs) {
    if (d.id === alerta.id) continue;
    const a = AlertSchema.safeParse({ ...d.data(), id: d.id });
    if (a.success && a.data.ownerUid === uid && a.data.retencion.activa) otras.push(a.data);
    // Una alerta activa ilegible igual retiene: falla cerrado.
    else if (d.get("ownerUid") === uid) return null;
  }

  // Una sola lectura de todos los mandatos involucrados (esta alerta y las otras activas).
  const ids = [...new Set([...alerta.retencion.mandatosSuspendidos, ...otras.flatMap((o) => o.retencion.mandatosSuspendidos)])];
  const snaps = ids.length > 0 ? await tx.getAll(...ids.map((mid) => mandatos().doc(mid))) : [];
  const porId = new Map(snaps.map((s) => [s.id, s]));
  const sigueSuspendido = (mid: string) => {
    const s = porId.get(mid);
    return !!s && s.exists && s.get("ownerUid") === uid && s.get("estado") === "suspendido";
  };

  const validos: string[] = [];
  const invalidos: string[] = [];
  const expirar: string[] = [];
  for (const mid of alerta.retencion.mandatosSuspendidos) {
    if (!sigueSuspendido(mid)) continue;
    const s = porId.get(mid)!;
    const m = MandateSchema.safeParse({ ...s.data(), id: s.id });
    if (!m.success) invalidos.push(mid);
    else if (m.data.vigenteHasta < hoy) expirar.push(mid);
    else validos.push(mid);
  }

  if (otras.length === 0) return { reactivar: validos, expirar, invalidosQuedan: invalidos, transferencias: [], retenidoPorOtra: false };

  const transferencias: PlanCierre["transferencias"] = [];
  for (const otra of otras) {
    const previa = otra.retencion.mandatosSuspendidos;
    const podada = previa.filter(sigueSuspendido);
    const union = [...new Set([...podada, ...validos, ...invalidos])];
    if (union.length > MAX_MANDATOS) return null;
    const agregados = union.filter((mid) => !previa.includes(mid)).length;
    const podados = previa.length - podada.length;
    if (agregados > 0 || podados > 0) transferencias.push({ alerta: otra, lista: union, agregados, podados });
  }
  return { reactivar: [], expirar, invalidosQuedan: [], transferencias, retenidoPorOtra: true };
}

function escribirCierre(tx: Transaction, uid: string, alertId: string, plan: PlanCierre, ahora: number): EntradaAuditoria[] {
  const eventos: EntradaAuditoria[] = [];
  for (const mid of plan.reactivar) {
    tx.update(mandatos().doc(mid), { estado: "vigente", actualizadoEn: ahora });
    eventos.push({ ownerUid: uid, actor: actorRiesgo, accion: "mandato.reactivar", recurso: { coleccion: COLLECTIONS.mandates, id: mid }, resultado: "ok", motivo: `alerta=${alertId}`, mandateId: mid });
  }
  for (const mid of plan.expirar) {
    tx.update(mandatos().doc(mid), { estado: "expirado", actualizadoEn: ahora });
    eventos.push({ ownerUid: uid, actor: actorRiesgo, accion: "mandato.expirar", recurso: { coleccion: COLLECTIONS.mandates, id: mid }, resultado: "ok", motivo: `alerta=${alertId};vencido`, mandateId: mid });
  }
  for (const mid of plan.invalidosQuedan) {
    eventos.push({ ownerUid: uid, actor: actorRiesgo, accion: "mandato.queda_suspendido", recurso: { coleccion: COLLECTIONS.mandates, id: mid }, resultado: "bloqueado", motivo: `alerta=${alertId};mandato_invalido=1`, mandateId: mid });
  }
  for (const t of plan.transferencias) {
    const nueva = AlertSchema.parse({ ...t.alerta, actualizadoEn: ahora, retencion: { ...t.alerta.retencion, mandatosSuspendidos: t.lista } } satisfies Alert);
    tx.set(alertas().doc(t.alerta.id), nueva);
    eventos.push({ ownerUid: uid, actor: actorRiesgo, accion: "riesgo.retencion_transferir", recurso: { coleccion: COLLECTIONS.alerts, id: t.alerta.id }, resultado: "ok", motivo: `desde=${alertId};mandatos=${t.agregados};podados=${t.podados}` });
  }
  return eventos;
}

const motivoCierre = (p: PlanCierre) =>
  `reactivados=${p.reactivar.length};expirados=${p.expirar.length};transferidos=${p.transferencias.reduce((a, t) => a + t.agregados, 0)};retenidoPorOtraAlerta=${p.retenidoPorOtra ? 1 : 0}`;

type LecturaAlerta = { ok: true; alerta: Alert } | { ok: false };

async function leerAlertaPropia(tx: Transaction, uid: string, alertId: string): Promise<LecturaAlerta> {
  const snap = await tx.get(alertas().doc(alertId));
  const a = AlertSchema.safeParse({ ...snap.data(), id: snap.id });
  // Mismo resultado si no existe o es de otra persona.
  if (!snap.exists || !a.success || a.data.ownerUid !== uid) return { ok: false };
  return { ok: true, alerta: a.data };
}

const NO_ENCONTRADA: ResultadoAlerta = { ok: false, mensaje: "No encontramos esa alerta." };
/** Tipos que tienen su propia Server Action: `responderAlerta` los trata como inexistentes. */
const TIPOS_CON_ACCION_PROPIA: ReadonlySet<Alert["tipo"]> = new Set<Alert["tipo"]>(["whatsapp_sospechoso", "posible_pago_doble"]);
const NO_SE_PUDO_CERRAR: ResultadoAlerta = {
  ok: false,
  mensaje: "No pudimos levantar la retención y tus agentes siguen en pausa. Intenta de nuevo; si tienes muchos mandatos en pausa, revoca los que no uses.",
};

// ---------------------------------------------------------------- Responder y levantar

export async function responderAlerta(entrada: unknown): Promise<ResultadoAlerta> {
  const { uid } = await requerirSesion(RUTA_ALERTAS);
  const r = ResponderAlertaSchema.safeParse(entrada);
  if (!r.success) return NO_ENCONTRADA;
  const { alertId, respuesta } = r.data;

  const resultado = await firestoreAdmin().runTransaction(async (tx): Promise<ResultadoAlerta> => {
    const lectura = await leerAlertaPropia(tx, uid, alertId);
    // Las alertas con acción propia (`revisarAlertaPagoDoble`, `revisarAlertaWhatsApp`) no se responden aquí.
    if (!lectura.ok || TIPOS_CON_ACCION_PROPIA.has(lectura.alerta.tipo)) return NO_ENCONTRADA;
    const alerta = lectura.alerta;
    if (alerta.estado !== "abierta") return { ok: false, mensaje: "Ya respondiste esta alerta." };
    const ahora = Date.now();

    if (respuesta === "no_lo_reconozco") {
      const cabeza = await leerCabeza(tx, uid);
      tx.set(alertas().doc(alertId), AlertSchema.parse({ ...alerta, actualizadoEn: ahora, estado: "no_reconocida" } satisfies Alert));
      auditar(tx, cabeza, [
        { ownerUid: uid, actor: actorUsuario(uid), accion: "riesgo.alerta_responder", recurso: { coleccion: COLLECTIONS.alerts, id: alertId }, resultado: "ok", motivo: "respuesta=no_lo_reconozco;retencion=activa" },
      ]);
      return { ok: true, mensaje: "Entendido. Tus agentes siguen en pausa. Bloquea tu tarjeta o cuenta con tu banco cuanto antes." };
    }

    const plan = await planearCierre(tx, uid, alerta, hoySantiago(new Date(ahora)));
    if (!plan) return NO_SE_PUDO_CERRAR;
    const cabeza = await leerCabeza(tx, uid);
    tx.set(
      alertas().doc(alertId),
      AlertSchema.parse({
        ...alerta,
        actualizadoEn: ahora,
        estado: "confirmada_por_usuario",
        resueltaEn: ahora,
        retencion: { ...alerta.retencion, activa: false, hasta: ahora },
      } satisfies Alert),
    );
    const eventos = escribirCierre(tx, uid, alertId, plan, ahora);
    auditar(tx, cabeza, [
      { ownerUid: uid, actor: actorUsuario(uid), accion: "riesgo.alerta_responder", recurso: { coleccion: COLLECTIONS.alerts, id: alertId }, resultado: "ok", motivo: `respuesta=fui_yo;${motivoCierre(plan)}` },
      ...eventos,
    ]);
    return plan.retenidoPorOtra
      ? { ok: true, mensaje: "Gracias por confirmar. Tus agentes siguen en pausa porque tienes otra alerta pendiente." }
      : { ok: true, mensaje: "Gracias por confirmar. Levantamos la retención y tus agentes vuelven a funcionar." };
  });

  if (resultado.ok) refresh();
  return resultado;
}

/**
 * Levanta la retención de una alerta "No la reconozco" cuando la persona
 * confirma que ya habló con su banco (bloqueo de tarjeta o cuenta). La alerta
 * sigue como `no_reconocida`; los mandatos se cierran con las mismas reglas
 * que "Fui yo".
 */
export async function levantarRetencion(entrada: unknown): Promise<ResultadoAlerta> {
  const { uid } = await requerirSesion(RUTA_ALERTAS);
  const r = LevantarRetencionSchema.safeParse(entrada);
  if (!r.success) return { ok: false, mensaje: "Confirma que ya hablaste con tu banco para levantar la retención." };
  const { alertId } = r.data;

  const resultado = await firestoreAdmin().runTransaction(async (tx): Promise<ResultadoAlerta> => {
    const lectura = await leerAlertaPropia(tx, uid, alertId);
    if (!lectura.ok) return NO_ENCONTRADA;
    const alerta = lectura.alerta;
    if (alerta.estado !== "no_reconocida" || !alerta.retencion.activa) {
      return { ok: false, mensaje: "Esta alerta no tiene una retención que puedas levantar desde aquí." };
    }

    const ahora = Date.now();
    const plan = await planearCierre(tx, uid, alerta, hoySantiago(new Date(ahora)));
    if (!plan) return NO_SE_PUDO_CERRAR;
    const cabeza = await leerCabeza(tx, uid);
    tx.set(
      alertas().doc(alertId),
      AlertSchema.parse({ ...alerta, actualizadoEn: ahora, resueltaEn: ahora, retencion: { ...alerta.retencion, activa: false, hasta: ahora } } satisfies Alert),
    );
    const eventos = escribirCierre(tx, uid, alertId, plan, ahora);
    auditar(tx, cabeza, [
      { ownerUid: uid, actor: actorUsuario(uid), accion: "riesgo.retencion_levantar", recurso: { coleccion: COLLECTIONS.alerts, id: alertId }, resultado: "ok", motivo: `confirmoContactoConBanco=1;${motivoCierre(plan)}` },
      ...eventos,
    ]);
    return plan.retenidoPorOtra
      ? { ok: true, mensaje: "Retención levantada para esta compra. Tus agentes siguen en pausa por otra alerta pendiente." }
      : { ok: true, mensaje: "Retención levantada. Tus agentes vuelven a funcionar." };
  });

  if (resultado.ok) refresh();
  return resultado;
}

// ---------------------------------------------------------------- Posible pago doble (T-44c)

/**
 * Marca revisada (`confirmada_por_usuario`) o descarta (`descartada`) una alerta
 * de posible pago doble. No tiene retención ni mandatos que cerrar, y no hace
 * nada sobre la plata: el reembolso queda solo propuesto. Mismo resultado si la
 * alerta no existe, es de otra persona o es de otro tipo.
 */
export async function revisarAlertaPagoDoble(entrada: unknown): Promise<ResultadoAlerta> {
  const { uid } = await requerirSesion(RUTA_ALERTAS);
  const r = RevisarAlertaPagoDobleSchema.safeParse(entrada);
  if (!r.success) return NO_ENCONTRADA;
  const { alertId, decision } = r.data;

  const resultado = await firestoreAdmin().runTransaction(async (tx): Promise<ResultadoAlerta> => {
    const lectura = await leerAlertaPropia(tx, uid, alertId);
    if (!lectura.ok || lectura.alerta.tipo !== "posible_pago_doble") return NO_ENCONTRADA;
    const alerta = lectura.alerta;
    if (alerta.estado !== "abierta") return { ok: false, mensaje: "Ya revisaste esta alerta." };
    const ahora = Date.now();
    const cabeza = await leerCabeza(tx, uid);
    tx.set(
      alertas().doc(alertId),
      AlertSchema.parse({
        ...alerta,
        actualizadoEn: ahora,
        estado: decision === "revisada" ? "confirmada_por_usuario" : "descartada",
        resueltaEn: ahora,
      } satisfies Alert),
    );
    auditar(tx, cabeza, [
      {
        ownerUid: uid,
        actor: actorUsuario(uid),
        accion: "riesgo.alerta_pago_doble",
        recurso: { coleccion: COLLECTIONS.alerts, id: alertId },
        resultado: "ok",
        motivo: `decision=${decision};reembolso=propuesto`,
      },
    ]);
    return decision === "revisada"
      ? { ok: true, mensaje: "Listo, marcamos la alerta como revisada. Si corresponde, pide el reembolso del pago repetido: kuadrAI no lo hace por ti." }
      : { ok: true, mensaje: "Listo, descartamos la alerta." };
  });

  if (resultado.ok) refresh();
  return resultado;
}
