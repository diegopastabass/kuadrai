import { z } from "zod";
import { ClpPositivoSchema, DocBaseSchema, FechaSchema, IdSchema, InstanteSchema } from "./common";

/**
 * Alertas de riesgo (E-11, feedback del evento: "compras sospechosas").
 *
 * kuadrAI NO custodia ni retiene plata (AGENTS.md, regla de dinero 1). La
 * "retención" es INTERNA: mientras la alerta no se resuelva, se suspenden los
 * mandatos de los agentes y no se prepara ningún pago ni cobro automático. El
 * usuario confirma "fui yo" o "no lo reconozco"; en el segundo caso se le guía a
 * bloquear su tarjeta o cuenta con su banco (kuadrAI no bloquea nada en el banco).
 */
export const TipoAlertaSchema = z.enum([
  /** Compra o cargo muy fuera del patrón de gasto del usuario. */
  "compra_sospechosa",
  /** Mensaje o documento que pide pagar con urgencia o a una cuenta nueva (RF-FRA-05). */
  "mensaje_sospechoso",
  /**
   * Un cobro se pagó dos veces: PayOut de la wallet + link PayIn (T-44c). Sin
   * retención: solo PROPONE el reembolso; kuadrAI no lo ejecuta.
   */
  "posible_pago_doble",
  /**
   * Mensaje de WhatsApp con señales de estafa (T-45, HU-FRA-03): urgencia, cambio
   * de cuenta, datos bancarios o comprobante. El `resumen` lista solo las señales,
   * nunca el texto del mensaje ni datos bancarios. Sin retención: como toda alerta
   * abierta, frena preparar pagos hasta que la persona la revise.
   */
  "whatsapp_sospechoso",
]);

export const EstadoAlertaSchema = z.enum([
  /** Recién detectada: retención interna activa hasta que el usuario responda. */
  "abierta",
  /** El usuario confirmó que la hizo: se levanta la retención. */
  "confirmada_por_usuario",
  /** El usuario no la reconoce: retención activa y guía para bloquear con su banco. */
  "no_reconocida",
  /** Descartada (falso positivo marcado por el usuario o vencida por regla). */
  "descartada",
]);

/** Por qué se marcó: solo números y códigos, nunca la glosa cruda ni datos de terceros. */
export const EvidenciaCompraSchema = z.object({
  movimientoId: IdSchema,
  fecha: FechaSchema,
  /** Monto del cargo, en positivo (CLP enteros). */
  monto: ClpPositivoSchema,
  /** Gasto mensual típico (mediana de los últimos meses) usado como referencia. */
  referenciaMensual: ClpPositivoSchema,
  /** Veces que el cargo supera la referencia, ×100 para guardarlo entero (2000 = 20×). */
  multiploX100: z.number().int().nonnegative(),
  /** Meses de historia usados para la referencia. */
  mesesHistoria: z.number().int().min(1).max(36),
  /** Categoría del comercio si se conoce ("calzado", "electronica"…). */
  categoria: z.string().max(60).optional(),
  /** Códigos de las reglas que se activaron ("monto_fuera_de_patron", "categoria_nueva", "comercio_nuevo"). */
  reglas: z.array(z.string().max(40)).min(1).max(10),
});

export const RetencionInternaSchema = z.object({
  activa: z.boolean(),
  desde: InstanteSchema,
  hasta: InstanteSchema.optional(),
  /** Qué se congela mientras está activa. */
  alcance: z.array(z.enum(["mandatos", "pagos_preparados", "cobros_automaticos"])).min(1),
  /** ids de mandatos que se pasaron a "suspendido" para poder reactivarlos al levantar. */
  mandatosSuspendidos: z.array(IdSchema).max(100).default([]),
});

export const AlertSchema = DocBaseSchema.extend({
  tipo: TipoAlertaSchema,
  severidad: z.enum(["media", "alta"]),
  estado: EstadoAlertaSchema,
  /** Explicación corta en español de Chile, sin PII de terceros. */
  resumen: z.string().min(1).max(300),
  evidencia: EvidenciaCompraSchema.optional(),
  retencion: RetencionInternaSchema,
  resueltaEn: InstanteSchema.optional(),
});
export type Alert = z.infer<typeof AlertSchema>;
export type EvidenciaCompra = z.infer<typeof EvidenciaCompraSchema>;
