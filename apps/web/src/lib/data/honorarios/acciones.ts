"use server";

/**
 * Server Actions de honorarios (§6.3). Cada una:
 * 1. llama `requerirSesion()` (frontera DAL) y exige el rol freelancer;
 * 2. valida la entrada con Zod estricto (nada del cliente se cree);
 * 3. escribe con el Admin SDK en UNA transacción junto a su evento de auditoría.
 *
 * Concurrencia: toda transacción lee y mueve `auditHeads/{uid}`, así que dos
 * acciones del mismo usuario nunca se cruzan; además las reglas se evalúan
 * dentro de la transacción con los registros leídos en ella.
 * Rechazos por rol o por recurso ajeno: evento `rechazado` con un código, sin PII.
 * Logs sin datos personales: solo códigos.
 *
 * Imports internos con rutas relativas (no `@/`): así los tests de Vitest
 * pueden reemplazarlos con `vi.mock` sin alias en la config raíz.
 */
import "server-only";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { z } from "zod";
import {
  AgreementSchema,
  COLLECTIONS,
  CounterpartySchema,
  ServiceEntrySchema,
  UserProfileSchema,
  type Agreement,
  type ServiceEntry,
} from "@kuadrai/shared";
import { leerCabeza, registrarAuditoria, registrarEnTransaccion } from "../../audit/registrar";
import { requerirSesion, type Sesion } from "../../auth/session";
import { firestoreAdmin } from "../../firebase/admin";
import {
  EntradaCrearAcuerdoSchema,
  EntradaEliminarRegistroSchema,
  EntradaRegistrarServicioSchema,
  type EntradaCrearAcuerdo,
  type EntradaEliminarRegistro,
  type EntradaRegistrarServicio,
  type EstadoAccion,
} from "./esquemas";
import { hoyEnChile, validarRegistro, type RegistroExistente } from "./reglas";

type Recurso = { coleccion: string; id: string };

/**
 * Error de negocio con mensajes para la persona (se devuelven tal cual).
 * Con `rechazo`, además se audita como intento denegado (recurso ajeno).
 */
class ErrorNegocio extends Error {
  constructor(
    readonly mensajes: string[],
    readonly rechazo?: { codigo: string; recurso: Recurso },
  ) {
    super("negocio");
  }
}

const ERROR_GENERICO: EstadoAccion = { estado: "error", errores: ["No pudimos guardar el cambio. Inténtalo de nuevo en un momento."] };
const SOLO_FREELANCER: EstadoAccion = {
  estado: "error",
  errores: ["Esta acción es para quien presta servicios a honorarios (rol freelancer)."],
};

function erroresZod(error: z.ZodError): EstadoAccion {
  const porCampo: Record<string, string> = {};
  for (const issue of error.issues) {
    const campo = String(issue.path[0] ?? "general");
    porCampo[campo] ??= issue.code === "unrecognized_keys" ? "El formulario trae datos que no corresponden." : issue.message;
  }
  return { estado: "error", errores: ["Revisa los campos marcados."], porCampo };
}

function esFreelancer(sesion: Sesion): boolean {
  return sesion.roles.includes("freelancer");
}

/** Evento de intento denegado, fuera de la transacción del cambio (que no ocurrió). Nunca rompe la respuesta. */
async function auditarRechazo(uid: string, accion: string, recurso: Recurso, codigo: string): Promise<void> {
  try {
    await registrarAuditoria({
      ownerUid: uid,
      actor: { tipo: "usuario", id: uid },
      accion,
      recurso,
      resultado: "rechazado",
      motivo: `codigo=${codigo}`,
    });
  } catch (e) {
    console.error(`[honorarios] auditoría de rechazo falló`, e instanceof Error ? e.name : "desconocido");
  }
}

async function rechazarRol(sesion: Sesion, accion: string, recurso: Recurso): Promise<EstadoAccion> {
  await auditarRechazo(sesion.uid, accion, recurso, "rol_no_freelancer");
  return SOLO_FREELANCER;
}

async function manejar(e: unknown, uid: string, accion: string): Promise<EstadoAccion> {
  if (e instanceof ErrorNegocio) {
    if (e.rechazo) await auditarRechazo(uid, accion, e.rechazo.recurso, e.rechazo.codigo);
    return { estado: "error", errores: e.mensajes };
  }
  // Sin datos personales: solo la acción y el tipo de error.
  console.error(`[honorarios] ${accion} falló`, e instanceof Error ? e.name : "desconocido");
  return ERROR_GENERICO;
}

