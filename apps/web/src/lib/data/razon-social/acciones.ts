"use server";

/**
 * Server Actions de razón social por RUT (T-41). Solo datos propios del
 * usuario + validación: sin scraping del SII ni de terceros, sin proveedores
 * pagados. Cada acción llama `requerirSesion()` (DAL), valida con
 * `z.strictObject` y consume el límite de 30 por minuto. Logs y auditoría sin
 * datos personales; nunca se devuelve el RUT de otras contrapartes.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { aadPara, blindIndexRut } from "@kuadrai/crypto";
import { COLLECTIONS, CounterpartySchema } from "@kuadrai/shared";
import {
  DatosPropiosAdapter,
  MAX_RAZON_SOCIAL,
  normalizarRazonSocial,
  pareceRazonSocial,
  RutInvalidoError,
  validarRut,
} from "@kuadrai/integrations/razon-social";
import { leerCabeza, registrarEnTransaccion } from "@/lib/audit/registrar";
import { requerirSesion } from "@/lib/auth/session";
import { obtenerSealer, pepperBlindIndex } from "@/lib/crypto/sealer";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { mensajeEspera } from "@/lib/data/documentos/limite";
import { crearLectorFirestore } from "./lector";
import { consumirLimiteRazonSocial } from "./limite";
import { MENSAJES_RAZON_SOCIAL, type ResultadoBuscarRazonSocial, type ResultadoConfirmarRazonSocial } from "./tipos";

const RUTA = "/boletas/nueva";
const MAX_LARGO_RUT = 20;

const BuscarSchema = z.strictObject({ rut: z.string().max(MAX_LARGO_RUT) });
// Máximo exacto: se rechaza en vez de truncar en silencio un nombre que el usuario confirma.
const ConfirmarSchema = z.strictObject({ rut: z.string().max(MAX_LARGO_RUT), razonSocial: z.string().max(MAX_RAZON_SOCIAL) });

const indexar = (rut: string) => blindIndexRut(rut, pepperBlindIndex());

/** Devuelve el mensaje de espera si se excede el límite, o null si puede seguir. Falla cerrado. */
async function verificarLimite(uid: string): Promise<string | null> {
  try {
    const r = await consumirLimiteRazonSocial(uid);
    return r.permitido ? null : mensajeEspera(r.reintentarEnMs);
  } catch (e) {
    console.error("razon-social: fallo del límite de frecuencia", e instanceof Error ? e.name : "desconocido");
    return MENSAJES_RAZON_SOCIAL.errorBuscar;
  }
}

/** Busca la razón social del RUT en los datos propios del usuario. Es una sugerencia: el usuario confirma. */
export async function buscarRazonSocial(entrada: unknown): Promise<ResultadoBuscarRazonSocial> {
  const { uid } = await requerirSesion(RUTA);
  const parseado = BuscarSchema.safeParse(entrada);
  if (!parseado.success) return { ok: false, mensaje: MENSAJES_RAZON_SOCIAL.entradaInvalida };
  let rut: string;
  try {
    rut = validarRut(parseado.data.rut);
  } catch {
    return { ok: false, mensaje: MENSAJES_RAZON_SOCIAL.rutInvalido, campo: "rut" };
  }
  const espera = await verificarLimite(uid);
  if (espera) return { ok: false, mensaje: espera };

  try {
    const resultado = await new DatosPropiosAdapter(crearLectorFirestore(), indexar).buscar(uid, rut);
    return resultado ? { ok: true, encontrado: true, resultado } : { ok: true, encontrado: false, rut };
  } catch (e) {
    if (e instanceof RutInvalidoError) return { ok: false, mensaje: MENSAJES_RAZON_SOCIAL.rutInvalido, campo: "rut" };
    console.error("razon-social: fallo al buscar", e instanceof Error ? e.name : "desconocido");
    return { ok: false, mensaje: MENSAJES_RAZON_SOCIAL.errorBuscar };
  }
}

