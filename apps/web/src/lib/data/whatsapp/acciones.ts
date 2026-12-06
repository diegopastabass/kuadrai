"use server";
/**
 * Server Actions del canal WhatsApp simulado (T-45). Contrato en `./tipos.ts` y
 * guía de interfaz en docs/whatsapp-frontend.md.
 *
 * Vinculación (con sesión):
 * - `iniciarVinculacion(telefono)`: 3 códigos por hora (`rateLimits/{uid}.waVincular`),
 *   código de 6 dígitos guardado como HMAC, TTL de 10 minutos, máximo 5 intentos.
 *   El código sale POR EL CANAL (mock): en la demo aparece en el chat simulado.
 * - `confirmarVinculacion(codigo)`: deja `waVinculos/{telefonoIndex}` (uid ↔ número).
 *   Un número tiene un solo dueño y una persona, un solo número.
 * - `desvincular()`.
 * El teléfono va sellado y con blind index `tel:v1:`; nunca en claro en Firestore,
 * logs ni auditoría.
 *
 * Simulador (solo emulador): `simularMensajeEntrante` arma un webhook con la forma
 * de Meta, lo firma con el secreto de demo y lo pasa por el MISMO handler que
 * el route `POST /api/whatsapp/webhook`. `listarConversacionDemo` lee el chat.
 *
 * Alertas: `revisarAlertaWhatsApp` marca revisada o descarta una alerta
 * `whatsapp_sospechoso` (solo cambia su estado; no toca plata ni cuentas).
 */
import { randomInt, randomUUID } from "node:crypto";
import { refresh } from "next/cache";
import { z } from "zod";
import { aadPara, firmasIguales, hmacHex } from "@kuadrai/crypto";
import { construirPayloadEntranteMeta } from "@kuadrai/integrations/whatsapp";
import { AlertSchema, COLLECTIONS, WaVinculacionSchema, WaVinculoSchema, type Alert, type WaVinculacion, type WaVinculo } from "@kuadrai/shared";
import { leerCabeza, registrarEnTransaccion } from "@/lib/audit/registrar";
import { requerirSesion } from "@/lib/auth/session";
import { obtenerSealer, pepperBlindIndex, pepperTokens } from "@/lib/crypto/sealer";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { evaluarLimite, type ReglaLimite } from "../documentos/limite";
import { parsearBotonVenta } from "./botones";
import { canalMock, obtenerCanal } from "./canal";
import { estadoVinculacionDe, mensajesDe, telefonoVinculado, vinculoDe } from "./conversacion";
import { TIPO_ALERTA_WHATSAPP } from "./procesar";
import { digitosDeSellado, enmascararTelefono, indiceTelefono, normalizarCelularChile, telefonoParaSellar } from "./telefono";
import {
  LARGO_MAXIMO_MENSAJE_SIMULADO,
  MAX_CODIGOS_POR_HORA,
  MAX_INTENTOS_CODIGO,
  MENSAJES_WA,
  MINUTOS_VIGENCIA_CODIGO,
  type CodigoErrorWa,
  type ResultadoConversacion,
  type ResultadoEstadoVinculacion,
  type ResultadoIniciarVinculacion,
  type ResultadoWa,
} from "./tipos";

const RUTA_WHATSAPP = "/whatsapp";
const RUTA_ALERTAS = "/alertas";
const VIGENCIA_CODIGO_MS = MINUTOS_VIGENCIA_CODIGO * 60_000;
const LIMITE_CODIGOS: ReglaLimite = { max: MAX_CODIGOS_POR_HORA, ventanaMs: 3_600_000 };
const RECURSO_VINCULO = { coleccion: COLLECTIONS.waVinculos, id: "vinculo" };
const CONTACTO_DEMO = "kuadrAI";

