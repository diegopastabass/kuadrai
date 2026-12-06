"use server";

import "server-only";
import { randomUUID } from "node:crypto";
import { refresh } from "next/cache";
import { z } from "zod";
import {
  AlcanceOpenFinanceSchema,
  COLLECTIONS,
  ConsentSchema,
  VigenciaConsentimientoSchema,
  type Consent,
} from "@kuadrai/shared";
import { requerirSesion } from "@/lib/auth/session";
import { leerCabeza, registrarEnTransaccion } from "@/lib/audit/registrar";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { ClaveFinalidadSchema, ConsentIdSchema, FINALIDADES, FINALIDAD_SOLICITUD_RECHAZADA, INSTITUCION_MOCK } from "./catalogo";
import { obtenerResumenCuentas, type ResumenCuentas } from "./consentimientos";
import { proveedorFinanzasAbiertas } from "./proveedor";
import { calcularVigenteHasta, hoySantiago } from "./vigencia";

/**
 * Server Actions del consentimiento de finanzas abiertas (NCG 569).
 * Todas: `requerirSesion()` → Zod → transacción con su evento de auditoría.
 * La auditoría lleva ids y códigos, nunca datos personales.
 */

export type CampoSolicitud = "alcances" | "finalidad" | "vigencia";

export type ResultadoConsentimiento =
  | { ok: true; mensaje: string }
  | { ok: false; mensaje: string; errores?: Partial<Record<CampoSolicitud, string>> };

const AlcancesSchema = z
  .array(AlcanceOpenFinanceSchema)
  .min(1, "Elige al menos un dato.")
  .max(3)
  .transform((a) => [...new Set(a)]);

const OtorgarSchema = z.object({
  alcances: AlcancesSchema,
  finalidad: ClaveFinalidadSchema,
  vigencia: VigenciaConsentimientoSchema,
}).strict(); // Claves extra (ownerUid, estado…) se rechazan, no se ignoran.

/** "No autorizar" no exige elegir nada: nadie debe completar un formulario para decir que no. */
const RechazarSchema = z.object({
  alcances: z.array(AlcanceOpenFinanceSchema).max(3).optional(),
  finalidad: ClaveFinalidadSchema.optional(),
}).strict();

const MENSAJES_CAMPO: Record<CampoSolicitud, string> = {
  alcances: "Elige al menos un dato que quieras compartir.",
  finalidad: "Elige para qué quieres usar tus datos.",
  vigencia: "Elige por cuánto tiempo.",
};

function erroresDe(error: z.ZodError): Partial<Record<CampoSolicitud, string>> {
  const errores: Partial<Record<CampoSolicitud, string>> = {};
  for (const issue of error.issues) {
    const campo = issue.path[0];
    if (campo === "alcances" || campo === "finalidad" || campo === "vigencia") errores[campo] = MENSAJES_CAMPO[campo];
  }
  return errores;
}

const coleccion = () => firestoreAdmin().collection(COLLECTIONS.consents);

export async function otorgarConsentimiento(entrada: unknown): Promise<ResultadoConsentimiento> {
  const { uid } = await requerirSesion("/finanzas-abiertas");
  const r = OtorgarSchema.safeParse(entrada);
  if (!r.success) return { ok: false, mensaje: "Revisa la solicitud: faltan datos por elegir.", errores: erroresDe(r.error) };

  const ahora = Date.now();
  const hoy = hoySantiago(new Date(ahora));
  const id = `of-${randomUUID()}`;
  const consent: Consent = ConsentSchema.parse({
    id,
    ownerUid: uid,
    creadoEn: ahora,
    actualizadoEn: ahora,
    tipo: "open_finance",
    institucion: INSTITUCION_MOCK,
    finalidad: FINALIDADES[r.data.finalidad],
    datos: r.data.alcances,
    vigenteHasta: calcularVigenteHasta(r.data.vigencia, hoy),
    estado: "autorizado",
    otorgadoEn: ahora,
  } satisfies Consent);

  const db = firestoreAdmin();
  await db.runTransaction(async (tx) => {
    const cabeza = await leerCabeza(tx, uid);
    tx.create(coleccion().doc(id), consent);
    registrarEnTransaccion(
      tx,
      {
        ownerUid: uid,
        actor: { tipo: "usuario", id: uid },
        accion: "consentimiento.otorgar",
        recurso: { coleccion: COLLECTIONS.consents, id },
        resultado: "ok",
        motivo: `alcances=${r.data.alcances.join(",")};vigencia=${r.data.vigencia};finalidad=${r.data.finalidad}`,
      },
      cabeza,
    );
  });
  refresh();
  return { ok: true, mensaje: "Listo: autorizaste el acceso. Puedes revocarlo cuando quieras." };
}