/** Id determinista de la contraparte creada desde aquí: evita duplicados si se confirma dos veces a la vez. */
function idContraparte(uid: string, rutIndex: string): string {
  return `cp-${createHash("sha256").update(`${uid}:${rutIndex}`).digest("hex").slice(0, 40)}`;
}

/**
 * Guarda la razón social confirmada por el usuario en su contraparte (la crea
 * si no existe) con el RUT sellado (AAD = uid + ruta) y su blind index, en una
 * transacción junto a su evento de auditoría.
 */
export async function confirmarRazonSocial(entrada: unknown): Promise<ResultadoConfirmarRazonSocial> {
  const { uid } = await requerirSesion(RUTA);
  const parseado = ConfirmarSchema.safeParse(entrada);
  if (!parseado.success) return { ok: false, mensaje: MENSAJES_RAZON_SOCIAL.entradaInvalida };
  let rut: string;
  try {
    rut = validarRut(parseado.data.rut);
  } catch {
    return { ok: false, mensaje: MENSAJES_RAZON_SOCIAL.rutInvalido, campo: "rut" };
  }
  const nombre = normalizarRazonSocial(parseado.data.razonSocial);
  if (nombre.length < 2) return { ok: false, mensaje: MENSAJES_RAZON_SOCIAL.razonSocialInvalida, campo: "razonSocial" };
  const espera = await verificarLimite(uid);
  if (espera) return { ok: false, mensaje: espera };

  try {
    const sealer = obtenerSealer();
    const rutIndex = indexar(rut);
    const db = firestoreAdmin();
    const col = db.collection(COLLECTIONS.counterparties);
    const idNuevo = idContraparte(uid, rutIndex);
    const sufijoLegal = pareceRazonSocial(nombre);

    const contraparteId = await db.runTransaction(async (tx) => {
      // Lecturas primero.
      const existentes = await tx.get(col.where("ownerUid", "==", uid).where("rutIndex", "==", rutIndex).limit(5));
      const cabeza = await leerCabeza(tx, uid);
      const propios = existentes.docs.filter((d) => d.get("ownerUid") === uid);
      const actual = propios.find((d) => d.id === idNuevo) ?? propios[0];
      const ahora = Date.now();
      let id: string;
      let operacion: "crear" | "actualizar";
      if (actual) {
        id = actual.id;
        operacion = "actualizar";
        const rutSealed = actual.get("rutSealed") ? undefined : await sealer.seal(rut, aadPara(uid, `${COLLECTIONS.counterparties}/${id}`));
        tx.update(actual.ref, { nombre, actualizadoEn: ahora, ...(rutSealed ? { rutSealed } : {}) });
      } else {
        id = idNuevo;
        operacion = "crear";
        const rutSealed = await sealer.seal(rut, aadPara(uid, `${COLLECTIONS.counterparties}/${id}`));
        const doc = CounterpartySchema.parse({
          id,
          ownerUid: uid,
          creadoEn: ahora,
          actualizadoEn: ahora,
          nombre,
          tipo: "pyme",
          // Valor inicial: persona jurídica (con sufijo legal) retiene honorarios. El cálculo (T-19) lo deja revisar.
          retieneHonorarios: sufijoLegal,
          rutSealed,
          rutIndex,
        });
        tx.create(col.doc(id), doc);
      }
      registrarEnTransaccion(
        tx,
        {
          ownerUid: uid,
          actor: { tipo: "usuario", id: uid },
          accion: "contraparte.razon_social.confirmar",
          recurso: { coleccion: COLLECTIONS.counterparties, id },
          resultado: "ok",
          // Sin PII: ni RUT ni nombre.
          motivo: `operacion=${operacion} fuente=usuario sufijo_legal=${sufijoLegal ? "si" : "no"}`,
        },
        cabeza,
      );
      return id;
    });
    return { ok: true, mensaje: MENSAJES_RAZON_SOCIAL.confirmada, contraparteId, razonSocial: nombre };
  } catch (e) {
    console.error("razon-social: fallo al confirmar", e instanceof Error ? e.name : "desconocido");
    return { ok: false, mensaje: MENSAJES_RAZON_SOCIAL.errorGuardar };
  }
}
