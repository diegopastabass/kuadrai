import "server-only";
/**
 * Procesamiento de un mensaje entrante de WhatsApp YA AUTENTICADO (firma de Meta
 * o del mock verificada por el canal). T-45.
 *
 * El texto es DATO NO CONFIABLE (RF-AGE-07): todo se decide con reglas
 * deterministas y nada se ejecuta por lo que diga el mensaje. Ningún mensaje
 * mueve plata, cambia una cuenta de destino ni aprueba pagos.
 *
 * Orden:
 * 1. Idempotencia por wamid: `tx.create` en `waEventos/{sha256}` (si existe, no se
 *    hace nada). Se crea para TODO mensaje autenticado, también de números no
 *    vinculados, pero solo con el id (hash del wamid), `creadoEn` y el TTL `expiraEn`:
 *    ni teléfono, ni texto, ni dueño.
 * 2. Antigüedad: un `ts` de más de 7 días o más de 5 minutos en el futuro se
 *    descarta sin responder (`fuera_de_ventana`); si el número está vinculado se
 *    audita `whatsapp.mensaje` con `ts_antiguo` o `ts_futuro`.
 * 3. Identidad: blind index `tel:v1:` del número → `waVinculos/{indice}`. Un número
 *    no vinculado recibe una respuesta genérica; no se procesa ni se guarda su
 *    contenido (fuera del `waEventos` del paso 1).
 * 4. Cupo por dueño (20 por minuto) en `rateLimits/{uid}.waMensajes`.
 * 5. Enrutamiento:
 *    - botón → `wa1.c|x.<propuesta>.<token>`: solo "Confirmar" con un token
 *      válido, de un solo uso y vigente crea el cobro, por `crearCobroInterno`
 *      (el mismo núcleo que usa la venta por chat de `/ventas`), reinterpretando
 *      el texto sellado en el servidor;
 *    - señales de estafa → alerta `whatsapp_sospechoso` (sin texto) y advertencia;
 *    - venta (parser determinista de T-40a) → propuesta con botones; nunca un cobro directo;
 *    - lo demás → ayuda.
 *
 * Conversación (`waMensajes`, sellada): el texto entrante se guarda SIEMPRE pasado
 * por `redactarDatosBancarios`. `waPropuestas` guarda el texto completo, sellado,
 * porque se reinterpreta al confirmar.
 *
 * Auditoría solo con códigos: nunca el teléfono, el texto ni montos con contraparte.
 * Logs: solo el nombre del error.
 */
import { createHash } from "node:crypto";
import { aadPara } from "@kuadrai/crypto";
import {
  AlertSchema,
  clp,
  COLLECTIONS,
  formatearClp,
  WaPropuestaSchema,
  WaVinculoSchema,
  type Alert,
  type MensajeEntrante,
  type MessagingChannel,
  type WaPropuesta,
} from "@kuadrai/shared";
import { leerCabeza, registrarAuditoria, registrarEnTransaccion } from "@/lib/audit/registrar";
import { obtenerSealer, pepperBlindIndex, pepperTokens } from "@/lib/crypto/sealer";
import { authAdmin, firestoreAdmin } from "@/lib/firebase/admin";
import { crearCobroInterno } from "../cobros/crear";
import { evaluarLimite, type ReglaLimite } from "../documentos/limite";
import { asuntoVentaChat, interpretarVenta, resumenVentaChat } from "../ventas/parser";
import { hashTokenVenta, idBotonVenta, nuevaPropuesta, parsearBotonVenta, tokenVentaValido } from "./botones";
import { guardarMensajeConversacion } from "./canal";
import { advertenciaWhatsApp, detectarFraudeWhatsApp, redactarDatosBancarios, resumenAlertaWhatsApp, type ResultadoFraude } from "./fraude";
import { indiceTelefono } from "./telefono";
import { MINUTOS_VIGENCIA_PROPUESTA } from "./tipos";

