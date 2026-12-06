/**
 * Puente al parser determinista de ventas por chat de `@kuadrai/agents` (T-40a):
 * un solo punto de import para la web, con el tope de cobros de kuadrAI.
 */
import {
  asuntoVentaChat,
  interpretarVentaChat,
  resumenVentaChat,
  type ResultadoVentaChat,
  type VentaChat,
} from "@kuadrai/agents";
import { MONTO_MAXIMO_COBRO_CLP } from "../cobros/politica";

export { asuntoVentaChat, resumenVentaChat, type ResultadoVentaChat, type VentaChat };

/** Largo máximo del mensaje de venta (también lo usa la caja de chat). */
export const LARGO_MAXIMO_MENSAJE_VENTA = 200;

/** Interpreta un mensaje con el tope por cobro de kuadrAI. Puro: no ejecuta nada de lo que dice el texto. */
export function interpretarVenta(texto: string): ResultadoVentaChat {
  return interpretarVentaChat(texto, { montoMaximo: MONTO_MAXIMO_COBRO_CLP, largoMaximo: LARGO_MAXIMO_MENSAJE_VENTA });
}
