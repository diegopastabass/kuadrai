import type { ComponentProps } from "react";
import type { DateInput } from "@astryxdesign/core/DateInput";
import { clp, formatearClp, type Agreement, type ServiceEntry } from "@kuadrai/shared";
import { fechaLegible } from "@/lib/data/honorarios/reglas";

type Unidad = Agreement["tarifa"]["unidad"];

const POR_UNIDAD: Record<Unidad, string> = { dia: "día", hora: "hora", proyecto: "proyecto" };

/** "$85.000 / día" o "$600.000 por proyecto". */
export function textoTarifa(tarifa: Agreement["tarifa"]): string {
  const monto = formatearClp(clp(tarifa.monto));
  return tarifa.unidad === "proyecto" ? `${monto} por proyecto` : `${monto} / ${POR_UNIDAD[tarifa.unidad]}`;
}

/** "01-11-2026 al 31-12-2026". */
export function textoPeriodo(periodo: Agreement["periodo"]): string {
  return `${fechaLegible(periodo.desde)} al ${fechaLegible(periodo.hasta)}`;
}

/** Etiqueta y color de cada estado de un registro (siempre con texto, no solo color). */
export const ESTADO_REGISTRO: Record<ServiceEntry["estado"], { etiqueta: string; color: "gray" | "blue" | "green" | "red"; marca: string }> = {
  registrado: { etiqueta: "Registrado", color: "gray", marca: "•" },
  enviado: { etiqueta: "Enviado, espera confirmación", color: "blue", marca: "→" },
  confirmado: { etiqueta: "Confirmado por el cliente", color: "green", marca: "✓" },
  objetado: { etiqueta: "Objetado por el cliente", color: "red", marca: "✕" },
};

/** "21/09" para la cinta. */
export function fechaCorta(fecha: string): string {
  const [, m, d] = fecha.split("-");
  return `${d}/${m}`;
}

/** Fecha "YYYY-MM-DD" tipada como la espera DateInput de Astryx (vacío → sin valor). */
export type FechaIso = NonNullable<ComponentProps<typeof DateInput>["value"]>;
export function comoIso(fecha: string): FechaIso | undefined {
  return fecha ? (fecha as FechaIso) : undefined;
}