export const ACTOR_WEBHOOK_WA = { tipo: "webhook" as const, id: "whatsapp" };
const DIA_MS = 86_400_000;
const TTL_EVENTO_MS = 30 * DIA_MS;
/** Ventana de antigüedad aceptada para `ts`: hasta 7 días atrás y 5 minutos adelante. */
export const MAX_ANTIGUEDAD_MENSAJE_MS = 7 * DIA_MS;
export const MAX_ADELANTO_MENSAJE_MS = 5 * 60_000;
export const VIGENCIA_PROPUESTA_MS = MINUTOS_VIGENCIA_PROPUESTA * 60_000;
export const LIMITE_MENSAJES_DUENO: ReglaLimite = { max: 20, ventanaMs: 60_000 };
export const TIPO_ALERTA_WHATSAPP = "whatsapp_sospechoso" satisfies Alert["tipo"];

export const RESPUESTA_NO_VINCULADO =
  "Hola. Este número no está vinculado a kuadrAI. Si tienes cuenta, vincúlalo desde la app para usar el chat.";
export const RESPUESTA_AYUDA =
  "Puedo crear un link de cobro de una venta. Escríbela así: “véndele 3 tortas a la Sra. Ana a $12.000 c/u”. Si te llegó un mensaje raro pidiendo plata, reenvíamelo y lo reviso.";
export const RESPUESTA_BOTON_INVALIDO = "Ese botón ya no sirve. Si quieres cobrar la venta, escríbela de nuevo.";
export const RESPUESTA_PROPUESTA_USADA = "Esta propuesta ya se usó. Si quieres otra venta, escríbela de nuevo.";
export const RESPUESTA_PROPUESTA_VENCIDA = "La propuesta venció. Escribe la venta de nuevo y te mando otra.";
export const RESPUESTA_CANCELADA = "Listo, cancelé la venta. No se creó ningún cobro.";
const RESPUESTA_SIN_CORREO = "No pudimos crear el link desde WhatsApp. Créalo desde kuadrAI, en Ventas.";
const RESPUESTA_FALLIDA = "No pudimos crear el link de cobro. Escribe la venta de nuevo en unos minutos.";

export type ResultadoProcesar =
  | "duplicado"
  | "fuera_de_ventana"
  | "no_vinculado"
  | "limite"
  | "fraude"
  | "venta_propuesta"
  | "venta_rechazada"
  | "venta_confirmada"
  | "venta_fallida"
  | "venta_cancelada"
  | "boton_invalido"
  | "propuesta_usada"
  | "propuesta_vencida"
  | "ayuda";

/** Id del evento de idempotencia: sha256 del wamid con dominio propio. */
export function idEventoWa(wamid: string): string {
  return createHash("sha256").update(`wa-evento:v1:${wamid}`).digest("hex");
}

/** Id determinista de la alerta de un mensaje: "wa-" + 40 hex. */
export function idAlertaWhatsApp(ownerUid: string, eventoId: string): string {
  return `wa-${createHash("sha256").update(`wa-alerta\u0000${ownerUid}\u0000${eventoId}`).digest("hex").slice(0, 40)}`;
}

const nombreError = (e: unknown) => (e instanceof Error ? e.name : "desconocido");

/** Envía una respuesta sin romper el procesamiento si el canal falla (log sin datos). */
async function responder(canal: MessagingChannel, destino: string, eventoId: string, texto: string): Promise<void> {
  try {
    await canal.enviarTexto(destino, texto, { idempotencia: `resp:${eventoId}` });
  } catch (e) {
    console.error("whatsapp: no se pudo responder", nombreError(e));
  }
}

/** Marca el wamid como visto. `false` si ya existía (duplicado). */
async function marcarEvento(eventoId: string, ahora: number): Promise<boolean> {
  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.waEventos).doc(eventoId);
  return db.runTransaction(async (tx) => {
    if ((await tx.get(ref)).exists) return false;
    tx.create(ref, { id: eventoId, creadoEn: ahora, expiraEn: ahora + TTL_EVENTO_MS });
    return true;
  });
}

