"use server";

/**
 * "Cobrar esta boleta" (freelancer): crea el link de cobro (PayIn de Payku) de
 * una boleta que calza con lo que el cliente confirmó. El cobro nace con
 * `origen = { tipo: "acuerdo", id }`, que es lo que la pyme ve en Pagos como
 * pago preparado (verificaciones en `lib/data/pagos/preparar.ts`).
 *
 * - `requerirSesion()` y rol freelancer; entrada con Zod estricto.
 * - La boleta y el acuerdo son del usuario; la boleta calza y no tiene cobro vivo
 *   (`cobro-boleta.ts`). El monto sale de la boleta, nunca de la entrada.
 * - El link lo crea `crearCobroInterno` (cupo de 20 por hora, email sellado,
 *   `urlnotify` firmado y auditoría `cobro.crear` en la misma transacción).
 * - kuadrAI no paga ni mueve plata: solo prepara el link que paga el cliente.
 *
 * Cobro doble por carrera: el chequeo de "ya cobrada" y la creación no pueden ir
 * en una sola transacción (el núcleo llama a Payku entre medio). Por eso, antes de
 * crear, se reserva la boleta en `rateLimits/lock-boleta-<receiptId>` con una
 * transacción (vence en 5 min, muy por encima del timeout de 10 s de Payku); una segunda petición mientras tanto se rechaza.
 * Con la reserva tomada se vuelve a leer la boleta y sus cobros. Si el proveedor falla, se libera solo la reserva propia (token). Pasado el plazo, el cobro creado ya
 * aparece en el chequeo de "ya cobrada".
 */
import "server-only";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { COLLECTIONS } from "@kuadrai/shared";
import { firestoreAdmin } from "../../firebase/admin";
import { registrarAuditoria } from "../../audit/registrar";
import { requerirSesion } from "../../auth/session";
import { crearCobroInterno } from "../cobros/crear";
import { asignarCobros, asuntoCobroBoleta, puedeCobrarBoleta } from "./cobro-boleta";
import { leerContextoCobroBoleta } from "./cobro-boleta-servidor";
import type { EstadoAccion } from "./esquemas";

const ACCION = "boleta.cobrar";
/** Cuánto dura la reserva de una boleta mientras se crea su cobro. */
export const RESERVA_BOLETA_MS = 5 * 60 * 1000;
const idReserva = (uid: string, receiptId: string) => `lock-boleta-${uid}-${receiptId}`;
const ID = /^[A-Za-z0-9_-]{1,128}$/;

const EntradaCobrarBoletaSchema = z
  .object({
    agreementId: z.string().regex(ID, "Identificador inválido."),
    receiptId: z.string().regex(ID, "Identificador inválido."),
    emailPagador: z.string().trim().toLowerCase().max(254).email("Escribe un correo válido, por ejemplo pagos@empresa.cl."),
  })
  .strict();
export type EntradaCobrarBoleta = z.input<typeof EntradaCobrarBoletaSchema>;

async function auditarRechazo(uid: string, receiptId: string, codigo: string): Promise<void> {
  try {
    await registrarAuditoria({
      ownerUid: uid,
      actor: { tipo: "usuario", id: uid },
      accion: ACCION,
      recurso: { coleccion: COLLECTIONS.receipts, id: receiptId },
      resultado: "rechazado",
      motivo: `codigo=${codigo}`,
    });
  } catch (e) {
    console.error("[honorarios] auditoría de rechazo falló", e instanceof Error ? e.name : "desconocido");
  }
}