const error = (codigo: CodigoErrorWa) => ({ ok: false as const, codigo, mensaje: MENSAJES_WA[codigo] });
const actorUsuario = (uid: string) => ({ tipo: "usuario" as const, id: uid });
const hashCodigo = (uid: string, codigo: string) => hmacHex(pepperTokens(), `wa-vinculo:v1:${uid}:${codigo}`);

// ---------------------------------------------------------------- Vinculación

/** Pide un código de 6 dígitos para vincular `telefono` (celular chileno). El código llega por el canal. */
export async function iniciarVinculacion(telefono: unknown): Promise<ResultadoIniciarVinculacion> {
  const { uid } = await requerirSesion(RUTA_WHATSAPP);
  const digitos = normalizarCelularChile(telefono);
  if (!digitos) return error("telefono_invalido");

  let canal;
  try {
    canal = obtenerCanal();
  } catch {
    return error("canal_no_disponible");
  }

  const db = firestoreAdmin();
  const indice = indiceTelefono(digitos, pepperBlindIndex());
  const refPendiente = db.collection(COLLECTIONS.waVinculaciones).doc(uid);
  const refLimite = db.collection(COLLECTIONS.rateLimits).doc(uid);
  const ahora = Date.now();
  const codigo = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const telefonoSealed = await obtenerSealer().seal(telefonoParaSellar(digitos), aadPara(uid, `${COLLECTIONS.waVinculaciones}/${uid}`));
  const pendiente: WaVinculacion = WaVinculacionSchema.parse({
    id: uid,
    ownerUid: uid,
    creadoEn: ahora,
    actualizadoEn: ahora,
    telefonoIndex: indice,
    telefonoSealed,
    codigoHash: hashCodigo(uid, codigo),
    expiraEn: ahora + VIGENCIA_CODIGO_MS,
    intentos: 0,
  } satisfies WaVinculacion);

  const r = await db.runTransaction(async (tx): Promise<CodigoErrorWa | null> => {
    const limite = evaluarLimite((await tx.get(refLimite)).get("waVincular"), ahora, LIMITE_CODIGOS);
    const vinculo = await tx.get(db.collection(COLLECTIONS.waVinculos).doc(indice));
    const otrosPendientes = await tx.get(db.collection(COLLECTIONS.waVinculaciones).where("telefonoIndex", "==", indice).limit(5));
    const cabeza = await leerCabeza(tx, uid);
    const rechazar = (codigoError: CodigoErrorWa): CodigoErrorWa => {
      registrarEnTransaccion(tx, { ownerUid: uid, actor: actorUsuario(uid), accion: "whatsapp.vinculacion_iniciar", recurso: RECURSO_VINCULO, resultado: "rechazado", motivo: codigoError }, cabeza);
      return codigoError;
    };
    if (!limite.permitido) return rechazar("limite");
    // Un número tiene un solo dueño. Mismo mensaje genérico si es de otro o si otra persona lo está vinculando.
    const duenoActual = vinculo.get("ownerUid");
    if (vinculo.exists && duenoActual !== uid) return rechazar("no_disponible");
    const ocupado = otrosPendientes.docs.some((d) => d.get("ownerUid") !== uid && Number(d.get("expiraEn")) > ahora);
    if (ocupado) return rechazar("no_disponible");
    tx.set(refLimite, { waVincular: limite.siguiente }, { merge: true });
    tx.set(refPendiente, pendiente);
    registrarEnTransaccion(tx, { ownerUid: uid, actor: actorUsuario(uid), accion: "whatsapp.vinculacion_iniciar", recurso: RECURSO_VINCULO, resultado: "ok", motivo: "codigo_enviado" }, cabeza);
    return null;
  });
  if (r) return error(r);

  try {
    await canal.enviarTexto(
      digitos,
      `Tu código de kuadrAI es ${codigo}. Vence en ${MINUTOS_VIGENCIA_CODIGO} minutos. No lo compartas: kuadrAI nunca te lo pedirá por teléfono ni por chat.`,
      { idempotencia: `vinc:${uid}:${ahora}` },
    );
  } catch {
    await refPendiente.delete().catch(() => undefined);
    return error("canal_no_disponible");
  }
  return {
    ok: true,
    mensaje: `Te enviamos un código por WhatsApp. Vence en ${MINUTOS_VIGENCIA_CODIGO} minutos.`,
    expiraEn: pendiente.expiraEn,
    telefonoEnmascarado: enmascararTelefono(digitos),
  };
}