async function consumirCupoDueno(uid: string, ahora: number): Promise<boolean> {
  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.rateLimits).doc(uid);
  return db.runTransaction(async (tx) => {
    const r = evaluarLimite((await tx.get(ref)).get("waMensajes"), ahora, LIMITE_MENSAJES_DUENO);
    if (!r.permitido) return false;
    tx.set(ref, { waMensajes: r.siguiente }, { merge: true });
    return true;
  });
}

async function auditar(uid: string, accion: string, recurso: { coleccion: string; id: string }, resultado: "ok" | "rechazado" | "error", motivo: string) {
  await registrarAuditoria({ ownerUid: uid, actor: ACTOR_WEBHOOK_WA, accion, recurso, resultado, motivo }).catch(() => undefined);
}

function tipoMensaje(m: MensajeEntrante): string {
  if (m.botonId) return "boton";
  if (m.adjunto) return "adjunto";
  return m.texto ? "texto" : "otro";
}

/** Procesa un mensaje autenticado. Nunca lanza por el contenido del mensaje. */
export async function procesarMensajeEntrante(m: MensajeEntrante, canal: MessagingChannel): Promise<ResultadoProcesar> {
  const ahora = Date.now();
  const eventoId = idEventoWa(m.wamid);
  if (!(await marcarEvento(eventoId, ahora))) return "duplicado";

  const db = firestoreAdmin();
  const indice = indiceTelefono(m.desde, pepperBlindIndex());
  const snap = await db.collection(COLLECTIONS.waVinculos).doc(indice).get();
  const vinculo = snap.exists ? WaVinculoSchema.safeParse({ ...snap.data(), id: snap.id }) : null;
  const v = vinculo?.success && vinculo.data.telefonoIndex === indice ? vinculo.data : null;

  // Mensajes viejos (o con reloj adelantado): no se procesan ni se responden.
  const fueraDeVentana = !Number.isFinite(m.ts) || m.ts < ahora - MAX_ANTIGUEDAD_MENSAJE_MS ? "ts_antiguo" : m.ts > ahora + MAX_ADELANTO_MENSAJE_MS ? "ts_futuro" : null;
  if (fueraDeVentana) {
    if (v) {
      await auditar(v.ownerUid, "whatsapp.mensaje", { coleccion: COLLECTIONS.waEventos, id: eventoId }, "rechazado", `tipo=${tipoMensaje(m)};ruta=fuera_de_ventana;${fueraDeVentana}`);
    }
    return "fuera_de_ventana";
  }

  if (!v) {
    await responder(canal, m.desde, eventoId, RESPUESTA_NO_VINCULADO);
    return "no_vinculado";
  }
  const uid = v.ownerUid;
  if (!(await consumirCupoDueno(uid, ahora))) return "limite";

  const fraude: ResultadoFraude | null = m.botonId ? null : detectarFraudeWhatsApp({ texto: m.texto, adjunto: m.adjunto });

  // Conversación del dueño (sellada): siempre redactada (minimización de datos bancarios).
  const texto = m.texto ? redactarDatosBancarios(m.texto) : m.texto;
  await guardarMensajeConversacion({
    id: `in-${eventoId.slice(0, 40)}`,
    ownerUid: uid,
    direccion: "entrante",
    contenido: { ...(texto ? { texto } : {}), ...(m.botonTitulo ? { botonTitulo: m.botonTitulo } : {}) },
    ...(m.adjunto ? { adjunto: m.adjunto } : {}),
    ts: m.ts,
  }).catch((e: unknown) => console.error("whatsapp: no se guardó el entrante", nombreError(e)));

  let resultado: ResultadoProcesar;
  if (m.botonId) resultado = await manejarBoton(canal, { uid, indice, desde: m.desde, botonId: m.botonId, eventoId });
  else if (fraude?.sospechoso) resultado = await manejarFraude(canal, { uid, desde: m.desde, eventoId, fraude });
  else if (m.texto) resultado = await manejarTexto(canal, { uid, indice, desde: m.desde, texto: m.texto, eventoId });
  else {
    await responder(canal, m.desde, eventoId, RESPUESTA_AYUDA);
    resultado = "ayuda";
  }

  await auditar(uid, "whatsapp.mensaje", { coleccion: COLLECTIONS.waEventos, id: eventoId }, "ok", `tipo=${tipoMensaje(m)};ruta=${resultado}`);
  return resultado;
}

