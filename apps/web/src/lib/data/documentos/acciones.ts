"use server";

/**
 * Server Actions de documentos SII. Cada una llama `requerirSesion()` (DAL),
 * valida su entrada y escribe con Admin SDK en una transacción con su evento
 * de auditoría. Nunca piden clave tributaria ni hablan con sii.cl.
 * Logs y respuestas sin datos personales.
 */
import { refresh } from "next/cache";
import { z } from "zod";
import { aadPara, blindIndexRut, firmasIguales } from "@kuadrai/crypto";
import { COLLECTIONS, SealedBoxSchema, SiiNoDisponibleError, sumarDias } from "@kuadrai/shared";
import {
  ArchivoCsvError,
  crearSiiConnector,
  ProveedorNoConfiguradoError,
  RcvArchivoAdapter,
  tieneBoletasHonorarios,
  type BoletaHonorariosSii,
  type CodigoErrorArchivo,
  type CodigoErrorFila,
  type PerfilSii,
} from "@kuadrai/integrations/sii";
import { registrarAuditoria } from "@/lib/audit/registrar";
import { requerirSesion } from "@/lib/auth/session";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { obtenerSealer, pepperBlindIndex } from "@/lib/crypto/sealer";
import { DecisionConsentimientoSchema, ORIGENES_SII, type OrigenSii } from "./consentimiento";
import { consentimientoVigente, registrarDecisionConsentimiento, revocarYBorrar, SinConsentimientoError } from "./consentimiento-servidor";
import { consumirLimite, guardarEnTransaccion, type DocumentoAGuardar } from "./guardar";
import { idDocumentoSii, idObligacionSii } from "./ids";
import { planificarBoletas } from "./plan-boletas";
import { mensajeEspera, type AccionLimitada } from "./limite";
import { MAX_BYTES_RCV, MAX_FILAS_RCV, MESES_SINCRONIZACION, type EstadoAccionDocumentos } from "./tipos";
import { hoySantiago } from "./vencimientos";

const RUTA = "/documentos";

const MENSAJE_SIN_CONSENTIMIENTO: Record<OrigenSii, string> = {
  mock: "Para traer los datos de demostración, primero acepta el consentimiento de esta sección.",
  rcv_archivo: "Para importar tu archivo del RCV, primero acepta el consentimiento de esta sección.",
};

/** Rechazo por falta de consentimiento: se audita (sin datos) y no se importa nada. */
async function rechazarSinConsentimiento(uid: string, origen: OrigenSii, accion: string, recursoId: string): Promise<EstadoAccionDocumentos> {
  await registrarAuditoria({
    ownerUid: uid,
    actor: { tipo: "usuario", id: uid },
    accion,
    recurso: { coleccion: COLLECTIONS.taxDocuments, id: recursoId },
    resultado: "rechazado",
    motivo: "codigo=sin_consentimiento",
  }).catch(() => undefined);
  return { ok: false, mensaje: MENSAJE_SIN_CONSENTIMIENTO[origen] };
}

/** Rate limit por uid (B2). Devuelve la respuesta de "espera" si se excede, o null si puede seguir. Falla cerrado. */
async function verificarLimite(uid: string, accion: AccionLimitada): Promise<EstadoAccionDocumentos | null> {
  try {
    const r = await consumirLimite(uid, accion);
    return r.permitido ? null : { ok: false, mensaje: mensajeEspera(r.reintentarEnMs) };
  } catch (e) {
    console.error("documentos: fallo del límite de frecuencia", e instanceof Error ? e.name : "desconocido");
    return { ok: false, mensaje: "No pudimos procesar tu solicitud. Inténtalo de nuevo en un momento." };
  }
}

/** Primer día del mes `n` meses antes del de `hoy` ("YYYY-MM-01"). */
function inicioMesAtras(hoy: string, n: number): string {
  const [y, m] = hoy.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 - n, 1));
  return d.toISOString().slice(0, 10);
}

