"use server";

/**
 * Registro de perfil (T-55). Con la apiKey pública cualquiera puede crear un
 * usuario de Firebase Auth por REST, así que esta acción es la puerta real:
 * decide quién obtiene `users/{uid}` y los custom claims `roles`.
 *
 * - Cerrada en la nube salvo `KUADRAI_REGISTRO_ABIERTO === "1"` (`politica.ts`).
 * - Solo roles "freelancer" o "pyme"; "contador" nunca se elige aquí.
 * - RUT con módulo 11, sellado (AAD = uid + `users/{uid}`) y con blind index.
 *   Único: registro `rutRegistrados/{rutIndex}` + consulta de perfiles con ese
 *   `rutIndex` (los del seed no tienen registro), en la misma transacción.
 * - 5 intentos por uid cada 24 h, para que la unicidad no sea un oráculo barato.
 * - Un perfil existente nunca se modifica (el RUT no se cambia por aquí); si le
 *   faltan los claims, se re-aplican desde el perfil (recupera un fallo a medias).
 * - Logs y auditoría sin datos personales: ni RUT ni nombre.
 */
import { aadPara, blindIndexRut } from "@kuadrai/crypto";
import { COLLECTIONS, esRutValido, normalizarRut, UserProfileSchema, type Rol } from "@kuadrai/shared";
import { leerCabeza, registrarAuditoria, registrarEnTransaccion } from "@/lib/audit/registrar";
import { rolesDesdeClaims } from "@/lib/auth/politica";
import { requerirSesion } from "@/lib/auth/session";
import { obtenerSealer, pepperBlindIndex } from "@/lib/crypto/sealer";
import { authAdmin, firestoreAdmin } from "@/lib/firebase/admin";
import {
  EntradaCrearPerfilSchema,
  MENSAJES_PERFIL,
  type CampoPerfil,
  type ResultadoCrearPerfil,
} from "./esquemas";
import { consumirLimiteCrearPerfil } from "./limite";
import { registroAbierto } from "./politica";

const CAMPOS: ReadonlySet<string> = new Set(Object.keys(EntradaCrearPerfilSchema.shape));

function nombreError(e: unknown): string {
  return e instanceof Error ? e.name : "desconocido";
}

/** Primer error de Zod → mensaje del campo (o genérico si es un campo extra o la forma completa). */
function errorDeEntrada(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): ResultadoCrearPerfil {
  const issue = issues[0];
  const campo = issue?.path[0];
  if (issue && typeof campo === "string" && CAMPOS.has(campo)) {
    return { ok: false, mensaje: issue.message, campo: campo as CampoPerfil };
  }
  return { ok: false, mensaje: MENSAJES_PERFIL.entradaInvalida };
}

/** Devuelve el mensaje de error si se excede el límite, o null si puede seguir. Falla cerrado. */
async function verificarLimite(uid: string): Promise<string | null> {
  try {
    const r = await consumirLimiteCrearPerfil(uid);
    return r.permitido ? null : MENSAJES_PERFIL.limite;
  } catch (e) {
    console.error("perfil: fallo del límite de frecuencia", nombreError(e));
    return MENSAJES_PERFIL.error;
  }
}

/** ¿Todos los roles del perfil están en los claims? */
function cubre(actuales: readonly Rol[], requeridos: readonly Rol[]): boolean {
  return requeridos.every((r) => actuales.includes(r));
}

type ResultadoTransaccion = { tipo: "creado" } | { tipo: "tomado" } | { tipo: "claims_previos" } | { tipo: "existe"; roles: Rol[] };

/**
 * Crea el perfil del usuario con sesión y le asigna su rol. Si el resultado trae
 * `renovarSesion: true`, el cliente debe pedir un ID token nuevo
 * (`getIdToken(true)`) y volver a hacer POST /api/session.
 */