const CodigoSchema = z.string().trim().regex(/^\d{6}$/);

/** Confirma el código y deja el número vinculado a la cuenta. */
export async function confirmarVinculacion(codigo: unknown): Promise<ResultadoWa> {
  const { uid } = await requerirSesion(RUTA_WHATSAPP);
  const c = CodigoSchema.safeParse(codigo);
  if (!c.success) return error("codigo_incorrecto");

  const db = firestoreAdmin();
  const refPendiente = db.collection(COLLECTIONS.waVinculaciones).doc(uid);
  const previo = await refPendiente.get();
  const p0 = previo.exists ? WaVinculacionSchema.safeParse({ ...previo.data(), id: previo.id }) : null;
  if (!p0?.success || p0.data.ownerUid !== uid) return error("sin_vinculacion");

  // Sellado para la ruta definitiva ANTES de la transacción (es asíncrono y no lee Firestore).
  const indice = p0.data.telefonoIndex;
  let telefonoSealed;
  try {
    const plano = await obtenerSealer().open(p0.data.telefonoSealed, aadPara(uid, `${COLLECTIONS.waVinculaciones}/${uid}`));
    telefonoSealed = await obtenerSealer().seal(telefonoParaSellar(digitosDeSellado(plano)), aadPara(uid, `${COLLECTIONS.waVinculos}/${indice}`));
  } catch {
    return error("error");
  }
  const refVinculo = db.collection(COLLECTIONS.waVinculos).doc(indice);
  const hashIngresado = hashCodigo(uid, c.data);

  const r = await db.runTransaction(async (tx): Promise<CodigoErrorWa | null> => {
    const snap = await tx.get(refPendiente);
    const vinculo = await tx.get(refVinculo);
    const propios = await tx.get(db.collection(COLLECTIONS.waVinculos).where("ownerUid", "==", uid).limit(5));
    const cabeza = await leerCabeza(tx, uid);
    const auditar = (resultado: "ok" | "rechazado", motivo: string) =>
      registrarEnTransaccion(tx, { ownerUid: uid, actor: actorUsuario(uid), accion: "whatsapp.vincular", recurso: RECURSO_VINCULO, resultado, motivo }, cabeza);

    const p = snap.exists ? WaVinculacionSchema.safeParse({ ...snap.data(), id: snap.id }) : null;
    // Si cambió entre la lectura previa y la transacción (otro código pedido), se pide de nuevo.
    if (!p?.success || p.data.ownerUid !== uid || p.data.telefonoIndex !== indice) return "sin_vinculacion";
    const ahora = Date.now();
    if (p.data.expiraEn <= ahora) {
      tx.delete(refPendiente);
      auditar("rechazado", "codigo_vencido");
      return "codigo_vencido";
    }
    if (p.data.intentos >= MAX_INTENTOS_CODIGO) {
      tx.delete(refPendiente);
      auditar("rechazado", "demasiados_intentos");
      return "demasiados_intentos";
    }
    if (!firmasIguales(hashIngresado, p.data.codigoHash)) {
      const intentos = p.data.intentos + 1;
      if (intentos >= MAX_INTENTOS_CODIGO) tx.delete(refPendiente);
      else tx.update(refPendiente, { intentos, actualizadoEn: ahora });
      auditar("rechazado", intentos >= MAX_INTENTOS_CODIGO ? "demasiados_intentos" : "codigo_incorrecto");
      return intentos >= MAX_INTENTOS_CODIGO ? "demasiados_intentos" : "codigo_incorrecto";
    }
    if (vinculo.exists && vinculo.get("ownerUid") !== uid) {
      tx.delete(refPendiente);
      auditar("rechazado", "no_disponible");
      return "no_disponible";
    }
    // Una persona, un número: se reemplaza el anterior.
    for (const d of propios.docs) if (d.id !== indice) tx.delete(d.ref);
    tx.set(
      refVinculo,
      WaVinculoSchema.parse({
        id: indice,
        ownerUid: uid,
        creadoEn: ahora,
        actualizadoEn: ahora,
        telefonoIndex: indice,
        telefonoSealed,
        estado: "activo",
        vinculadoEn: ahora,
      } satisfies WaVinculo),
    );
    tx.delete(refPendiente);
    auditar("ok", propios.docs.some((d) => d.id !== indice) ? "vinculado_reemplazo" : "vinculado");
    return null;
  });
  if (r) return error(r);
  refresh();
  return { ok: true, mensaje: "Listo, tu WhatsApp quedó vinculado a kuadrAI." };
}

