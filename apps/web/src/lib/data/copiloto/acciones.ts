"use server";

import "server-only";
import { refresh } from "next/cache";
import { exportarResumenAnualCsv, guardarBolsaImpuestos, type ResultadoBolsa, type ResultadoExportar } from "./servidor";

/**
 * Server Actions del copiloto tributario (T-25). Sin argumentos del cliente:
 * todo sale de la sesión y de los datos del dueño. Ninguna mueve plata.
 * Los errores inesperados los muestra el cliente con un mensaje genérico.
 */

/** Crea o actualiza la meta "bolsa de impuestos" con el PPM pendiente. */
export async function actualizarBolsaImpuestos(): Promise<ResultadoBolsa> {
  const r = await guardarBolsaImpuestos();
  if (r.ok && r.estado !== "sin_cambios") refresh();
  return r;
}

/** CSV del resumen anual (año en curso) para descargar en el navegador. */
export async function exportarResumenAnual(): Promise<ResultadoExportar> {
  return exportarResumenAnualCsv();
}