/** Crea un acuerdo activo. `clienteRetiene` sale de la contraparte, nunca del formulario. */
export async function crearAcuerdo(_previo: EstadoAccion, entrada: EntradaCrearAcuerdo): Promise<EstadoAccion> {
  const sesion = await requerirSesion("/honorarios/nuevo");
  if (!esFreelancer(sesion)) return rechazarRol(sesion, "acuerdo.crear", { coleccion: COLLECTIONS.agreements, id: "nuevo" });
  const parsed = EntradaCrearAcuerdoSchema.safeParse(entrada);
  if (!parsed.success) return erroresZod(parsed.error);
  const e = parsed.data;
  const uid = sesion.uid;
  const db = firestoreAdmin();
  const id = `agr-${randomUUID()}`;

  try {
    await db.runTransaction(async (tx) => {
      const [cpSnap, perfilSnap] = await Promise.all([
        tx.get(db.collection(COLLECTIONS.counterparties).doc(e.clienteId)),
        tx.get(db.collection(COLLECTIONS.users).doc(uid)),
      ]);
      const contraparte = cpSnap.exists ? CounterpartySchema.safeParse(cpSnap.data()) : null;
      if (!contraparte?.success || contraparte.data.ownerUid !== uid) {
        throw new ErrorNegocio(["No encontramos ese cliente entre tus contrapartes."], {
          codigo: "contraparte_no_encontrada",
          recurso: { coleccion: COLLECTIONS.counterparties, id: e.clienteId },
        });
      }
      if (contraparte.data.tipo !== "pyme" && contraparte.data.tipo !== "persona") {
        throw new ErrorNegocio(["Elige como cliente una pyme o una persona."]);
      }
      // Falla cerrado: sin perfil válido no sabemos si corresponde BTE.
      const perfil = perfilSnap.exists ? UserProfileSchema.safeParse(perfilSnap.data()) : null;
      if (!perfil?.success || perfil.data.uid !== uid) {
        throw new ErrorNegocio(["Completa tu perfil antes de crear acuerdos."]);
      }
      const cabeza = await leerCabeza(tx, uid);

      const ahora = Date.now();
      const acuerdo: Agreement = AgreementSchema.parse({
        id,
        ownerUid: uid,
        creadoEn: ahora,
        actualizadoEn: ahora,
        freelancerUid: uid,
        clienteId: contraparte.data.id,
        ...(contraparte.data.uidVinculado ? { clienteUid: contraparte.data.uidVinculado } : {}),
        servicio: e.servicio,
        tarifa: { unidad: e.unidad, monto: e.monto },
        periodo: { desde: e.desde, hasta: e.hasta },
        diasHabilesSolamente: e.diasHabilesSolamente,
        // Medio día y horas extra solo tienen sentido en su unidad.
        permiteMedioDia: e.unidad === "dia" && e.permiteMedioDia,
        permiteHorasExtra: e.unidad === "hora" && e.permiteHorasExtra,
        clienteRetiene: contraparte.data.retieneHonorarios,
        // Sin inicio de actividades → la pyme emite BTE (tributario-cl).
        requiereBte: !perfil.data.inicioActividades,
        estado: "activo",
        origen: "manual",
      });
      tx.create(db.collection(COLLECTIONS.agreements).doc(id), acuerdo);
      registrarEnTransaccion(
        tx,
        {
          ownerUid: uid,
          actor: { tipo: "usuario", id: uid },
          accion: "acuerdo.crear",
          recurso: { coleccion: COLLECTIONS.agreements, id },
          resultado: "ok",
          motivo: `unidad=${e.unidad}`,
        },
        cabeza,
      );
    });
  } catch (err) {
    return manejar(err, uid, "acuerdo.crear");
  }

  revalidatePath("/honorarios");
  redirect(`/honorarios/${id}`);
}