export async function rechazarConsentimiento(entrada: unknown): Promise<ResultadoConsentimiento> {
  const { uid } = await requerirSesion("/finanzas-abiertas");
  const r = RechazarSchema.safeParse(entrada ?? {});
  if (!r.success) return { ok: false, mensaje: "No pudimos registrar tu respuesta. Intenta de nuevo." };

  const ahora = Date.now();
  const hoy = hoySantiago(new Date(ahora));
  const id = `of-${randomUUID()}`;
  const alcances = r.data.alcances && r.data.alcances.length > 0 ? [...new Set(r.data.alcances)] : [...AlcanceOpenFinanceSchema.options];
  const consent: Consent = ConsentSchema.parse({
    id,
    ownerUid: uid,
    creadoEn: ahora,
    actualizadoEn: ahora,
    tipo: "open_finance",
    institucion: INSTITUCION_MOCK,
    finalidad: r.data.finalidad ? FINALIDADES[r.data.finalidad] : FINALIDAD_SOLICITUD_RECHAZADA,
    datos: alcances,
    // Sin vigencia: nunca dio acceso. Se fija en hoy para cumplir el esquema.
    vigenteHasta: hoy,
    estado: "rechazado",
  } satisfies Consent);

  await firestoreAdmin().runTransaction(async (tx) => {
    const cabeza = await leerCabeza(tx, uid);
    tx.create(coleccion().doc(id), consent);
    registrarEnTransaccion(
      tx,
      {
        ownerUid: uid,
        actor: { tipo: "usuario", id: uid },
        accion: "consentimiento.rechazar",
        recurso: { coleccion: COLLECTIONS.consents, id },
        resultado: "ok",
      },
      cabeza,
    );
  });
  refresh();
  return { ok: true, mensaje: "Entendido: no autorizaste el acceso. Puedes seguir usando kuadrAI igual." };
}

export async function revocarConsentimiento(consentId: unknown): Promise<ResultadoConsentimiento> {
  const { uid } = await requerirSesion("/finanzas-abiertas");
  const r = ConsentIdSchema.safeParse(consentId);
  if (!r.success) return { ok: false, mensaje: "No encontramos ese consentimiento." };
  const id = r.data;

  const db = firestoreAdmin();
  const resultado = await db.runTransaction(async (tx): Promise<"ok" | "no_encontrado" | "no_revocable"> => {
    const cabeza = await leerCabeza(tx, uid);
    const snap = await tx.get(coleccion().doc(id));
    const c = ConsentSchema.safeParse(snap.data());
    // Mismo resultado si no existe o es de otra persona.
    if (!snap.exists || !c.success || c.data.ownerUid !== uid || c.data.tipo !== "open_finance") return "no_encontrado";
    if (c.data.estado !== "autorizado" && c.data.estado !== "pendiente") return "no_revocable";
    const ahora = Date.now();
    tx.update(snap.ref, { estado: "revocado", revocadoEn: ahora, actualizadoEn: ahora });
    registrarEnTransaccion(
      tx,
      {
        ownerUid: uid,
        actor: { tipo: "usuario", id: uid },
        accion: "consentimiento.revocar",
        recurso: { coleccion: COLLECTIONS.consents, id },
        resultado: "ok",
      },
      cabeza,
    );
    return "ok";
  });

  if (resultado === "no_encontrado") return { ok: false, mensaje: "No encontramos ese consentimiento." };
  if (resultado === "no_revocable") return { ok: false, mensaje: "Ese consentimiento ya no está activo." };

  // El acceso ya quedó cortado: el verificador lee "revocado" en Firestore. El mock no guarda
  // datos traídos, así que su revocar no tiene nada que borrar.
  // TODO(T-40e): cuando se persistan saldos o movimientos en Firestore, borrarlos aquí
  // (en la misma transacción o en un job idempotente auditado).
  await proveedorFinanzasAbiertas(uid).revocar(id);
  refresh();
  return { ok: true, mensaje: "Revocado: kuadrAI ya no puede leer esos datos." };
}

/**
 * "Ver mis datos": único punto que lee datos bancarios (mock). Es una acción
 * explícita de la persona, no ocurre al cargar ni al recargar la página. Cada
 * llamada queda auditada como `consentimiento.usar` y consume los de un solo uso.
 */
export async function verMisDatos(consentId: unknown): Promise<ResumenCuentas> {
  const { uid } = await requerirSesion("/finanzas-abiertas");
  const r = ConsentIdSchema.safeParse(consentId);
  if (!r.success) return { ok: false, motivo: "inexistente" };
  const resumen = await obtenerResumenCuentas(uid, r.data);
  // Si se consumió un permiso de un solo uso, el panel debe mostrarlo expirado.
  if (resumen.ok && resumen.consumido) refresh();
  return resumen;
}
