"use server";

/**
 * Decisión del cliente en `/confirmar/[token]` (§6.3, T-18). Pública y SIN
 * cuenta: no usa `requerirSesion`, la credencial es el token de un solo uso.
 *
 * 1. Valida forma del token y entrada (Zod estricto; comentario de máx. 1000
 *    caracteres sin control ni bidi).
 * 2. Límite de frecuencia por IP y por token (HMAC, nada en claro), en una
 *    transacción aparte: un intento bloqueado no toca la confirmación.
 * 3. UNA transacción: busca por el HMAC, compara en tiempo constante, exige que
 *    no esté usada ni vencida, marca `usadoEn` y la decisión, pasa los registros
 *    a "confirmado" u "objetado" con su `confirmationId` y deja
 *    `confirmacion.decidir` en la cadena del freelancer (actor "sistema": el
 *    cliente no tiene cuenta). El motivo lleva solo conteos, sin PII ni el comentario.
 *
 * Concurrencia: las transacciones del Admin SDK bloquean lo que leen, así que
 * dos decisiones con el mismo link se serializan y la segunda ve `usadoEn`.
 * El token nunca se loguea.
 */
import "server-only";
import { headers } from "next/headers";
import { AgreementSchema, COLLECTIONS, ServiceEntrySchema, type Confirmation } from "@kuadrai/shared";
import { z } from "zod";
import { leerCabeza, registrarAuditoria, registrarEnTransaccion } from "../../audit/registrar";
import { pepperTokens } from "../../crypto/sealer";
import { firestoreAdmin } from "../../firebase/admin";
import { mensajeEspera } from "../documentos/limite";
import { buscarConfirmacion } from "./buscar";
import { EntradaDecisionSchema, TokenSchema, type EntradaDecision, type EstadoDecision } from "./esquemas";
import { consumirLimitesPublicos, LIMITE_DECIDIR_IP, LIMITE_DECIDIR_TOKEN } from "./limite";
import { ipDelCliente } from "./red";
import { estadoLink, MENSAJES_LINK, planificarDecision, registrosVigentes } from "./reglas";
import { claveLimiteIp, claveLimiteToken, hashToken } from "./token";

const ACCION = "confirmacion.decidir";
const ACTOR = { tipo: "sistema", id: "link-confirmacion" } as const;
const ERROR_GENERICO: EstadoDecision = { estado: "error", errores: ["No pudimos guardar tu respuesta. Inténtalo de nuevo en un momento."] };

const EntradaSchema = z.object({ token: TokenSchema, decision: EntradaDecisionSchema }).strict();

/** Rechazo de negocio; con `conf`, se audita en la cadena del freelancer. */
class ErrorLink extends Error {
  constructor(
    readonly mensaje: string,
    readonly codigo: string,
    readonly conf?: Pick<Confirmation, "id" | "ownerUid">,
  ) {
    super("link");
  }
}

async function auditarRechazo(conf: Pick<Confirmation, "id" | "ownerUid">, codigo: string): Promise<void> {
  try {
    await registrarAuditoria({
      ownerUid: conf.ownerUid,
      actor: ACTOR,
      accion: ACCION,
      recurso: { coleccion: COLLECTIONS.confirmations, id: conf.id },
      resultado: "rechazado",
      motivo: `codigo=${codigo}`,
    });
  } catch (e) {
    console.error("[confirmaciones] auditoría de rechazo falló", e instanceof Error ? e.name : "desconocido");
  }
}

