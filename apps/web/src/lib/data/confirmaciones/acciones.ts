"use server";

/**
 * "Enviar al cliente" (freelancer, §6.3, T-18): genera un link de un solo uso
 * para que el cliente confirme u objete los días elegidos, sin crear cuenta.
 *
 * - `requerirSesion()` y rol freelancer; entrada con Zod estricto.
 * - Límite de 20 links por hora en `rateLimits/{uid}` (merge de su campo).
 * - UNA transacción: valida acuerdo y registros, crea `confirmations/{id}` con
 *   SOLO el HMAC del token y `expiraEn` a 7 días, pasa los registros a
 *   "enviado" con su `confirmationId` y deja `confirmacion.enviar` en auditoría.
 * - Reenviar un día "enviado" anula el link anterior si no se usó (vence ahora).
 *
 * kuadrAI no envía correos ni mensajes: devuelve el link y el freelancer lo comparte.
 * El token solo viaja en la respuesta; nunca se loguea ni se guarda en claro.
 */
import "server-only";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { AgreementSchema, COLLECTIONS, ConfirmationSchema, ServiceEntrySchema, type Confirmation } from "@kuadrai/shared";
import { leerCabeza, registrarAuditoria, registrarEnTransaccion } from "../../audit/registrar";
import { requerirSesion } from "../../auth/session";
import { pepperTokens } from "../../crypto/sealer";
import { firestoreAdmin } from "../../firebase/admin";
import { mensajeEspera } from "../documentos/limite";
import { EntradaEnviarSchema, type EntradaEnviar, type EstadoEnvio } from "./esquemas";
import { consumirLimiteEnvio } from "./limite";
import { estadoLink } from "./reglas";
import { generarToken, hashToken, rutaConfirmacion, VIGENCIA_TOKEN_MS } from "./token";

const ACCION = "confirmacion.enviar";
const ERROR_GENERICO: EstadoEnvio = { estado: "error", errores: ["No pudimos generar el link. Inténtalo de nuevo en un momento."] };

class ErrorNegocio extends Error {
  constructor(
    readonly mensajes: string[],
    readonly rechazo?: { codigo: string; recurso: { coleccion: string; id: string } },
  ) {
    super("negocio");
  }
}

async function auditarRechazo(uid: string, recurso: { coleccion: string; id: string }, codigo: string): Promise<void> {
  try {
    await registrarAuditoria({ ownerUid: uid, actor: { tipo: "usuario", id: uid }, accion: ACCION, recurso, resultado: "rechazado", motivo: `codigo=${codigo}` });
  } catch (e) {
    console.error("[confirmaciones] auditoría de rechazo falló", e instanceof Error ? e.name : "desconocido");
  }
}