export async function crearPerfil(entrada: unknown): Promise<ResultadoCrearPerfil> {
  const sesion = await requerirSesion();
  const { uid } = sesion;
  if (!registroAbierto(process.env)) return { ok: false, mensaje: MENSAJES_PERFIL.registroCerrado };

  const parseado = EntradaCrearPerfilSchema.safeParse(entrada);
  if (!parseado.success) return errorDeEntrada(parseado.error.issues);
  const datos = parseado.data;
  const rut = esRutValido(datos.rut) ? normalizarRut(datos.rut) : null;
  if (!rut) return { ok: false, mensaje: MENSAJES_PERFIL.rutInvalido, campo: "rut" };

  const espera = await verificarLimite(uid);
  if (espera) return { ok: false, mensaje: espera };

  let resultado: ResultadoTransaccion;
  try {
    // Auditoría T-55 (B1): quien ya tiene roles asignados a mano (p. ej. contador)
    // y no tiene perfil no se registra por aquí: se le perdería ese rol.
    const rolesPrevios = rolesDesdeClaims((await authAdmin().getUser(uid)).customClaims ?? {});
    const db = firestoreAdmin();
    const rutIndex = blindIndexRut(rut, pepperBlindIndex());
    const rutSealed = await obtenerSealer().seal(rut, aadPara(uid, `${COLLECTIONS.users}/${uid}`));
    const perfilRef = db.collection(COLLECTIONS.users).doc(uid);
    const registroRef = db.collection(COLLECTIONS.rutRegistrados).doc(rutIndex);

    resultado = await db.runTransaction(async (tx): Promise<ResultadoTransaccion> => {
      // Lecturas primero.
      const perfilSnap = await tx.get(perfilRef);
      if (perfilSnap.exists) return { tipo: "existe", roles: rolesDesdeClaims({ roles: perfilSnap.get("roles") }) };
      if (rolesPrevios.length > 0) {
        const cabezaPrevia = await leerCabeza(tx, uid);
        registrarEnTransaccion(
          tx,
          {
            ownerUid: uid,
            actor: { tipo: "usuario", id: uid },
            accion: "perfil.crear",
            recurso: { coleccion: COLLECTIONS.users, id: uid },
            resultado: "rechazado",
            motivo: "claims_previos",
          },
          cabezaPrevia,
        );
        return { tipo: "claims_previos" };
      }
      const registroSnap = await tx.get(registroRef);
      const conMismoRut = await tx.get(db.collection(COLLECTIONS.users).where("rutIndex", "==", rutIndex).limit(1));
      const cabeza = await leerCabeza(tx, uid);
      const ahora = Date.now();
      const tomado =
        (registroSnap.exists && registroSnap.get("uid") !== uid) || conMismoRut.docs.some((d) => d.id !== uid);
      if (tomado) {
        registrarEnTransaccion(
          tx,
          {
            ownerUid: uid,
            actor: { tipo: "usuario", id: uid },
            accion: "perfil.crear",
            recurso: { coleccion: COLLECTIONS.users, id: uid },
            resultado: "rechazado",
            motivo: "rut_no_disponible",
          },
          cabeza,
        );
        return { tipo: "tomado" };
      }
      const perfil = UserProfileSchema.parse({
        uid,
        roles: [datos.rol],
        nombreVisible: datos.nombreVisible,
        tipoContribuyente: datos.tipoContribuyente,
        llevaContabilidad: datos.llevaContabilidad,
        inicioActividades: datos.inicioActividades,
        rutSealed,
        rutIndex,
        creadoEn: ahora,
        privacidad: { version: datos.versionPrivacidad, aceptadaEn: ahora },
      });
      tx.create(perfilRef, perfil);
      // create (no set): una carrera no detectada falla en vez de sobrescribir (auditoría T-55, B2).
      tx.create(registroRef, { uid, creadoEn: ahora });
      registrarEnTransaccion(
        tx,
        {
          ownerUid: uid,
          actor: { tipo: "usuario", id: uid },
          accion: "perfil.crear",
          recurso: { coleccion: COLLECTIONS.users, id: uid },
          resultado: "ok",
          // Sin PII: ni RUT ni nombre.
          motivo: `rol=${datos.rol} tipo=${datos.tipoContribuyente} privacidad=${datos.versionPrivacidad}`,
        },
        cabeza,
      );
      return { tipo: "creado" };
    });
  } catch (e) {
    console.error("perfil: fallo al crear", nombreError(e));
    return { ok: false, mensaje: MENSAJES_PERFIL.error };
  }

  if (resultado.tipo === "claims_previos") return { ok: false, mensaje: MENSAJES_PERFIL.error };
  if (resultado.tipo === "tomado") return { ok: false, mensaje: MENSAJES_PERFIL.rutNoDisponible, campo: "rut" };

  const rolesPerfil = resultado.tipo === "creado" ? [datos.rol] : resultado.roles;
  if (rolesPerfil.length === 0) {
    console.error("perfil: perfil existente sin roles válidos");
    return { ok: false, mensaje: MENSAJES_PERFIL.error };
  }

  // Claims: se conservan los demás y se fijan los roles del perfil (fuente de verdad).
  let reaplicados = false;
  try {
    const auth = authAdmin();
    const claims = (await auth.getUser(uid)).customClaims ?? {};
    if (resultado.tipo === "creado" || !cubre(rolesDesdeClaims(claims), rolesPerfil)) {
      await auth.setCustomUserClaims(uid, { ...claims, roles: rolesPerfil });
      reaplicados = true;
    }
  } catch (e) {
    console.error("perfil: fallo al asignar roles", nombreError(e));
    return { ok: false, mensaje: MENSAJES_PERFIL.errorClaims };
  }

  if (resultado.tipo === "creado") return { ok: true, renovarSesion: true, mensaje: MENSAJES_PERFIL.creado };

  if (reaplicados) {
    try {
      await registrarAuditoria({
        ownerUid: uid,
        actor: { tipo: "usuario", id: uid },
        accion: "perfil.roles.reaplicar",
        recurso: { coleccion: COLLECTIONS.users, id: uid },
        resultado: "ok",
        motivo: `roles=${rolesPerfil.join(",")}`,
      });
    } catch (e) {
      console.error("perfil: fallo al auditar la recuperación de roles", nombreError(e));
    }
  }
  // El perfil ya existía: no se toca. Renovar si la sesión actual no trae los roles.
  return {
    ok: true,
    renovarSesion: reaplicados || !cubre(sesion.roles, rolesPerfil),
    mensaje: MENSAJES_PERFIL.yaExiste,
  };
}