function perfilDesdeRoles(roles: readonly string[]): PerfilSii | undefined {
  if (roles.includes("pyme")) return "pyme";
  if (roles.includes("freelancer")) return "freelancer";
  return undefined;
}

/**
 * RUT del contribuyente de la sesión, desde su perfil (`users/{uid}.rutSealed`,
 * escrito solo por el servidor, nunca por un formulario de cobro). Es la
 * identidad con que el SII (mock) atiende la consulta: el emisor de sus BHE.
 * Falla cerrado: sin perfil, sin RUT, sello ilegible o un `rutIndex` que no
 * calza → null, y las boletas quedan sin `emisorRutIndex`. Nunca se loguea.
 */
async function rutDelContribuyente(uid: string): Promise<string | null> {
  try {
    const snap = await firestoreAdmin().collection(COLLECTIONS.users).doc(uid).get();
    if (!snap.exists) return null;
    const caja = SealedBoxSchema.safeParse(snap.get("rutSealed"));
    if (!caja.success) return null;
    const rut = await obtenerSealer().open(caja.data, aadPara(uid, `${COLLECTIONS.users}/${uid}`));
    const indice = snap.get("rutIndex");
    // Defensa en profundidad: si el perfil trae índice, el RUT sellado debe calzar con él.
    if (typeof indice === "string" && !firmasIguales(blindIndexRut(rut, pepperBlindIndex()), indice)) return null;
    return rut;
  } catch (e) {
    console.error("documentos: no se pudo leer el RUT del perfil", e instanceof Error ? e.name : "desconocido");
    return null;
  }
}

const MENSAJE_SII: Record<SiiNoDisponibleError["codigo"], string> = {
  timeout: "El SII (simulado) no respondió a tiempo. Inténtalo de nuevo en un rato.",
  mantencion: "El SII (simulado) está en mantención. Inténtalo más tarde.",
  formato_invalido: "El SII (simulado) devolvió datos con un formato que no reconocemos.",
};