/** Registra un día, horas o un hito. Las reglas corren DENTRO de la transacción. */
export async function registrarServicio(_previo: EstadoAccion, entrada: EntradaRegistrarServicio): Promise<EstadoAccion> {
  const sesion = await requerirSesion();
  if (!esFreelancer(sesion)) return rechazarRol(sesion, "servicio.registrar", { coleccion: COLLECTIONS.services, id: "nuevo" });
  const parsed = EntradaRegistrarServicioSchema.safeParse(entrada);
  if (!parsed.success) return erroresZod(parsed.error);
  const e = parsed.data;
  const uid = sesion.uid;
  const db = firestoreAdmin();
  const id = `svc-${randomUUID()}`;

  try {
    await db.runTransaction(async (tx) => {
      const agSnap = await tx.get(db.collection(COLLECTIONS.agreements).doc(e.agreementId));
      const ag = agSnap.exists ? AgreementSchema.safeParse(agSnap.data()) : null;
      if (!ag?.success || ag.data.ownerUid !== uid || ag.data.freelancerUid !== uid) {
        throw new ErrorNegocio(["No encontramos ese acuerdo."], {
          codigo: "acuerdo_no_encontrado",
          recurso: { coleccion: COLLECTIONS.agreements, id: e.agreementId },
        });
      }
      const acuerdo = ag.data;
      // El hito solo existe en acuerdos por proyecto: en día u hora se descarta.
      const hito = acuerdo.tarifa.unidad === "proyecto" ? e.hito : undefined;

      // Duplicados y solapes son del mismo día: basta leer los registros del freelancer en esa fecha.
      const [mismoDiaSnap, acuerdosSnap] = await Promise.all([
        tx.get(db.collection(COLLECTIONS.services).where("ownerUid", "==", uid).where("fecha", "==", e.fecha)),
        tx.get(db.collection(COLLECTIONS.agreements).where("ownerUid", "==", uid)),
      ]);
      const existentes: RegistroExistente[] = mismoDiaSnap.docs
        .map((d) => ServiceEntrySchema.safeParse(d.data()))
        .filter((r) => r.success)
        .map((r) => r.data)
        .filter((s) => s.ownerUid === uid);
      const otros: Agreement[] = acuerdosSnap.docs
        .map((d) => AgreementSchema.safeParse(d.data()))
        .filter((r) => r.success)
        .map((r) => r.data)
        .filter((a) => a.ownerUid === uid);
      const cabeza = await leerCabeza(tx, uid);

      const nuevo = { fecha: e.fecha, cantidad: e.cantidad, ...(hito ? { hito } : {}) };
      const errores = validarRegistro(acuerdo, existentes, nuevo, otros, hoyEnChile());
      if (errores.length > 0) throw new ErrorNegocio(errores.map((x) => x.mensaje));

      const ahora = Date.now();
      const registro: ServiceEntry = ServiceEntrySchema.parse({
        id,
        ownerUid: uid,
        creadoEn: ahora,
        actualizadoEn: ahora,
        agreementId: acuerdo.id,
        fecha: e.fecha,
        cantidad: e.cantidad,
        ...(e.nota ? { nota: e.nota } : {}),
        ...(hito ? { hito } : {}),
        estado: "registrado",
      });
      tx.create(db.collection(COLLECTIONS.services).doc(id), registro);
      registrarEnTransaccion(
        tx,
        {
          ownerUid: uid,
          actor: { tipo: "usuario", id: uid },
          accion: "servicio.registrar",
          recurso: { coleccion: COLLECTIONS.services, id },
          resultado: "ok",
          motivo: `agreementId=${acuerdo.id}`,
        },
        cabeza,
      );
    });
  } catch (err) {
    return manejar(err, uid, "servicio.registrar");
  }

  revalidatePath(`/honorarios/${e.agreementId}`);
  revalidatePath("/honorarios");
  return { estado: "ok", mensaje: "Listo, quedó registrado.", id };
}

/** Elimina un registro propio solo si sigue en estado `registrado` (aún no enviado al cliente). */
export async function eliminarRegistro(_previo: EstadoAccion, entrada: EntradaEliminarRegistro): Promise<EstadoAccion> {
  const sesion = await requerirSesion();
  if (!esFreelancer(sesion)) return rechazarRol(sesion, "servicio.eliminar", { coleccion: COLLECTIONS.services, id: "desconocido" });
  const parsed = EntradaEliminarRegistroSchema.safeParse(entrada);
  if (!parsed.success) return erroresZod(parsed.error);
  const e = parsed.data;
  const uid = sesion.uid;
  const db = firestoreAdmin();

  try {
    await db.runTransaction(async (tx) => {
      const ref = db.collection(COLLECTIONS.services).doc(e.entryId);
      const snap = await tx.get(ref);
      const r = snap.exists ? ServiceEntrySchema.safeParse(snap.data()) : null;
      if (!r?.success || r.data.ownerUid !== uid || r.data.agreementId !== e.agreementId) {
        throw new ErrorNegocio(["No encontramos ese registro."], {
          codigo: "registro_no_encontrado",
          recurso: { coleccion: COLLECTIONS.services, id: e.entryId },
        });
      }
      if (r.data.estado !== "registrado") {
        throw new ErrorNegocio(["Solo puedes eliminar registros que aún no envías a tu cliente."]);
      }
      const cabeza = await leerCabeza(tx, uid);
      tx.delete(ref);
      registrarEnTransaccion(
        tx,
        {
          ownerUid: uid,
          actor: { tipo: "usuario", id: uid },
          accion: "servicio.eliminar",
          recurso: { coleccion: COLLECTIONS.services, id: e.entryId },
          resultado: "ok",
          motivo: `agreementId=${e.agreementId}`,
        },
        cabeza,
      );
    });
  } catch (err) {
    return manejar(err, uid, "servicio.eliminar");
  }

  revalidatePath(`/honorarios/${e.agreementId}`);
  revalidatePath("/honorarios");
  return { estado: "ok", mensaje: "Registro eliminado." };
}