export async function cobrarBoletaAccion(_previo: EstadoAccion, entrada: EntradaCobrarBoleta): Promise<EstadoAccion> {
  const sesion = await requerirSesion();
  const uid = sesion.uid;
  const parsed = EntradaCobrarBoletaSchema.safeParse(entrada);
  if (!parsed.success) {
    const email = parsed.error.issues.find((i) => i.path[0] === "emailPagador");
    return email
      ? { estado: "error", errores: [email.message], porCampo: { emailPagador: email.message } }
      : { estado: "error", errores: ["El formulario trae datos que no corresponden."] };
  }
  const { agreementId, receiptId, emailPagador } = parsed.data;
  if (!sesion.roles.includes("freelancer")) {
    await auditarRechazo(uid, receiptId, "rol_no_freelancer");
    return { estado: "error", errores: ["Esta acción es para quien presta servicios a honorarios (rol freelancer)."] };
  }

  let acuerdo, boletas, cobros;
  try {
    ({ acuerdo, boletas, cobros } = await leerContextoCobroBoleta(uid, agreementId));
  } catch (e) {
    console.error(`[honorarios] ${ACCION} lectura falló`, e instanceof Error ? e.name : "desconocido");
    return { estado: "error", errores: ["No pudimos crear el cobro. Inténtalo de nuevo en un momento."] };
  }
  if (!acuerdo || acuerdo.estado === "cancelado" || acuerdo.estado === "borrador") {
    await auditarRechazo(uid, receiptId, "acuerdo_no_disponible");
    return { estado: "error", errores: ["No encontramos ese acuerdo."] };
  }
  const boleta = boletas.find((b) => b.id === receiptId);
  if (!boleta) {
    await auditarRechazo(uid, receiptId, "boleta_no_encontrada");
    return { estado: "error", errores: ["No encontramos esa boleta en este acuerdo. Crúzala primero para vincularla."] };
  }
  const r = puedeCobrarBoleta(boleta, asignarCobros(boletas, cobros));
  if (!r.ok) {
    await auditarRechazo(uid, receiptId, r.motivo);
    return {
      estado: "error",
      errores: [
        r.motivo === "ya_cobrada"
          ? r.cobro
            ? `Esta boleta ya tiene el cobro ${r.cobro.referencia}: no creamos otro.`
            : "Esta boleta ya tiene un cobro: no creamos otro."
          : "Solo se cobra una boleta que calza con los días que tu cliente confirmó. Crúzala primero.",
      ],
    };
  }

  const db = firestoreAdmin();
  const refReserva = db.collection(COLLECTIONS.rateLimits).doc(idReserva(uid, receiptId));
  const token = randomUUID();
  // Libera solo la reserva PROPIA (payments-risk): si venció y otra petición la tomó, no se toca.
  const liberar = async () => {
    try {
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(refReserva);
        if (snap.exists && snap.get("token") === token) tx.delete(refReserva);
      });
    } catch (e) {
      console.error(`[honorarios] ${ACCION} liberar reserva falló`, e instanceof Error ? e.name : "desconocido");
    }
  };
  let reservada: boolean;
  try {
    reservada = await db.runTransaction(async (tx) => {
      const snap = await tx.get(refReserva);
      const ahora = Date.now();
      const hasta = snap.exists ? snap.get("hasta") : undefined;
      if (typeof hasta === "number" && hasta > ahora) return false;
      tx.set(refReserva, { ownerUid: uid, hasta: ahora + RESERVA_BOLETA_MS, token });
      return true;
    });
  } catch (e) {
    console.error(`[honorarios] ${ACCION} reserva falló`, e instanceof Error ? e.name : "desconocido");
    return { estado: "error", errores: ["No pudimos crear el cobro. Inténtalo de nuevo en un momento."] };
  }
  if (!reservada) {
    await auditarRechazo(uid, receiptId, "en_curso");
    return { estado: "error", errores: ["Ya estamos creando el cobro de esta boleta. Espera un momento y recarga."] };
  }

  // Con la reserva tomada se vuelve a leer: una petición anterior pudo crear el cobro
  // entre el primer chequeo y la reserva (payments-risk). Falla cerrado.
  let otraVez;
  let acuerdoVigente = false;
  try {
    const ctx = await leerContextoCobroBoleta(uid, agreementId);
    const b = ctx.boletas.find((x) => x.id === receiptId);
    otraVez = b ? puedeCobrarBoleta(b, asignarCobros(ctx.boletas, ctx.cobros)) : null;
    acuerdoVigente = !!ctx.acuerdo && ctx.acuerdo.estado !== "cancelado" && ctx.acuerdo.estado !== "borrador";
  } catch (e) {
    console.error(`[honorarios] ${ACCION} relectura falló`, e instanceof Error ? e.name : "desconocido");
    await liberar();
    return { estado: "error", errores: ["No pudimos crear el cobro. Inténtalo de nuevo en un momento."] };
  }
  if (!acuerdoVigente || !otraVez?.ok || otraVez.monto !== r.monto) {
    await liberar();
    await auditarRechazo(uid, receiptId, otraVez && !otraVez.ok ? otraVez.motivo : "cambio_tras_reserva");
    return { estado: "error", errores: ["Esta boleta ya tiene un cobro o cambió: no creamos otro. Recarga la página."] };
  }

  const creado = await crearCobroInterno(uid, {
    monto: r.monto,
    asunto: asuntoCobroBoleta(acuerdo.servicio, boleta),
    emailPagador,
    origen: { tipo: "acuerdo", id: acuerdo.id },
  });
  if (!creado.ok) {
    // Con "proveedor" el link pudo quedar creado en Payku (respuesta tardía o guardado
    // fallido): la reserva NO se libera y vence sola, para que un reintento no cree un
    // segundo link (payments-risk). Los demás motivos fallan antes de llamar a Payku.
    if (creado.motivo !== "proveedor") await liberar();
    return { estado: "error", errores: [creado.mensaje] };
  }

  revalidatePath(`/honorarios/${acuerdo.id}`);
  revalidatePath("/cobros");
  return {
    estado: "ok",
    mensaje: `Listo: creamos el cobro ${creado.cobro.referencia}. Tu cliente lo verá en Pagos y lo paga en Payku.`,
    id: creado.cobro.id,
  };
}