/** "Sincronizar con SII (demo)": trae del MockSiiAdapter los últimos meses y los guarda de forma idempotente. */
export async function sincronizarSii(): Promise<EstadoAccionDocumentos> {
  const { uid, roles } = await requerirSesion(RUTA);
  // Prechequeo (UX): la verificación que manda va dentro de la transacción de guardado.
  if (!(await consentimientoVigente(uid, "mock"))) return rechazarSinConsentimiento(uid, "mock", "sii.sincronizar", "sii-mock");
  const espera = await verificarLimite(uid, "siiSync");
  if (espera) return espera;
  const hoy = hoySantiago(Date.now());
  const desde = inicioMesAtras(hoy, MESES_SINCRONIZACION - 1);
  // Las obligaciones del mes actual vencen el mes siguiente: se incluyen hasta fin de mes.
  const hasta = sumarDias(inicioMesAtras(hoy, -1), -1);
  const perfil = perfilDesdeRoles(roles);
  const sii = crearSiiConnector(process.env, { hoy, ...(perfil ? { perfil } : {}) });
  const consulta = { uid, desde, hasta, direccion: "todos" as const };

  let documentos: Awaited<ReturnType<typeof sii.listarDocumentos>>;
  let obligaciones: Awaited<ReturnType<typeof sii.listarObligaciones>>;
  // T-46: BHE emitidas → `receipts` con `emisorRutIndex` (solo quien boletea honorarios).
  const conBoletas = roles.includes("freelancer") && tieneBoletasHonorarios(sii);
  let boletas: BoletaHonorariosSii[] = [];
  try {
    const rut = conBoletas ? await rutDelContribuyente(uid) : null;
    [documentos, obligaciones, boletas] = await Promise.all([
      sii.listarDocumentos(consulta),
      sii.listarObligaciones(consulta),
      conBoletas && tieneBoletasHonorarios(sii) ? sii.listarBoletasEmitidas(consulta, { rut }) : Promise.resolve([]),
    ]);
  } catch (e) {
    const codigo = e instanceof SiiNoDisponibleError ? e.codigo : e instanceof ProveedorNoConfiguradoError ? "proveedor_no_configurado" : "error";
    await registrarAuditoria({
      ownerUid: uid,
      actor: { tipo: "usuario", id: uid },
      accion: "sii.sincronizar",
      recurso: { coleccion: COLLECTIONS.taxDocuments, id: `sii-${sii.nombre}` },
      resultado: "error",
      motivo: `codigo=${codigo}`,
    }).catch(() => undefined);
    if (e instanceof SiiNoDisponibleError) return { ok: false, mensaje: MENSAJE_SII[e.codigo] };
    if (e instanceof ProveedorNoConfiguradoError) return { ok: false, mensaje: "El conector con el SII no está configurado. Usa la demo o sube tu archivo del RCV." };
    return { ok: false, mensaje: "No pudimos sincronizar. Inténtalo de nuevo." };
  }

  try {
    // Si ya hay una obligación del mismo tipo y período de otra fuente (p. ej. el seed), no se duplica.
    const existentes = await firestoreAdmin().collection(COLLECTIONS.obligations).where("ownerUid", "==", uid).select("tipo", "periodo").limit(1000).get();
    const idsPorClave = new Map<string, Set<string>>();
    for (const s of existentes.docs) {
      const clave = `${String(s.get("tipo"))}|${String(s.get("periodo") ?? "")}`;
      idsPorClave.set(clave, (idsPorClave.get(clave) ?? new Set()).add(s.id));
    }
    const aGuardarObl = obligaciones
      .map((o) => ({ id: idObligacionSii(uid, sii.nombre, o), obligacion: o }))
      .filter(({ id, obligacion: o }) => {
        const ids = idsPorClave.get(`${o.tipo}|${o.periodo ?? ""}`);
        return !ids || ids.has(id);
      });
    obligaciones = aGuardarObl.map((x) => x.obligacion);
    // Boletas ya guardadas (seed u otra sincronización): no se duplican por tipo y folio.
    const previas =
      boletas.length > 0
        ? (await firestoreAdmin().collection(COLLECTIONS.receipts).where("ownerUid", "==", uid).select("tipo", "folio").limit(1000).get()).docs.map((s) => ({
            id: s.id,
            tipo: s.get("tipo"),
            folio: s.get("folio"),
          }))
        : [];
    const planBoletas = planificarBoletas(uid, boletas, pepperBlindIndex, previas, Date.now());
    const conteo = await guardarEnTransaccion(
      uid,
      documentos.map((d) => ({ id: idDocumentoSii(uid, d), documento: d })),
      aGuardarObl,
      {
        accion: "sii.sincronizar",
        recursoId: `sii-${sii.nombre}`,
        motivo: (c) =>
          `origen=${sii.nombre} desde=${desde} hasta=${hasta} documentos=${documentos.length} nuevos=${c.documentosNuevos} obligaciones=${obligaciones.length} nuevas=${c.obligacionesNuevas}` +
          (boletas.length > 0 ? ` boletas_nuevas=${c.boletasNuevas ?? 0} boletas_sin_emisor=${planBoletas.sinEmisor} boletas_duplicadas=${planBoletas.duplicadas}` : ""),
        consentimiento: "mock",
      },
      planBoletas.boletas,
    );
    refresh();
    const nuevasBoletas = conteo.boletasNuevas ?? 0;
    return {
      ok: true,
      mensaje:
        `Listo: ${documentos.length} documentos (${conteo.documentosNuevos} nuevos) y ${obligaciones.length} obligaciones (${conteo.obligacionesNuevas} nuevas) de datos de demostración.` +
        (nuevasBoletas > 0 ? ` Registramos ${nuevasBoletas} boletas de honorarios.` : ""),
    };
  } catch (e) {
    if (e instanceof SinConsentimientoError) return rechazarSinConsentimiento(uid, "mock", "sii.sincronizar", `sii-${sii.nombre}`);
    console.error("sincronizarSii: fallo al guardar", e instanceof Error ? e.name : "desconocido");
    await registrarAuditoria({
      ownerUid: uid,
      actor: { tipo: "usuario", id: uid },
      accion: "sii.sincronizar",
      recurso: { coleccion: COLLECTIONS.taxDocuments, id: `sii-${sii.nombre}` },
      resultado: "error",
      motivo: "codigo=guardar",
    }).catch(() => undefined);
    return { ok: false, mensaje: "No pudimos guardar los documentos. Inténtalo de nuevo." };
  }
}