/** Quita el número vinculado (y cualquier vinculación pendiente). */
export async function desvincular(): Promise<ResultadoWa> {
  const { uid } = await requerirSesion(RUTA_WHATSAPP);
  const db = firestoreAdmin();
  const refPendiente = db.collection(COLLECTIONS.waVinculaciones).doc(uid);
  const n = await db.runTransaction(async (tx) => {
    const propios = await tx.get(db.collection(COLLECTIONS.waVinculos).where("ownerUid", "==", uid).limit(5));
    const pendiente = await tx.get(refPendiente);
    const cabeza = await leerCabeza(tx, uid);
    for (const d of propios.docs) tx.delete(d.ref);
    if (pendiente.exists) tx.delete(refPendiente);
    registrarEnTransaccion(
      tx,
      { ownerUid: uid, actor: actorUsuario(uid), accion: "whatsapp.desvincular", recurso: RECURSO_VINCULO, resultado: "ok", motivo: `vinculos=${propios.docs.length}` },
      cabeza,
    );
    return propios.docs.length;
  });
  refresh();
  return { ok: true, mensaje: n > 0 ? "Desvinculamos tu WhatsApp. Ya no recibiremos mensajes de ese número." : "No tenías un WhatsApp vinculado." };
}

export async function estadoVinculacion(): Promise<ResultadoEstadoVinculacion> {
  const { uid } = await requerirSesion(RUTA_WHATSAPP);
  try {
    return { ok: true, vinculacion: await estadoVinculacionDe(uid) };
  } catch {
    return error("error");
  }
}

// ---------------------------------------------------------------- Simulador (solo emulador)

const EntradaSimuladorSchema = z.union([
  z.strictObject({ texto: z.string().trim().min(1).max(LARGO_MAXIMO_MENSAJE_SIMULADO) }),
  z.strictObject({ botonId: z.string().min(1).max(256) }),
]);

async function conversacion(uid: string): Promise<ResultadoConversacion> {
  try {
    const [vinculacion, mensajes] = await Promise.all([estadoVinculacionDe(uid), mensajesDe(uid)]);
    return { ok: true, conversacion: { vinculacion, mensajes, contacto: CONTACTO_DEMO } };
  } catch {
    return error("error");
  }
}

/** Chat simulado del usuario (entrantes y salientes). Solo en el emulador. */
export async function listarConversacionDemo(): Promise<ResultadoConversacion> {
  const { uid } = await requerirSesion(RUTA_WHATSAPP);
  if (!canalMockSeguro()) return error("solo_demo");
  return conversacion(uid);
}

function canalMockSeguro() {
  try {
    return canalMock();
  } catch {
    return null;
  }
}

