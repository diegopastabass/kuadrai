"use server";

import "server-only";
import { refresh } from "next/cache";
import { z } from "zod";
import { COLLECTIONS } from "@kuadrai/shared";
import { ArchivoCartolaError, leerCartola, type CodigoErrorArchivoCartola } from "@kuadrai/integrations/cartola";
import { requerirSesion } from "@/lib/auth/session";
import { registrarAuditoria } from "@/lib/audit/registrar";
import { mensajeEspera } from "@/lib/data/documentos/limite";
import { hoySantiago } from "@/lib/data/finanzas-abiertas/vigencia";
import { detallesCartola, etiquetaBanco, idCartolaArchivo, planearCartola } from "./plan";
import {
  consentimientoCartolaVigente,
  consumirCupoCartola,
  guardarCartola,
  registrarDecisionCartola,
  revocarCartolas,
  SinConsentimientoCartolaError,
} from "./servidor";
import { EXTENSIONES_CARTOLA, MAX_BYTES_CARTOLA, MAX_FILAS_CARTOLA, OPCIONES_BANCO, OPCIONES_MESES_CARTOLA, RUTA_CARTOLAS, type CodigoBanco, type EstadoCartola } from "./tipos";

/**
 * Server Actions de cartolas por archivo (T-13). Cada una: sesión → Zod →
 * consentimiento → límite de frecuencia → parser → transacción con auditoría.
 * Los mensajes nunca incluyen contenido del archivo; los logs, solo el nombre del error.
 */

type CodigoArchivoInvalido = "sin_archivo" | "vacio" | "archivo_muy_grande" | "tipo_invalido";

/** El tipo MIME lo declara el navegador y no es confiable: el control real es el parser. Se valida la extensión. */
const ArchivoCartolaSchema = z
  .instanceof(File, { message: "sin_archivo" })
  .refine((f) => f.size > 0, { message: "vacio", abort: true })
  .refine((f) => f.size <= MAX_BYTES_CARTOLA, { message: "archivo_muy_grande", abort: true })
  .refine((f) => EXTENSIONES_CARTOLA.some((ext) => f.name.toLowerCase().endsWith(ext)), { message: "tipo_invalido", abort: true });

const BancoSchema = z.enum(OPCIONES_BANCO.map((b) => b.value) as [CodigoBanco, ...CodigoBanco[]]).optional();

const MENSAJE_ARCHIVO_INVALIDO: Record<CodigoArchivoInvalido, string> = {
  sin_archivo: "Elige el archivo de tu cartola.",
  vacio: "El archivo está vacío.",
  archivo_muy_grande: `El archivo supera el máximo de ${MAX_BYTES_CARTOLA / 1024} KB. Descarga un período más corto.`,
  tipo_invalido: "La cartola debe ser .csv, .txt, .xls o .xlsx.",
};

const MENSAJE_ARCHIVO: Record<CodigoErrorArchivoCartola, string> = {
  archivo_muy_grande: `El archivo supera el máximo permitido (${MAX_BYTES_CARTOLA / 1024} KB). Descarga un período más corto.`,
  demasiadas_filas: `La cartola tiene más de ${MAX_FILAS_CARTOLA} movimientos. Descarga un período más corto.`,
  formato_invalido: "No pudimos leer el archivo como una planilla (CSV o texto separado).",
  vacio: "La cartola no trae movimientos.",
  columnas_faltantes: "No encontramos las columnas de la cartola: necesitamos Fecha, Descripción (o Detalle) y Cargos/Abonos (o Monto).",
  xlsx_invalido: "No pudimos abrir el Excel. Prueba exportarlo de nuevo desde tu banco, o guárdalo como CSV.",
};

async function auditarFalla(uid: string, codigo: string): Promise<void> {
  await registrarAuditoria({
    ownerUid: uid,
    actor: { tipo: "usuario", id: uid },
    accion: "cartola.importar",
    recurso: { coleccion: COLLECTIONS.bankMovements, id: "cartola-archivo" },
    resultado: "error",
    motivo: `codigo=${codigo}`,
  }).catch(() => undefined);
}