const RegistroSchema = z.enum(["compras", "ventas"]);
/** El tipo lo declara el navegador (Windows suele marcar los CSV como vnd.ms-excel); el parser es el control real. */
const TIPOS_CSV = new Set(["text/csv", "application/vnd.ms-excel", ""]);

type CodigoArchivoInvalido = "sin_archivo" | "vacio" | "archivo_muy_grande" | "tipo_invalido";

/** Validación del `File` del FormData (I2). El mensaje de cada regla es un código, nunca datos del archivo. */
const ArchivoRcvSchema = z
  .instanceof(File, { message: "sin_archivo" })
  .refine((f) => f.size > 0, { message: "vacio", abort: true })
  .refine((f) => f.size <= MAX_BYTES_RCV, { message: "archivo_muy_grande", abort: true })
  .refine((f) => TIPOS_CSV.has(f.type) && /\.csv$/i.test(f.name), { message: "tipo_invalido", abort: true });

const MENSAJE_ARCHIVO_INVALIDO: Record<CodigoArchivoInvalido, string> = {
  sin_archivo: "Elige el archivo CSV del RCV.",
  vacio: "El archivo está vacío.",
  archivo_muy_grande: `El archivo supera el máximo de ${MAX_BYTES_RCV / 1024} KB.`,
  tipo_invalido: "El archivo debe ser .csv (text/csv).",
};

const MENSAJE_ARCHIVO: Record<CodigoErrorArchivo, string> = {
  archivo_muy_grande: `El archivo supera el máximo de ${MAX_BYTES_RCV / 1024} KB.`,
  demasiadas_filas: `El archivo tiene más de ${MAX_FILAS_RCV} filas. Descarga un período más corto.`,
  formato_invalido: "El archivo no parece un CSV válido del RCV (separado por punto y coma).",
  vacio: "El archivo está vacío.",
  columnas_faltantes: "No encontramos las columnas esperadas del RCV (Tipo Doc, RUT, Folio, Fecha Docto, Monto Total).",
};

const MENSAJE_FILA: Record<CodigoErrorFila, string> = {
  columnas_incompletas: "faltan columnas",
  celda_peligrosa: "contiene una fórmula o un carácter no permitido al inicio",
  rut_invalido: "RUT inválido",
  tipo_no_soportado: "tipo de documento no soportado",
  folio_invalido: "folio inválido",
  fecha_invalida: "fecha inválida",
  monto_invalido: "monto inválido",
};

const MAX_DETALLES = 10;

/** Audita una importación fallida (B1). Solo el código, sin datos del archivo; nunca rompe la respuesta. */
async function auditarFallaRcv(uid: string, codigo: string): Promise<void> {
  await registrarAuditoria({
    ownerUid: uid,
    actor: { tipo: "usuario", id: uid },
    accion: "sii.rcv_importar",
    recurso: { coleccion: COLLECTIONS.taxDocuments, id: "sii-rcv_archivo" },
    resultado: "error",
    motivo: `codigo=${codigo}`,
  }).catch(() => undefined);
}