export async function decidirConfirmacion(_previo: EstadoDecision, entrada: { token: string; decision: EntradaDecision }): Promise<EstadoDecision> {
  const parsed = EntradaSchema.safeParse(entrada);
  if (!parsed.success) {
    const enToken = parsed.error.issues.some((i) => i.path[0] === "token");
    if (enToken) return { estado: "error", errores: [MENSAJES_LINK.invalido] };
    const issue = parsed.error.issues[0];
    return { estado: "error", errores: [issue?.code === "unrecognized_keys" || !issue ? "El formulario trae datos que no corresponden." : issue.message] };
  }
  const { token, decision } = parsed.data;

  let pepper: string;
  try {
    pepper = pepperTokens();
    const ip = ipDelCliente((await headers()).get("x-forwarded-for"));
    const limite = await consumirLimitesPublicos([
      { docId: `pub-ip-${claveLimiteIp(ip, pepper)}`, campo: "decidirConfirmacion", regla: LIMITE_DECIDIR_IP },
      { docId: `pub-tk-${claveLimiteToken(token, pepper)}`, campo: "decidirConfirmacion", regla: LIMITE_DECIDIR_TOKEN },
    ]);
    if (!limite.permitido) return { estado: "error", errores: [mensajeEspera(limite.reintentarEnMs)] };
  } catch (e) {
    console.error(`[confirmaciones] ${ACCION} límite falló`, e instanceof Error ? e.name : "desconocido");
    return ERROR_GENERICO;
  }

  const db = firestoreAdmin();
  const tokenHash = hashToken(token, pepper);
  let resultado: { confirmados: number; objetados: number };
  try {
    resultado = await db.runTransaction(async (tx) => {
      const conf = await buscarConfirmacion(token, tokenHash, pepper, tx);
      if (!conf) throw new ErrorLink(MENSAJES_LINK.invalido, "invalido");
      const ahora = Date.now();
      const estado = estadoLink(conf, ahora);
      if (estado !== "vigente") throw new ErrorLink(MENSAJES_LINK[estado], estado === "usado" ? "ya_usado" : "expirado", conf);

      const agSnap = await tx.get(db.collection(COLLECTIONS.agreements).doc(conf.agreementId));
      const ag = agSnap.exists ? AgreementSchema.safeParse(agSnap.data()) : null;
      if (!ag?.success || ag.data.ownerUid !== conf.ownerUid) throw new ErrorLink(MENSAJES_LINK.invalido, "acuerdo_no_encontrado", conf);
      if (ag.data.estado !== "activo" && ag.data.estado !== "cerrado") {
        throw new ErrorLink("Este acuerdo ya no está vigente: no se pueden confirmar días.", "acuerdo_no_vigente", conf);
      }

      const refs = conf.entryIds.map((id) => db.collection(COLLECTIONS.services).doc(id));
      const snaps = await tx.getAll(...refs);
      const registros = snaps
        .map((s) => (s.exists ? ServiceEntrySchema.safeParse(s.data()) : null))
        .filter((r) => r?.success)
        .map((r) => r!.data!);
      const plan = planificarDecision(registrosVigentes(conf, registros), decision.tipo === "confirmar" ? { tipo: "confirmar", entryIds: decision.entryIds } : { tipo: "objetar" });
      if (!plan.ok) throw new ErrorLink(plan.mensaje, plan.codigo, conf);
      const cabeza = await leerCabeza(tx, conf.ownerUid);

      const comentario = decision.comentario?.trim();
      tx.update(db.collection(COLLECTIONS.confirmations).doc(conf.id), {
        usadoEn: ahora,
        decision: plan.decision,
        entryIdsConfirmados: plan.confirmados,
        ...(comentario ? { comentario } : {}),
        actualizadoEn: ahora,
      });
      for (const id of plan.confirmados) tx.update(db.collection(COLLECTIONS.services).doc(id), { estado: "confirmado", confirmationId: conf.id, actualizadoEn: ahora });
      for (const id of plan.objetados) tx.update(db.collection(COLLECTIONS.services).doc(id), { estado: "objetado", confirmationId: conf.id, actualizadoEn: ahora });
      registrarEnTransaccion(
        tx,
        {
          ownerUid: conf.ownerUid,
          actor: ACTOR,
          accion: ACCION,
          recurso: { coleccion: COLLECTIONS.confirmations, id: conf.id },
          resultado: "ok",
          motivo: `decision=${plan.decision};confirmados=${plan.confirmados.length};objetados=${plan.objetados.length};comentario=${comentario ? "si" : "no"}`,
        },
        cabeza,
      );
      return { confirmados: plan.confirmados.length, objetados: plan.objetados.length };
    });
  } catch (e) {
    if (e instanceof ErrorLink) {
      if (e.conf) await auditarRechazo(e.conf, e.codigo);
      return { estado: "error", errores: [e.mensaje] };
    }
    console.error(`[confirmaciones] ${ACCION} falló`, e instanceof Error ? e.name : "desconocido");
    return ERROR_GENERICO;
  }

  const { confirmados, objetados } = resultado;
  const mensaje =
    objetados === 0
      ? "¡Gracias! Confirmaste todo. El prestador lo verá en kuadrAI."
      : confirmados === 0
        ? "Listo: objetaste los días. El prestador verá tu comentario en kuadrAI."
        : `Listo: confirmaste ${confirmados} y objetaste ${objetados}. El prestador lo verá en kuadrAI.`;
  return { estado: "ok", mensaje, confirmados, objetados };
}