const SIN_CONSENTIMIENTO: EstadoCartola = {
  ok: false,
  mensaje: "Antes de subir tu cartola necesitamos tu autorización: qué datos guardamos, para qué y hasta cuándo.",
};

/** Sube la cartola que la persona descargó ella misma desde su banco. */
export async function importarCartola(_previo: EstadoCartola | null, formData: FormData): Promise<EstadoCartola> {
  const { uid } = await requerirSesion(RUTA_CARTOLAS);

  const archivo = ArchivoCartolaSchema.safeParse(formData.get("archivo"));
  if (!archivo.success) {
    const codigo = (archivo.error.issues[0]?.message ?? "sin_archivo") as CodigoArchivoInvalido;
    const conocido = codigo in MENSAJE_ARCHIVO_INVALIDO ? codigo : "sin_archivo";
    await auditarFalla(uid, conocido);
    return { ok: false, mensaje: MENSAJE_ARCHIVO_INVALIDO[conocido] };
  }
  const bancoCrudo = formData.get("banco");
  const banco = BancoSchema.safeParse(bancoCrudo === null || bancoCrudo === "" ? undefined : bancoCrudo);
  if (!banco.success) return { ok: false, mensaje: "Elige un banco de la lista." };

  if (!(await consentimientoCartolaVigente(uid))) {
    await auditarFalla(uid, "sin_consentimiento");
    return SIN_CONSENTIMIENTO;
  }
  // El cupo se consume recién con una entrada válida.
  const espera = await consumirCupoCartola(uid).catch(() => -1);
  if (espera < 0) return { ok: false, mensaje: "No pudimos procesar tu cartola. Inténtalo de nuevo en un momento." };
  if (espera > 0) return { ok: false, mensaje: mensajeEspera(espera) };

  const bytes = new Uint8Array(await archivo.data.arrayBuffer());
  let resultado;
  try {
    resultado = leerCartola(bytes, { hoy: hoySantiago(new Date()), maxBytes: MAX_BYTES_CARTOLA, maxFilas: MAX_FILAS_CARTOLA });
  } catch (e) {
    if (e instanceof ArchivoCartolaError) {
      await auditarFalla(uid, e.codigo);
      return { ok: false, mensaje: MENSAJE_ARCHIVO[e.codigo] };
    }
    console.error("importarCartola: fallo al leer", e instanceof Error ? e.name : "desconocido");
    await auditarFalla(uid, "lectura");
    return { ok: false, mensaje: "No pudimos leer el archivo." };
  }

  const detalles = detallesCartola(resultado);
  if (resultado.movimientos.length === 0) {
    await auditarFalla(uid, `sin_filas_validas rechazadas=${resultado.errores.length}`);
    return { ok: false, mensaje: "No encontramos movimientos válidos para importar.", ...(detalles.length > 0 ? { detalles } : {}) };
  }

  const plan = planearCartola(uid, idCartolaArchivo(uid, bytes), etiquetaBanco(banco.data, resultado.formato), resultado);
  const abonos = plan.movimientos.filter((m) => m.monto > 0).length;
  try {
    const conteo = await guardarCartola(
      uid,
      plan,
      (c) =>
        `filas=${resultado.totalFilas} validas=${plan.movimientos.length} rechazadas=${resultado.errores.length} omitidas=${resultado.omitidas} nuevos=${c.nuevos} repetidos=${c.repetidos} saldo=${resultado.advertencias.includes("saldo_no_cuadra") ? "no_cuadra" : "ok"}`,
    );
    refresh();
    const n = plan.movimientos.length;
    const partes = [`Importamos ${n === 1 ? "1 movimiento" : `${n} movimientos`} (${conteo.nuevos === 1 ? "1 nuevo" : `${conteo.nuevos} nuevos`}`];
    if (conteo.repetidos > 0) partes.push(`, ${conteo.repetidos} ya estaban`);
    partes.push(").");
    if (resultado.errores.length > 0) partes.push(` ${resultado.errores.length === 1 ? "1 fila no se importó" : `${resultado.errores.length} filas no se importaron`}.`);
    return {
      ok: true,
      mensaje: partes.join(""),
      ...(detalles.length > 0 ? { detalles } : {}),
      resumen: {
        filas: resultado.totalFilas,
        nuevos: conteo.nuevos,
        repetidos: conteo.repetidos,
        rechazadas: resultado.errores.length,
        abonos,
        cargos: plan.movimientos.length - abonos,
        desde: resultado.desde ?? "",
        hasta: resultado.hasta ?? "",
        formato: resultado.formato,
      },
    };
  } catch (e) {
    if (e instanceof SinConsentimientoCartolaError) {
      await auditarFalla(uid, "sin_consentimiento");
      return SIN_CONSENTIMIENTO;
    }
    console.error("importarCartola: fallo al guardar", e instanceof Error ? e.name : "desconocido");
    await auditarFalla(uid, "guardar");
    return { ok: false, mensaje: "No pudimos guardar los movimientos. Inténtalo de nuevo." };
  }
}

const DecisionSchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("aceptar"), meses: z.coerce.number().int().refine((m) => (OPCIONES_MESES_CARTOLA as readonly number[]).includes(m)) }),
  z.object({ decision: z.literal("rechazar") }),
]);

/** Registra la decisión sobre el consentimiento para subir cartolas. */
export async function decidirConsentimientoCartola(_previo: EstadoCartola | null, formData: FormData): Promise<EstadoCartola> {
  const { uid } = await requerirSesion(RUTA_CARTOLAS);
  const d = DecisionSchema.safeParse({ decision: formData.get("decision"), meses: formData.get("meses") ?? undefined });
  if (!d.success) return { ok: false, mensaje: "Para aceptar, elige por cuánto tiempo autorizas (máximo 36 meses)." };
  try {
    const { consentimiento, nuevo } = await registrarDecisionCartola(uid, d.data);
    refresh();
    if (d.data.decision === "rechazar") {
      return nuevo
        ? { ok: true, mensaje: "Listo, no aceptaste. No guardaremos ninguna cartola." }
        : { ok: false, mensaje: "Ya tienes una autorización vigente. Para dejarla sin efecto, revócala." };
    }
    const [y, m, dia] = consentimiento.vigenteHasta.split("-");
    return { ok: true, mensaje: `${nuevo ? "Gracias. Autorizaste" : "Ya tenías autorizado"} subir cartolas hasta el ${dia}-${m}-${y}. Puedes revocarlo cuando quieras.` };
  } catch (e) {
    console.error("decidirConsentimientoCartola: fallo", e instanceof Error ? e.name : "desconocido");
    return { ok: false, mensaje: "No pudimos registrar tu decisión. Inténtalo de nuevo." };
  }
}

/** Revoca y borra los movimientos subidos que no están en una conciliación (la UI pide confirmación antes). */
export async function revocarConsentimientoCartola(_previo: EstadoCartola | null, formData: FormData): Promise<EstadoCartola> {
  const { uid } = await requerirSesion(RUTA_CARTOLAS);
  if (formData.get("confirmar") !== "si") return { ok: false, mensaje: "Confirma que quieres revocar y borrar lo subido." };
  try {
    const r = await revocarCartolas(uid);
    refresh();
    return {
      ok: true,
      mensaje: `Revocaste la autorización. Borramos ${r.borrados === 1 ? "1 movimiento subido" : `${r.borrados} movimientos subidos`}.${r.conservados > 0 ? ` Conservamos ${r.conservados} porque ya están en una conciliación.` : ""}`,
    };
  } catch (e) {
    console.error("revocarConsentimientoCartola: fallo", e instanceof Error ? e.name : "desconocido");
    return { ok: false, mensaje: "No pudimos completar la revocación. Inténtalo de nuevo: lo ya borrado no vuelve." };
  }
}