/** Sube el CSV del RCV que la persona descargó ella misma desde sii.cl. */
export async function subirRcv(_estadoPrevio: EstadoAccionDocumentos | null, formData: FormData): Promise<EstadoAccionDocumentos> {
  const { uid } = await requerirSesion(RUTA);

  const registro = RegistroSchema.safeParse(formData.get("registro"));
  if (!registro.success) {
    await auditarFallaRcv(uid, "registro_invalido");
    return { ok: false, mensaje: "Elige si el archivo es de compras o de ventas." };
  }
  const archivo = ArchivoRcvSchema.safeParse(formData.get("archivo"));
  if (!archivo.success) {
    const codigo = (archivo.error.issues[0]?.message ?? "sin_archivo") as CodigoArchivoInvalido;
    const conocido = codigo in MENSAJE_ARCHIVO_INVALIDO ? codigo : "sin_archivo";
    await auditarFallaRcv(uid, conocido);
    return { ok: false, mensaje: MENSAJE_ARCHIVO_INVALIDO[conocido] };
  }

  if (!(await consentimientoVigente(uid, "rcv_archivo"))) return rechazarSinConsentimiento(uid, "rcv_archivo", "sii.rcv_importar", "sii-rcv_archivo");
  // El límite se consume recién con una entrada válida, justo antes de procesar (los intentos inválidos no lo gastan).
  const espera = await verificarLimite(uid, "rcvUpload");
  if (espera) return espera;

  const direccion = registro.data === "ventas" ? "emitido" : "recibido";
  let resultado;
  try {
    const bytes = new Uint8Array(await archivo.data.arrayBuffer());
    resultado = new RcvArchivoAdapter(bytes, { direccion, limites: { maxBytes: MAX_BYTES_RCV, maxFilas: MAX_FILAS_RCV } }).procesar();
  } catch (e) {
    if (e instanceof ArchivoCsvError) {
      await auditarFallaRcv(uid, e.codigo);
      return { ok: false, mensaje: MENSAJE_ARCHIVO[e.codigo] };
    }
    await auditarFallaRcv(uid, "lectura");
    return { ok: false, mensaje: "No pudimos leer el archivo." };
  }

  const detalles = resultado.errores
    .slice(0, MAX_DETALLES)
    .map((er) => `Fila ${er.fila}: ${MENSAJE_FILA[er.codigo]}${er.campo ? ` (columna ${er.campo})` : ""}.`);
  if (resultado.errores.length > MAX_DETALLES) detalles.push(`Y ${resultado.errores.length - MAX_DETALLES} filas más con problemas.`);

  if (resultado.filas.length === 0) {
    await auditarFallaRcv(uid, `sin_filas_validas rechazadas=${resultado.errores.length}`);
    return { ok: false, mensaje: "No encontramos filas válidas para importar.", detalles };
  }

  // T-46: el RCV no crea `receipts` ni escribe `emisorRutIndex`: sus columnas están
  // `[NO VERIFICADO]` (`RCV_COLUMNAS_VERIFICADAS`) y las BHE no vienen en el RCV.
  try {
    const sealer = obtenerSealer();
    const pepper = pepperBlindIndex();
    // Mismo documento repetido en el archivo: queda la última fila.
    const porId = new Map<string, DocumentoAGuardar>();
    for (const f of resultado.filas) {
      const index = blindIndexRut(f.rutContraparte, pepper);
      const id = idDocumentoSii(uid, f.documento, index);
      const sealed = await sealer.seal(f.rutContraparte, aadPara(uid, `${COLLECTIONS.taxDocuments}/${id}`));
      porId.set(id, { id, documento: f.documento, rut: { sealed, index } });
    }
    const aGuardar = [...porId.values()];
    const conteo = await guardarEnTransaccion(uid, aGuardar, [], {
      accion: "sii.rcv_importar",
      recursoId: "sii-rcv_archivo",
      motivo: (c) =>
        `registro=${registro.data} filas=${resultado.totalFilas} validas=${resultado.filas.length} rechazadas=${resultado.errores.length} nuevos=${c.documentosNuevos} actualizados=${c.documentosActualizados}`,
      consentimiento: "rcv_archivo",
    });
    refresh();
    return {
      ok: true,
      mensaje: `Importamos ${aGuardar.length} documentos (${conteo.documentosNuevos} nuevos). ${resultado.errores.length > 0 ? `${resultado.errores.length} filas no se importaron.` : "Todas las filas eran válidas."}`,
      ...(detalles.length > 0 ? { detalles } : {}),
    };
  } catch (e) {
    if (e instanceof SinConsentimientoError) return rechazarSinConsentimiento(uid, "rcv_archivo", "sii.rcv_importar", "sii-rcv_archivo");
    console.error("subirRcv: fallo al guardar", e instanceof Error ? e.name : "desconocido");
    await auditarFallaRcv(uid, "guardar");
    return { ok: false, mensaje: "No pudimos guardar los documentos. Inténtalo de nuevo." };
  }
}

