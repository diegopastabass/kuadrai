"use server";
/**
 * Server Actions de ventas por chat (T-40a). El mensaje se interpreta con el
 * parser determinista (sin LLM) y SOLO al confirmar se crea el link de Payku con
 * `crearCobroInterno` (`origen.tipo = "venta_chat"`), que hace sellado, cupo,
 * Payku, transacción y auditoría `cobro.crear`. Nada se envía a nadie: la persona
 * comparte el link. Al confirmar se vuelve a interpretar el TEXTO en el servidor:
 * nunca se confía en montos que mande el navegador.
 *
 * Idempotencia: `previsualizarVenta` entrega un `idempotencyKey`; `confirmarVenta`
 * crea `idempotency/{uid}_{key}` con `tx.create` ANTES de llamar a Payku y, si
 * llega un doble envío, devuelve el mismo cobro.
 *
 * Rechazos del parser: se auditan (`venta_chat.interpretar`, motivo = código del
 * parser), nunca con el texto del mensaje.
 */
import { randomUUID } from "node:crypto";
import { refresh } from "next/cache";
import { z } from "zod";
import { COLLECTIONS, clp, formatearClp } from "@kuadrai/shared";
import { registrarAuditoria } from "@/lib/audit/registrar";
import { requerirSesion } from "@/lib/auth/session";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { crearCobroInterno } from "../cobros/crear";
import {
  COLECCION_IDEMPOTENCIA,
  DURACION_RESERVA_MS,
  IdempotencyKeySchema,
  idDocOperacion,
  leerOperacion,
  type CobroCreado,
  type OperacionIdempotente,
} from "./idempotencia";
import { asuntoVentaChat, interpretarVenta, LARGO_MAXIMO_MENSAJE_VENTA, resumenVentaChat, type ResultadoVentaChat } from "./parser";

const RUTA_VENTAS = "/ventas";
const EN_PROCESO = "Esta venta ya se está confirmando. Espera unos segundos y revisa tus ventas.";
const INCIERTA = "No sabemos si el link de esta venta alcanzó a crearse. Revisa tus ventas y, si no está, vuelve a escribir la venta.";
const INTENTOS_MARCAR = 3;

/** Lo que la UI muestra para confirmar (montos ya formateados en el servidor). */
export interface VentaPropuesta {
  cantidad: number;
  producto: string;
  cliente: string;
  precioUnitarioClp: string | null;
  totalClp: string;
  resumen: string;
}

export type ResultadoPrevisualizar = { ok: true; venta: VentaPropuesta; idempotencyKey: string } | { ok: false; mensaje: string };

export type ResultadoConfirmarVenta =
  | { ok: true; venta: VentaPropuesta; cobro: CobroCreado }
  | { ok: false; mensaje: string; campo?: "mensaje" | "emailComprador" };

const MensajeSchema = z.string().max(LARGO_MAXIMO_MENSAJE_VENTA * 2);

const ConfirmarSchema = z.strictObject({
  mensaje: MensajeSchema,
  emailComprador: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email({ message: "Ingresa un correo válido." }).max(100, { message: "Máximo 100 caracteres." })),
  idempotencyKey: IdempotencyKeySchema,
});

function vista(r: Extract<ResultadoVentaChat, { ok: true }>): VentaPropuesta {
  const v = r.venta;
  return {
    cantidad: v.cantidad,
    producto: v.producto,
    cliente: v.cliente,
    precioUnitarioClp: v.precioUnitario !== null ? formatearClp(clp(v.precioUnitario)) : null,
    totalClp: formatearClp(clp(v.total)),
    resumen: resumenVentaChat(v),
  };
}

/** Audita un rechazo del parser SIN el texto (solo el código). Nunca falla la acción. */
async function auditarRechazo(uid: string, motivo: string): Promise<void> {
  await registrarAuditoria({
    ownerUid: uid,
    actor: { tipo: "usuario", id: uid },
    accion: "venta_chat.interpretar",
    recurso: { coleccion: COLLECTIONS.charges, id: "venta_chat" },
    resultado: "rechazado",
    motivo,
  }).catch(() => undefined);
}

