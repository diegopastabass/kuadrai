/**
 * Esquemas de entrada y presentación de la conciliación (T-14).
 * Puro y sin `node:*`: lo usan las Server Actions, la UI y los tests.
 */
import { z } from "zod";
import type { Reconciliation } from "@kuadrai/shared";

export const RUTA_CONCILIACION = "/conciliacion";

/** Id determinista de una conciliación: "rc-" + 40 hex. */
export const ReconciliationIdSchema = z.string().regex(/^rc-[0-9a-f]{40}$/, "Id de conciliación inválido");

/** Claves extra (ownerUid, estado, confianza…) se rechazan, no se ignoran. */
export const ConfirmarConciliacionSchema = z.strictObject({ reconciliationId: ReconciliationIdSchema });
export const RechazarConciliacionSchema = z.strictObject({ reconciliationId: ReconciliationIdSchema });
/** La regla se arma en el servidor con datos guardados (nunca con texto que mande el cliente). */
export const GuardarReglaSchema = z.strictObject({ reconciliationId: ReconciliationIdSchema });

export type ResultadoConciliacion = { ok: true; mensaje: string } | { ok: false; mensaje: string };

export type NivelVista = "auto" | "propuesta" | "revision";

/** Mismos umbrales que el motor (≥ 95 / 60–94 / < 60), para mostrar. */
export function nivelVista(confianza: number): NivelVista {
  if (confianza >= 95) return "auto";
  if (confianza >= 60) return "propuesta";
  return "revision";
}

/** Etiqueta de texto (los estados nunca van solo por color). */
export const ETIQUETA_NIVEL: Record<NivelVista, string> = {
  auto: "Calza casi seguro",
  propuesta: "Probable: confírmalo",
  revision: "Revisión manual",
};

export const ETIQUETA_ESTADO: Record<Reconciliation["estado"], string> = {
  propuesto: "Por revisar",
  confirmado: "Cuadrado",
  rechazado: "Rechazado",
};

export const ETIQUETA_TIPO_OBJETIVO: Record<Reconciliation["objetivos"][number]["tipo"], string> = {
  charge: "Cobro",
  taxDocument: "Documento",
  receipt: "Boleta de honorarios",
};