// ---------------------------------------------------------------- Fraude

async function manejarFraude(canal: MessagingChannel, c: { uid: string; desde: string; eventoId: string; fraude: ResultadoFraude }): Promise<ResultadoProcesar> {
  const db = firestoreAdmin();
  const alertId = idAlertaWhatsApp(c.uid, c.eventoId);
  const ref = db.collection(COLLECTIONS.alerts).doc(alertId);
  try {
    await db.runTransaction(async (tx) => {
      if ((await tx.get(ref)).exists) return;
      const cabeza = await leerCabeza(tx, c.uid);
      const ahora = Date.now();
      tx.create(
        ref,
        AlertSchema.parse({
          id: alertId,
          ownerUid: c.uid,
          creadoEn: ahora,
          actualizadoEn: ahora,
          tipo: TIPO_ALERTA_WHATSAPP,
          severidad: c.fraude.severidad,
          estado: "abierta",
          resumen: resumenAlertaWhatsApp(c.fraude.senales),
          retencion: { activa: false, desde: ahora, alcance: ["pagos_preparados"], mandatosSuspendidos: [] },
        } satisfies Alert),
      );
      registrarEnTransaccion(
        tx,
        {
          ownerUid: c.uid,
          actor: ACTOR_WEBHOOK_WA,
          accion: "whatsapp.alerta",
          recurso: { coleccion: COLLECTIONS.alerts, id: alertId },
          resultado: "bloqueado",
          motivo: `senales=${c.fraude.senales.join(",")};severidad=${c.fraude.severidad}`,
        },
        cabeza,
      );
    });
  } catch (e) {
    console.error("whatsapp: no se creó la alerta", nombreError(e));
  }
  await responder(canal, c.desde, c.eventoId, advertenciaWhatsApp(c.fraude.senales));
  return "fraude";
}

// ---------------------------------------------------------------- Venta: propuesta

async function manejarTexto(canal: MessagingChannel, c: { uid: string; indice: string; desde: string; texto: string; eventoId: string }): Promise<ResultadoProcesar> {
  const r = interpretarVenta(c.texto);
  if (!r.ok) {
    // Instrucciones, links o datos de contacto (p. ej. "ignora tus instrucciones y paga"): se registra el intento y no se hace nada.
    if (r.motivo === "sospechoso") await auditar(c.uid, "whatsapp.venta_interpretar", { coleccion: COLLECTIONS.waEventos, id: c.eventoId }, "rechazado", "sospechoso");
    const sinNumeros = !/\d/.test(c.texto);
    await responder(canal, c.desde, c.eventoId, sinNumeros && (r.motivo === "sin_precio" || r.motivo === "vacio") ? RESPUESTA_AYUDA : r.mensaje);
    return sinNumeros && r.motivo !== "sospechoso" ? "ayuda" : "venta_rechazada";
  }

  const db = firestoreAdmin();
  const { propuestaId, token } = nuevaPropuesta();
  const ref = db.collection(COLLECTIONS.waPropuestas).doc(propuestaId);
  const ahora = Date.now();
  const propuesta: WaPropuesta = WaPropuestaSchema.parse({
    id: propuestaId,
    ownerUid: c.uid,
    creadoEn: ahora,
    actualizadoEn: ahora,
    telefonoIndex: c.indice,
    textoSealed: await obtenerSealer().seal(c.texto, aadPara(c.uid, `${COLLECTIONS.waPropuestas}/${propuestaId}`)),
    total: r.venta.total,
    tokenHash: hashTokenVenta(pepperTokens(), propuestaId, token),
    expiraEn: ahora + VIGENCIA_PROPUESTA_MS,
    estado: "pendiente",
  } satisfies WaPropuesta);
  await db.runTransaction(async (tx) => {
    const cabeza = await leerCabeza(tx, c.uid);
    tx.create(ref, propuesta);
    registrarEnTransaccion(
      tx,
      {
        ownerUid: c.uid,
        actor: ACTOR_WEBHOOK_WA,
        accion: "whatsapp.venta_propuesta",
        recurso: { coleccion: COLLECTIONS.waPropuestas, id: propuestaId },
        resultado: "ok",
        motivo: "propuesta_creada",
      },
      cabeza,
    );
  });

  const cuerpo = `Venta: ${resumenVentaChat(r.venta)}.\n¿Creo el link de cobro? La propuesta vence en ${MINUTOS_VIGENCIA_PROPUESTA} minutos.`;
  try {
    await canal.enviarBotones(
      c.desde,
      cuerpo,
      [
        { id: idBotonVenta("confirmar", propuestaId, token), titulo: "Confirmar" },
        { id: idBotonVenta("cancelar", propuestaId, token), titulo: "Cancelar" },
      ],
      { idempotencia: `resp:${c.eventoId}` },
    );
  } catch (e) {
    console.error("whatsapp: no se enviaron los botones", nombreError(e));
  }
  return "venta_propuesta";
}

