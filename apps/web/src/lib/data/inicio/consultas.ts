import "server-only";

/**
 * Lecturas de la vista Inicio (DAL). Reusa las consultas de cada sección, que
 * ya verifican sesión y dueño, y les pasa el resultado a la lógica pura de
 * `./resumen`. Si una fuente falla, llega `null`: su cifra se muestra "sin
 * dato" y no se inventa un cero. Nunca se loguea el contenido.
 */
import { cache } from "react";
import { COLLECTIONS, type Rol } from "@kuadrai/shared";
import { requerirSesion } from "@/lib/auth/session";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { listarAlertas } from "@/lib/data/alertas/consultas";
import { listarCobros } from "@/lib/data/cobros/repositorio";
import { listarConciliaciones } from "@/lib/data/conciliacion/consultas";
import { vistaCuentaCobro } from "@/lib/data/cuenta-cobro/servidor";
import { listarObligaciones } from "@/lib/data/documentos/consultas";
import { hoySantiago } from "@/lib/data/documentos/vencimientos";
import { listarLibretas } from "@/lib/data/fiado/repositorio";
import { listarConsentimientos } from "@/lib/data/finanzas-abiertas/consentimientos";
import { listarRegistrosDelUsuario } from "@/lib/data/honorarios/consultas";
import { listarPagosPreparados } from "@/lib/data/pagos/consultas";
import { listarVentas } from "@/lib/data/ventas/consultas";
import { limpiarNombreVisible } from "@/lib/data/mandatos/esquemas";
import { calcularResumenInicio, type ResumenInicio } from "./resumen";

export const RUTA_INICIO = "/dashboard";

export interface PerfilVisible {
  /** Primer tramo de `nombreVisible` ("Camila · Cerámica" → "Camila"); vacío si no hay. */
  nombre: string;
  roles: Rol[];
}

/**
 * Nombre corto y roles de quien tiene la sesión (para el saludo y el menú).
 * `cache`: el layout y la página lo piden en el mismo render y se lee una vez.
 * Sin `next`: lo llama el layout de todas las páginas, no solo Inicio.
 */
export const obtenerPerfil = cache(async (): Promise<PerfilVisible> => {
  const sesion = await requerirSesion();
  let nombre = "";
  try {
    const snap = await firestoreAdmin().collection(COLLECTIONS.users).doc(sesion.uid).get();
    const visible = snap.get("nombreVisible");
    if (typeof visible === "string") nombre = limpiarNombreVisible(visible).slice(0, 40);
  } catch {
    // Sin nombre se saluda igual ("Hola").
  }
  return { nombre, roles: sesion.roles };
});

/** Ejecuta una lectura y devuelve `null` si falla (la vista lo muestra "sin dato"). */
async function oNull<T>(lectura: Promise<T>): Promise<T | null> {
  try {
    return await lectura;
  } catch {
    return null;
  }
}

/** Resumen del día más la fecha de hoy en Chile ("YYYY-MM-DD"), para el encabezado. */
export async function obtenerResumenInicio(uid: string): Promise<ResumenInicio & { hoy: string }> {
  const sesion = await requerirSesion(RUTA_INICIO);
  if (sesion.uid !== uid) throw new Error("No autorizado");

  const [cobros, ventas, conciliaciones, libretas, obligaciones, cuenta, alertas, pagos, registros, permisos] = await Promise.all([
    oNull(listarCobros(uid)),
    oNull(listarVentas(uid)),
    oNull(listarConciliaciones(uid)),
    oNull(listarLibretas(uid)),
    oNull(listarObligaciones(uid)),
    // `undefined` = falló la lectura; `null` = no tiene cuenta activa.
    vistaCuentaCobro(uid).catch(() => undefined),
    oNull(listarAlertas(uid)),
    oNull(listarPagosPreparados(uid)),
    oNull(listarRegistrosDelUsuario(uid)),
    oNull(listarConsentimientos(uid)),
  ]);

  const hoy = hoySantiago(Date.now());
  const resumen = calcularResumenInicio({
    hoy,
    cobros,
    ventas,
    conciliaciones,
    libretas,
    obligaciones,
    tieneCuentaCobro: cuenta === undefined ? null : cuenta !== null,
    alertas,
    pagos: pagos?.pagos ?? null,
    registrosHonorarios: registros,
    permisosFinanzas: permisos,
  });
  return { ...resumen, hoy };
}
