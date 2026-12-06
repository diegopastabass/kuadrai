/**
 * Esquemas de entrada y presentación de alertas de compras sospechosas (T-42).
 * Puro: sin `server-only`, lo usan las Server Actions, la UI y los tests.
 */
import { z } from "zod";
import { clp, formatearClp, type Alert, type EvidenciaCompra } from "@kuadrai/shared";

/** Id determinista de una alerta de compra: "cs-" + 40 hex (sha256 de dueño + movimiento). */
export const AlertIdSchema = z.string().regex(/^cs-[0-9a-f]{40}$/, "Id de alerta inválido");

export const RespuestaAlertaSchema = z.enum(["fui_yo", "no_lo_reconozco"]);
export type RespuestaAlerta = z.infer<typeof RespuestaAlertaSchema>;

/** Claves extra (ownerUid, estado…) se rechazan, no se ignoran. */
export const ResponderAlertaSchema = z.strictObject({
  alertId: AlertIdSchema,
  respuesta: RespuestaAlertaSchema,
});

/** Solo tras "No lo reconozco", cuando la persona confirma que ya habló con su banco. */
export const LevantarRetencionSchema = z.strictObject({
  alertId: AlertIdSchema,
  confirmoContactoConBanco: z.literal(true),
});

/** Id determinista de una alerta de posible pago doble: "pd-" + 40 hex (T-44c). */
export const AlertIdPagoDobleSchema = z.string().regex(/^pd-[0-9a-f]{40}$/, "Id de alerta inválido");

/**
 * Marcar revisada o descartar una alerta de posible pago doble. Solo cambia el
 * estado de la alerta: el reembolso queda propuesto, nunca se ejecuta.
 */
export const RevisarAlertaPagoDobleSchema = z.strictObject({
  alertId: AlertIdPagoDobleSchema,
  decision: z.enum(["revisada", "descartada"]),
});

/** Qué congela una retención interna de compra sospechosa. */
export const ALCANCE_RETENCION_COMPRA = ["mandatos", "pagos_preparados", "cobros_automaticos"] as const;

export const ETIQUETAS_ESTADO_ALERTA: Record<Alert["estado"], string> = {
  abierta: "Esperando tu respuesta",
  confirmada_por_usuario: "Confirmaste que fuiste tú",
  no_reconocida: "No la reconociste",
  descartada: "Descartada",
};

/** Etiquetas del estado de una alerta de posible pago doble (revisada se guarda como `confirmada_por_usuario`). */
export const ETIQUETAS_ESTADO_PAGO_DOBLE: Record<Alert["estado"], string> = {
  abierta: "Revisa el posible pago doble",
  confirmada_por_usuario: "Revisada",
  no_reconocida: "Revisada",
  descartada: "Descartada",
};

/** Etiqueta del estado según el tipo de alerta. */
export function etiquetaEstadoAlerta(a: Pick<Alert, "tipo" | "estado">): string {
  return a.tipo === "posible_pago_doble" ? ETIQUETAS_ESTADO_PAGO_DOBLE[a.estado] : ETIQUETAS_ESTADO_ALERTA[a.estado];
}

/** "26 veces", "3,5 veces" a partir del múltiplo ×100 (sin float). */
export function textoMultiplo(multiploX100: number): string {
  const entero = Math.floor(multiploX100 / 100);
  const decima = Math.floor((multiploX100 % 100) / 10);
  if (entero >= 10 || decima === 0) return `${entero} ${entero === 1 ? "vez" : "veces"}`;
  return `${entero},${decima} veces`;
}

function fechaCorta(fecha: string): string {
  const [a, m, d] = fecha.split("-");
  return `${d}-${m}-${a}`;
}

/**
 * Resumen corto que se guarda en la alerta (≤ 300). Solo montos del propio
 * usuario y la fecha: nunca la glosa ni datos de terceros.
 */
export function resumenAlerta(e: EvidenciaCompra): string {
  return `Cargo de ${formatearClp(clp(e.monto))} el ${fechaCorta(e.fecha)}: es ${textoMultiplo(e.multiploX100)} lo que sueles gastar en un mes.`;
}

/** Explicación en lenguaje simple, una frase por regla activada. */
export function explicarEvidencia(e: EvidenciaCompra): string[] {
  const frases: string[] = [];
  const meses = `${e.mesesHistoria} ${e.mesesHistoria === 1 ? "mes" : "meses"}`;
  if (e.reglas.includes("monto_fuera_de_patron")) {
    frases.push(
      `Esta compra es ${textoMultiplo(e.multiploX100)} lo que sueles gastar en un mes. Tu gasto típico es ${formatearClp(clp(e.referenciaMensual))} al mes, según tus últimos ${meses}.`,
    );
  } else {
    frases.push(`Esta compra es ${textoMultiplo(e.multiploX100)} tu gasto típico de un mes (${formatearClp(clp(e.referenciaMensual))}).`);
  }
  if (e.reglas.includes("categoria_nueva")) {
    frases.push(e.categoria ? `Nunca habías comprado en esta categoría (${e.categoria}).` : "Nunca habías comprado en esta categoría.");
  }
  if (e.reglas.includes("comercio_nuevo")) frases.push("Es la primera vez que vemos este comercio en tus movimientos.");
  return frases;
}