/** Paso 1: interpreta el mensaje y devuelve el resumen para confirmar. No escribe nada salvo auditar lo sospechoso. */
export async function previsualizarVenta(mensaje: unknown): Promise<ResultadoPrevisualizar> {
  const { uid } = await requerirSesion(RUTA_VENTAS);
  const texto = MensajeSchema.safeParse(mensaje);
  if (!texto.success) {
    await auditarRechazo(uid, "entrada_invalida");
    return { ok: false, mensaje: "El mensaje es muy largo. Escribe solo la venta, en una línea." };
  }
  const r = interpretarVenta(texto.data);
  if (!r.ok) {
    if (r.motivo === "sospechoso") await auditarRechazo(uid, r.motivo);
    return { ok: false, mensaje: r.mensaje };
  }
  return { ok: true, venta: vista(r), idempotencyKey: randomUUID() };
}

type Reserva = { tipo: "nueva" } | { tipo: "existente"; cobro: CobroCreado } | { tipo: "en_proceso" } | { tipo: "incierta" };

/**
 * Paso 2 (confirmación explícita): reinterpreta el mensaje, reserva la operación
 * y crea el link de cobro por el total. El nombre del cliente va como
 * `pagadorNombre`, no en el asunto.
 */
export async function confirmarVenta(entrada: unknown): Promise<ResultadoConfirmarVenta> {
  const { uid } = await requerirSesion(RUTA_VENTAS);
  const datos = ConfirmarSchema.safeParse(entrada);
  if (!datos.success) {
    const campo = datos.error.issues[0]?.path[0] === "emailComprador" ? "emailComprador" : "mensaje";
    return { ok: false, campo, mensaje: campo === "emailComprador" ? (datos.error.issues[0]?.message ?? "Revisa el correo.") : "Revisa el mensaje." };
  }
  const r = interpretarVenta(datos.data.mensaje);
  if (!r.ok) {
    await auditarRechazo(uid, r.motivo);
    return { ok: false, campo: "mensaje", mensaje: r.mensaje };
  }
  const propuesta = vista(r);

  const db = firestoreAdmin();
  const ref = db.collection(COLECCION_IDEMPOTENCIA).doc(idDocOperacion(uid, datos.data.idempotencyKey));
  let reserva: Reserva;
  try {
    reserva = await db.runTransaction(async (tx): Promise<Reserva> => {
      const snap = await tx.get(ref);
      const ahora = Date.now();
      const previa = snap.exists ? leerOperacion(snap.data()) : null;
      if (snap.exists && (!previa || previa.ownerUid !== uid)) return { tipo: "en_proceso" };
      if (previa?.estado === "listo" && previa.cobro) return { tipo: "existente", cobro: previa.cobro };
      if (previa && previa.hasta > ahora) return { tipo: "en_proceso" };
      // Reserva vencida de un intento que no terminó: el cobro pudo crearse sin
      // quedar marcado. Con esta key no se crea otro (falla cerrado); la persona
      // revisa sus ventas y, si falta, confirma de nuevo (nueva key).
      if (previa) return { tipo: "incierta" };
      const doc: OperacionIdempotente = { ownerUid: uid, ambito: "venta_chat", estado: "reservado", creadoEn: ahora, hasta: ahora + DURACION_RESERVA_MS };
      tx.create(ref, doc);
      return { tipo: "nueva" };
    });
  } catch {
    return { ok: false, mensaje: EN_PROCESO };
  }
  if (reserva.tipo === "existente") return { ok: true, venta: propuesta, cobro: reserva.cobro };
  if (reserva.tipo === "en_proceso") return { ok: false, mensaje: EN_PROCESO };
  if (reserva.tipo === "incierta") return { ok: false, mensaje: INCIERTA };

  const creado = await crearCobroInterno(uid, {
    monto: r.venta.total,
    asunto: asuntoVentaChat(r.venta),
    emailPagador: datos.data.emailComprador,
    origen: { tipo: "venta_chat" },
    pagadorNombre: r.venta.cliente,
  });
  // Marca el resultado con reintentos: si no se logra, la key queda "incierta" y
  // no vuelve a crear un cobro (ver arriba). El cobro, si existe, ya quedó auditado.
  for (let intento = 0; intento < INTENTOS_MARCAR; intento++) {
    try {
      if (creado.ok) await ref.update({ estado: "listo", cobro: creado.cobro });
      else await ref.delete(); // libera la key para reintentar
      break;
    } catch {
      if (intento < INTENTOS_MARCAR - 1) await new Promise((r) => setTimeout(r, 100 * (intento + 1)));
    }
  }
  if (!creado.ok) return { ok: false, mensaje: creado.mensaje };
  refresh();
  return { ok: true, venta: propuesta, cobro: creado.cobro };
}