export async function enviarAlCliente(_previo: EstadoEnvio, entrada: EntradaEnviar): Promise<EstadoEnvio> {
  const sesion = await requerirSesion();
  const uid = sesion.uid;
  if (!sesion.roles.includes("freelancer")) {
    await auditarRechazo(uid, { coleccion: COLLECTIONS.confirmations, id: "nuevo" }, "rol_no_freelancer");
    return { estado: "error", errores: ["Esta acción es para quien presta servicios a honorarios (rol freelancer)."] };
  }
  const parsed = EntradaEnviarSchema.safeParse(entrada);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { estado: "error", errores: [issue?.code === "unrecognized_keys" || !issue ? "El formulario trae datos que no corresponden." : issue.message] };
  }
  const e = parsed.data;

  let limite;
  try {
    limite = await consumirLimiteEnvio(uid);
  } catch (err) {
    console.error(`[confirmaciones] ${ACCION} límite falló`, err instanceof Error ? err.name : "desconocido");
    return ERROR_GENERICO;
  }
  if (!limite.permitido) return { estado: "error", errores: [mensajeEspera(limite.reintentarEnMs)] };

  const db = firestoreAdmin();
  const id = `conf-${randomUUID()}`;
  const token = generarToken();
  let tokenHash: string;
  try {
    tokenHash = hashToken(token, pepperTokens());
  } catch (err) {
    console.error(`[confirmaciones] ${ACCION} sin pepper`, err instanceof Error ? err.name : "desconocido");
    return ERROR_GENERICO;
  }

  let venceEn = 0;
  try {
    await db.runTransaction(async (tx) => {
      const agRef = db.collection(COLLECTIONS.agreements).doc(e.agreementId);
      const agSnap = await tx.get(agRef);
      const ag = agSnap.exists ? AgreementSchema.safeParse(agSnap.data()) : null;
      if (!ag?.success || ag.data.ownerUid !== uid || ag.data.freelancerUid !== uid) {
        throw new ErrorNegocio(["No encontramos ese acuerdo."], { codigo: "acuerdo_no_encontrado", recurso: { coleccion: COLLECTIONS.agreements, id: e.agreementId } });
      }
      if (ag.data.estado !== "activo" && ag.data.estado !== "cerrado") {
        throw new ErrorNegocio(["Este acuerdo no está vigente: no se pueden enviar días a confirmar."]);
      }

      const refs = e.entryIds.map((x) => db.collection(COLLECTIONS.services).doc(x));
      const snaps = await tx.getAll(...refs);
      const registros = snaps.map((s) => (s.exists ? ServiceEntrySchema.safeParse(s.data()) : null));
      if (registros.some((r) => !r?.success || r.data.ownerUid !== uid || r.data.agreementId !== e.agreementId)) {
        throw new ErrorNegocio(["Algunos días ya no existen o no son de este acuerdo. Recarga la página."], {
          codigo: "registro_no_encontrado",
          recurso: { coleccion: COLLECTIONS.agreements, id: e.agreementId },
        });
      }
      const validos = registros.map((r) => r!.data!);
      if (validos.some((r) => r.estado !== "registrado" && r.estado !== "enviado")) {
        throw new ErrorNegocio(["Solo puedes enviar días registrados o reenviar los que esperan confirmación."]);
      }

      // Reenvío: los links anteriores aún vigentes se anulan (vencen ahora).
      const anteriores = [...new Set(validos.map((r) => r.confirmationId).filter((x): x is string => Boolean(x)))];
      const confSnaps = anteriores.length > 0 ? await tx.getAll(...anteriores.map((x) => db.collection(COLLECTIONS.confirmations).doc(x))) : [];
      const cabeza = await leerCabeza(tx, uid);

      const ahora = Date.now();
      venceEn = ahora + VIGENCIA_TOKEN_MS;
      for (const s of confSnaps) {
        const c = s.exists ? ConfirmationSchema.safeParse(s.data()) : null;
        if (c?.success && c.data.ownerUid === uid && estadoLink(c.data, ahora) === "vigente") {
          tx.update(db.collection(COLLECTIONS.confirmations).doc(c.data.id), { expiraEn: ahora, actualizadoEn: ahora });
        }
      }
      const conf: Confirmation = ConfirmationSchema.parse({
        id,
        ownerUid: uid,
        creadoEn: ahora,
        actualizadoEn: ahora,
        agreementId: e.agreementId,
        entryIds: e.entryIds,
        tokenHash,
        expiraEn: venceEn,
        decision: "pendiente",
        entryIdsConfirmados: [],
      });
      tx.create(db.collection(COLLECTIONS.confirmations).doc(id), conf);
      for (const ref of refs) tx.update(ref, { estado: "enviado", confirmationId: id, actualizadoEn: ahora });
      registrarEnTransaccion(
        tx,
        {
          ownerUid: uid,
          actor: { tipo: "usuario", id: uid },
          accion: ACCION,
          recurso: { coleccion: COLLECTIONS.confirmations, id },
          resultado: "ok",
          motivo: `agreementId=${e.agreementId};registros=${e.entryIds.length};linksPrevios=${anteriores.length}`,
        },
        cabeza,
      );
    });
  } catch (err) {
    if (err instanceof ErrorNegocio) {
      if (err.rechazo) await auditarRechazo(uid, err.rechazo.recurso, err.rechazo.codigo);
      return { estado: "error", errores: err.mensajes };
    }
    console.error(`[confirmaciones] ${ACCION} falló`, err instanceof Error ? err.name : "desconocido");
    return ERROR_GENERICO;
  }

  revalidatePath(`/honorarios/${e.agreementId}`);
  revalidatePath("/honorarios");
  return {
    estado: "ok",
    mensaje: "Listo: copia el link y compártelo con tu cliente. Sirve una sola vez y vence en 7 días.",
    enlace: rutaConfirmacion(token),
    venceEn,
    enviados: e.entryIds.length,
  };
}