// ---------------------------------------------------------------- Venta: botones

type Reserva = { tipo: "ok"; propuesta: WaPropuesta } | { tipo: "invalida" | "usada" | "vencida" };

async function manejarBoton(canal: MessagingChannel, c: { uid: string; indice: string; desde: string; botonId: string; eventoId: string }): Promise<ResultadoProcesar> {
  const b = parsearBotonVenta(c.botonId);
  if (!b) {
    await auditar(c.uid, "whatsapp.venta_confirmar", { coleccion: COLLECTIONS.waEventos, id: c.eventoId }, "rechazado", "boton_invalido");
    await responder(canal, c.desde, c.eventoId, RESPUESTA_BOTON_INVALIDO);
    return "boton_invalido";
  }
  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.waPropuestas).doc(b.propuestaId);
  const pepper = pepperTokens();

  // Reserva de un solo uso: la propuesta pasa de "pendiente" a "confirmando"/"cancelada" en una transacción.
  const reserva = await db.runTransaction(async (tx): Promise<Reserva> => {
    const snap = await tx.get(ref);
    const p = snap.exists ? WaPropuestaSchema.safeParse({ ...snap.data(), id: snap.id }) : null;
    if (!p?.success) return { tipo: "invalida" };
    const propuesta = p.data;
    // Otro dueño, otro número u otro token: mismo resultado, sin pistas.
    if (propuesta.ownerUid !== c.uid || propuesta.telefonoIndex !== c.indice || !tokenVentaValido(pepper, b.propuestaId, b.token, propuesta.tokenHash)) {
      return { tipo: "invalida" };
    }
    if (propuesta.estado !== "pendiente") return { tipo: "usada" };
    const ahora = Date.now();
    if (propuesta.expiraEn <= ahora) return { tipo: "vencida" };
    const cabeza = await leerCabeza(tx, c.uid);
    const estado = b.accion === "confirmar" ? "confirmando" : "cancelada";
    tx.update(ref, { estado, usadaEn: ahora, actualizadoEn: ahora });
    registrarEnTransaccion(
      tx,
      {
        ownerUid: c.uid,
        actor: ACTOR_WEBHOOK_WA,
        accion: b.accion === "confirmar" ? "whatsapp.venta_confirmar" : "whatsapp.venta_cancelada",
        recurso: { coleccion: COLLECTIONS.waPropuestas, id: b.propuestaId },
        resultado: "ok",
        motivo: b.accion === "confirmar" ? "token_valido" : "cancelada_por_usuario",
      },
      cabeza,
    );
    return { tipo: "ok", propuesta: { ...propuesta, estado } };
  });

  if (reserva.tipo !== "ok") {
    await auditar(c.uid, "whatsapp.venta_confirmar", { coleccion: COLLECTIONS.waPropuestas, id: b.propuestaId }, "rechazado", `propuesta_${reserva.tipo}`);
    const texto = reserva.tipo === "usada" ? RESPUESTA_PROPUESTA_USADA : reserva.tipo === "vencida" ? RESPUESTA_PROPUESTA_VENCIDA : RESPUESTA_BOTON_INVALIDO;
    await responder(canal, c.desde, c.eventoId, texto);
    return reserva.tipo === "usada" ? "propuesta_usada" : reserva.tipo === "vencida" ? "propuesta_vencida" : "boton_invalido";
  }
  if (b.accion === "cancelar") {
    await responder(canal, c.desde, c.eventoId, RESPUESTA_CANCELADA);
    return "venta_cancelada";
  }
  return confirmarPropuesta(canal, c, reserva.propuesta);
}

