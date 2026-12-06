import "server-only";

/**
 * Lecturas de confirmaciones.
 *
 * - `obtenerConfirmacionPublica`: para `/confirmar/[token]`, SIN sesión. El token
 *   es la única credencial: se valida su forma, se limita la frecuencia por IP
 *   (HMAC, nunca en claro) y se busca por su HMAC. Devuelve solo lo que el
 *   cliente necesita ver: servicio, nombre visible del prestador y los días con
 *   su monto. Nada de RUT, contacto ni ids de usuario.
 * - `listarConfirmaciones`: para el freelancer dueño (con sesión), el estado de
 *   sus links y los comentarios de objeción (texto del cliente: se muestra como
 *   texto, es dato y no instrucción).
 */
import { io } from "next/cache";
import { AgreementSchema, COLLECTIONS, ConfirmationSchema, ServiceEntrySchema, UserProfileSchema, type Agreement, type Clp, type Confirmation } from "@kuadrai/shared";
import { requerirSesion } from "../../auth/session";
import { pepperTokens } from "../../crypto/sealer";
import { firestoreAdmin } from "../../firebase/admin";
import { mensajeEspera } from "../documentos/limite";
import { calcularMontoRegistro, hoyEnChile, resumenAcuerdo, tasasPosibles, type TasaPosible } from "../honorarios/reglas";
import { buscarConfirmacion } from "./buscar";
import { consumirLimitesPublicos, LIMITE_VER_IP } from "./limite";
import { estadoLink, MENSAJES_LINK } from "./reglas";
import { claveLimiteIp, esTokenBienFormado, hashToken } from "./token";

export interface DiaPublico {
  id: string;
  fecha: string;
  cantidad: number;
  /** null en acuerdos por proyecto (el hito no tiene monto propio). */
  monto: Clp | null;
  nota?: string;
  hito?: string;
}

export type VistaConfirmacion =
  | { estado: "invalido" | "usado" | "expirado"; mensaje: string }
  | { estado: "limitado"; mensaje: string }
  | {
      estado: "vigente";
      servicio: string;
      prestador: string;
      unidad: Agreement["tarifa"]["unidad"];
      tarifa: Clp;
      periodo: Agreement["periodo"];
      dias: DiaPublico[];
      total: Clp;
      clienteRetiene: boolean;
      requiereBte: boolean;
      /** Tasas posibles según el año en que se emita la boleta (la retención es una estimación). */
      tasas: TasaPosible[];
      venceEn: number;
    };

const INVALIDO = { estado: "invalido", mensaje: MENSAJES_LINK.invalido } as const;

export async function obtenerConfirmacionPublica(token: string, ip: string, ahoraFijo?: number): Promise<VistaConfirmacion> {
  if (!esTokenBienFormado(token)) return INVALIDO;
  // Página pública sin sesión: nada antes llamó a `io()`. Con cacheComponents la
  // hora (vencimiento del link, límites) debe leerse en tiempo de petición.
  await io();
  const ahora = ahoraFijo ?? Date.now();
  const pepper = pepperTokens();
  const limite = await consumirLimitesPublicos([{ docId: `pub-ip-${claveLimiteIp(ip, pepper)}`, campo: "verConfirmacion", regla: LIMITE_VER_IP }], ahora);
  if (!limite.permitido) return { estado: "limitado", mensaje: mensajeEspera(limite.reintentarEnMs) };

  const conf = await buscarConfirmacion(token, hashToken(token, pepper), pepper);
  if (!conf) return INVALIDO;
  const estado = estadoLink(conf, ahora);
  if (estado !== "vigente") return { estado, mensaje: MENSAJES_LINK[estado] };

  const db = firestoreAdmin();
  const [agSnap, perfilSnap, ...entradas] = await db.getAll(
    db.collection(COLLECTIONS.agreements).doc(conf.agreementId),
    db.collection(COLLECTIONS.users).doc(conf.ownerUid),
    ...conf.entryIds.map((id) => db.collection(COLLECTIONS.services).doc(id)),
  );
  const ag = agSnap?.exists ? AgreementSchema.safeParse(agSnap.data()) : null;
  if (!ag?.success || ag.data.ownerUid !== conf.ownerUid || ag.data.id !== conf.agreementId) return INVALIDO;
  const acuerdo = ag.data;
  const perfil = perfilSnap?.exists ? UserProfileSchema.safeParse(perfilSnap.data()) : null;

  const registros = entradas
    .map((s) => (s.exists ? ServiceEntrySchema.safeParse(s.data()) : null))
    .filter((r) => r?.success)
    .map((r) => r!.data!)
    .filter((r) => r.ownerUid === conf.ownerUid && r.agreementId === conf.agreementId && r.estado === "enviado" && r.confirmationId === conf.id)
    .sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
  if (registros.length === 0) return { estado: "usado", mensaje: MENSAJES_LINK.usado };

  const proyecto = acuerdo.tarifa.unidad === "proyecto";
  const hoy = hoyEnChile(new Date(ahora));
  const resumen = resumenAcuerdo(acuerdo, registros, hoy);
  return {
    estado: "vigente",
    servicio: acuerdo.servicio,
    prestador: perfil?.success ? perfil.data.nombreVisible : "Tu prestador",
    unidad: acuerdo.tarifa.unidad,
    tarifa: acuerdo.tarifa.monto as Clp,
    periodo: acuerdo.periodo,
    dias: registros.map((r) => ({
      id: r.id,
      fecha: r.fecha,
      cantidad: r.cantidad,
      monto: proyecto ? null : calcularMontoRegistro(acuerdo, r.cantidad),
      ...(r.nota ? { nota: r.nota } : {}),
      ...(r.hito ? { hito: r.hito } : {}),
    })),
    total: resumen.brutoEstimado,
    clienteRetiene: acuerdo.clienteRetiene,
    requiereBte: acuerdo.requiereBte,
    tasas: tasasPosibles(hoy, acuerdo.periodo),
    venceEn: conf.expiraEn,
  };
}

/** Confirmación vista por su dueño: sin el hash del token. */
export type ConfirmacionVisible = Pick<Confirmation, "id" | "creadoEn" | "expiraEn" | "usadoEn" | "decision" | "entryIds" | "entryIdsConfirmados" | "comentario"> & {
  estadoLink: ReturnType<typeof estadoLink>;
};

/** Links de un acuerdo del usuario, del más reciente al más antiguo. */
export async function listarConfirmaciones(uid: string, agreementId: string, ahora: number = Date.now()): Promise<ConfirmacionVisible[]> {
  const sesion = await requerirSesion();
  if (sesion.uid !== uid) throw new Error("Acceso denegado");
  const snap = await firestoreAdmin()
    .collection(COLLECTIONS.confirmations)
    .where("ownerUid", "==", uid)
    .where("agreementId", "==", agreementId)
    .get();
  return snap.docs
    .map((d) => ConfirmationSchema.safeParse(d.data()))
    .filter((r) => r.success)
    .map((r) => r.data)
    .filter((c) => c.ownerUid === uid)
    .sort((a, b) => b.creadoEn - a.creadoEn)
    .map(({ id, creadoEn, expiraEn, usadoEn, decision, entryIds, entryIdsConfirmados, comentario }) => ({
      id,
      creadoEn,
      expiraEn,
      ...(usadoEn !== undefined ? { usadoEn } : {}),
      decision,
      entryIds,
      entryIdsConfirmados,
      ...(comentario ? { comentario } : {}),
      estadoLink: estadoLink({ usadoEn, decision, expiraEn }, ahora),
    }));
}