/**
 * Simula que la persona escribe (o toca un botón) desde su WhatsApp vinculado.
 * Arma el payload con forma de Meta, lo firma con el secreto de demo y lo pasa
 * por el mismo handler del webhook. Devuelve la conversación actualizada.
 */
export async function simularMensajeEntrante(entrada: unknown): Promise<ResultadoConversacion> {
  const { uid } = await requerirSesion(RUTA_WHATSAPP);
  const canal = canalMockSeguro();
  if (!canal) return error("solo_demo");
  const e = EntradaSimuladorSchema.safeParse(entrada);
  if (!e.success) return error("entrada_invalida");
  const v = await vinculoDe(uid);
  if (!v) return error("no_vinculado");

  let desde: string;
  try {
    desde = await telefonoVinculado(v);
  } catch {
    return error("error");
  }
  const datos = e.data;
  const boton =
    "botonId" in datos
      ? { id: datos.botonId, titulo: parsearBotonVenta(datos.botonId)?.accion === "cancelar" ? "Cancelar" : parsearBotonVenta(datos.botonId) ? "Confirmar" : "Botón" }
      : undefined;
  const cuerpo = JSON.stringify(
    construirPayloadEntranteMeta({
      phoneNumberId: canal.phoneNumberId,
      desde,
      wamid: `wamid.demo-${randomUUID()}`,
      ts: Date.now(),
      ...(boton ? { boton } : { texto: "texto" in datos ? datos.texto : "" }),
    }),
  );
  // Import diferido: el handler arrastra cobros y alertas, que el resto de estas acciones no necesita.
  const { manejarWebhookWhatsApp } = await import("./webhook");
  try {
    await manejarWebhookWhatsApp(canal, cuerpo, canal.firmar(cuerpo));
  } catch {
    return error("error");
  }
  return conversacion(uid);
}

// ---------------------------------------------------------------- Alertas de WhatsApp

const RevisarAlertaSchema = z.strictObject({
  alertId: z.string().regex(/^wa-[0-9a-f]{40}$/),
  decision: z.enum(["revisada", "descartada"]),
});

/** Marca revisada o descarta una alerta `whatsapp_sospechoso`. Solo cambia el estado de la alerta. */
export async function revisarAlertaWhatsApp(entrada: unknown): Promise<ResultadoWa> {
  const { uid } = await requerirSesion(RUTA_ALERTAS);
  const r = RevisarAlertaSchema.safeParse(entrada);
  if (!r.success) return error("no_encontrada");
  const { alertId, decision } = r.data;
  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.alerts).doc(alertId);
  const resultado = await db.runTransaction(async (tx): Promise<ResultadoWa> => {
    const snap = await tx.get(ref);
    const a = snap.exists ? AlertSchema.safeParse({ ...snap.data(), id: snap.id }) : null;
    if (!a?.success || a.data.ownerUid !== uid || a.data.tipo !== TIPO_ALERTA_WHATSAPP) return error("no_encontrada");
    if (a.data.estado !== "abierta") return { ok: false, codigo: "entrada_invalida", mensaje: "Ya revisaste esta alerta." };
    const cabeza = await leerCabeza(tx, uid);
    const ahora = Date.now();
    tx.set(
      ref,
      AlertSchema.parse({
        ...a.data,
        actualizadoEn: ahora,
        estado: decision === "revisada" ? "confirmada_por_usuario" : "descartada",
        resueltaEn: ahora,
      } satisfies Alert),
    );
    registrarEnTransaccion(
      tx,
      { ownerUid: uid, actor: actorUsuario(uid), accion: "whatsapp.alerta_revisar", recurso: { coleccion: COLLECTIONS.alerts, id: alertId }, resultado: "ok", motivo: `decision=${decision}` },
      cabeza,
    );
    return { ok: true, mensaje: decision === "revisada" ? "Listo, marcamos la alerta como revisada." : "Listo, descartamos la alerta." };
  });
  if (resultado.ok) refresh();
  return resultado;
}