/** Registra la decisión sobre el consentimiento SII (aceptar con plazo elegido, o no aceptar). */
export async function decidirConsentimientoSii(_estadoPrevio: EstadoAccionDocumentos | null, formData: FormData): Promise<EstadoAccionDocumentos> {
  const { uid } = await requerirSesion(RUTA);
  const d = DecisionConsentimientoSchema.safeParse({
    decision: formData.get("decision"),
    origen: formData.get("origen"),
    meses: formData.get("meses") ?? undefined,
  });
  if (!d.success) return { ok: false, mensaje: "Para aceptar, elige por cuánto tiempo autorizas el acceso (máximo 36 meses)." };
  try {
    const { consentimiento, nuevo } = await registrarDecisionConsentimiento(uid, d.data);
    refresh();
    if (d.data.decision === "rechazar") {
      return nuevo
        ? { ok: true, mensaje: "Listo, no aceptaste. No traeremos ningún dato del SII." }
        : { ok: false, mensaje: "Ya tienes un acceso autorizado. Para dejar de autorizarlo, revócalo." };
    }
    const [y, m, dia] = consentimiento.vigenteHasta.split("-");
    return { ok: true, mensaje: `${nuevo ? "Gracias. Autorizaste" : "Ya tenías autorizado"} el acceso hasta el ${dia}-${m}-${y}. Puedes revocarlo cuando quieras.` };
  } catch (e) {
    console.error("decidirConsentimientoSii: fallo", e instanceof Error ? e.name : "desconocido");
    return { ok: false, mensaje: "No pudimos registrar tu decisión. Inténtalo de nuevo." };
  }
}

const OrigenSchema = z.enum(ORIGENES_SII);

/** Revoca el consentimiento del origen y borra lo que se importó con él (la UI pide confirmación antes). */
export async function revocarConsentimientoSii(_estadoPrevio: EstadoAccionDocumentos | null, formData: FormData): Promise<EstadoAccionDocumentos> {
  const { uid } = await requerirSesion(RUTA);
  const origen = OrigenSchema.safeParse(formData.get("origen"));
  if (!origen.success || formData.get("confirmar") !== "si") return { ok: false, mensaje: "Confirma que quieres revocar y borrar lo importado." };
  try {
    const r = await revocarYBorrar(uid, origen.data);
    refresh();
    return {
      ok: true,
      mensaje: `Revocaste el acceso. Borramos ${r.documentosBorrados} documentos${origen.data === "mock" ? ` y ${r.obligacionesBorradas} obligaciones` : ""} importados.${r.boletasBorradas > 0 ? ` También borramos ${r.boletasBorradas} boletas de honorarios de la demo.` : ""}${r.boletasConservadas > 0 ? ` Conservamos ${r.boletasConservadas} boletas porque ya respaldan un acuerdo o un pago.` : ""}`,
    };
  } catch (e) {
    console.error("revocarConsentimientoSii: fallo", e instanceof Error ? e.name : "desconocido");
    return { ok: false, mensaje: "No pudimos completar la revocación. Inténtalo de nuevo: lo ya borrado no vuelve." };
  }
}