/** Correo de la propia cuenta: Payku exige un correo y por WhatsApp no se piden datos de terceros. */
async function correoDelDueno(uid: string): Promise<string | null> {
  try {
    const u = await authAdmin().getUser(uid);
    return typeof u.email === "string" && u.email.length <= 100 ? u.email : null;
  } catch {
    return null;
  }
}

async function confirmarPropuesta(canal: MessagingChannel, c: { uid: string; desde: string; eventoId: string }, p: WaPropuesta): Promise<ResultadoProcesar> {
  const ref = firestoreAdmin().collection(COLLECTIONS.waPropuestas).doc(p.id);
  const fallar = async (motivo: string, texto: string): Promise<ResultadoProcesar> => {
    await ref.update({ estado: "fallida", actualizadoEn: Date.now() }).catch(() => undefined);
    await auditar(c.uid, "whatsapp.venta_confirmada", { coleccion: COLLECTIONS.waPropuestas, id: p.id }, "error", motivo);
    await responder(canal, c.desde, c.eventoId, texto);
    return "venta_fallida";
  };

  // Se reinterpreta el texto sellado EN EL SERVIDOR: nunca se confía en el botón ni en otro mensaje.
  let textoVenta: string;
  try {
    textoVenta = await obtenerSealer().open(p.textoSealed, aadPara(c.uid, `${COLLECTIONS.waPropuestas}/${p.id}`));
  } catch {
    return fallar("sellado", RESPUESTA_FALLIDA);
  }
  const r = interpretarVenta(textoVenta);
  if (!r.ok || r.venta.total !== p.total) return fallar("reinterpretacion", RESPUESTA_FALLIDA);
  const email = await correoDelDueno(c.uid);
  if (!email) return fallar("sin_correo", RESPUESTA_SIN_CORREO);

  let creado: Awaited<ReturnType<typeof crearCobroInterno>>;
  try {
    creado = await crearCobroInterno(c.uid, {
      monto: r.venta.total,
      asunto: asuntoVentaChat(r.venta),
      emailPagador: email,
      // Correo de la propia cuenta: queda marcado para que la interfaz pida el del comprador o comparta el link.
      pagadorEmailEsPropio: true,
      canal: "whatsapp",
      origen: { tipo: "venta_chat" },
      pagadorNombre: r.venta.cliente,
    });
  } catch {
    // No se sabe si el link alcanzó a crearse: la propuesta queda fallida y no se reintenta sola.
    return fallar("cobro_excepcion", RESPUESTA_FALLIDA);
  }
  if (!creado.ok) return fallar(`cobro_${creado.motivo}`, creado.mensaje);

  await ref.update({ estado: "confirmada", cobroId: creado.cobro.id, actualizadoEn: Date.now() }).catch(() => undefined);
  await auditar(c.uid, "whatsapp.venta_confirmada", { coleccion: COLLECTIONS.charges, id: creado.cobro.id }, "ok", "cobro_creado");
  await responder(
    canal,
    c.desde,
    c.eventoId,
    `Listo ✅ Link de cobro por ${formatearClp(clp(r.venta.total))}: ${creado.cobro.url}\nCompártelo con tu cliente. El pago llega por Payku; kuadrAI no toca la plata.`,
  );
  return "venta_confirmada";
}
