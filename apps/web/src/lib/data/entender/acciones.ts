"use server";

import "server-only";
import { guardarCategoria, obtenerCartola, obtenerGastos } from "./servidor";
import type { ResultadoCartola, ResultadoCorregirCategoria, ResultadoGastos } from "./tipos";

/**
 * Server Actions de "Entender mi plata" (T-47). Todas: `requerirSesion()` →
 * Zod → límite → consentimiento vigente (gastos y cartola) → lógica
 * determinista. Leer la cartola es un acceso auditado, así que estas acciones
 * se llaman ante una acción explícita de la persona ("Ver mis gastos"), no en
 * cada render.
 */

/** Gastos por categoría. `mes` = "YYYY-MM" de `mesesDisponibles` (por defecto, el último mes completo). */
export async function verMisGastos(entrada?: { mes?: string; consentId?: string }): Promise<ResultadoGastos> {
  return obtenerGastos({ mes: entrada?.mes, consentId: typeof entrada?.consentId === "string" ? entrada.consentId : undefined });
}

/** Cartola del mes explicada en fichas. */
export async function verMiCartola(entrada?: { mes?: string; consentId?: string }): Promise<ResultadoCartola> {
  return obtenerCartola({ mes: entrada?.mes, consentId: typeof entrada?.consentId === "string" ? entrada.consentId : undefined });
}

/** Corrige la categoría de un movimiento creando una regla propia (`claveRegla` viene en cada `MovimientoVista`). */
export async function corregirCategoria(entrada: unknown): Promise<ResultadoCorregirCategoria> {
  return guardarCategoria(entrada);
}
