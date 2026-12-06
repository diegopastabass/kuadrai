/**
 * Rutas públicas a las que Payku devuelve al pagador (T-50, docs/payku-urls.md).
 *
 * El pagador es el cliente de la pyme y no tiene sesión en kuadrAI: estas rutas
 * NO pueden estar en `RUTAS_PROTEGIDAS` (terminarían en /login). Las páginas no
 * leen parámetros de la URL ni datos del cobro: el "pagado" solo lo decide el
 * webhook + reconsulta (`procesarNotificacionPayku`), nunca el regreso del navegador.
 */
export const RUTA_PAGO_EXITOSO = "/pago/exitoso";
export const RUTA_PAGO_RECHAZADO = "/pago/rechazado";

/** `urlreturn` de la transacción (Payku la acepta por transacción, máx 200; docs/payku.md §3). */
export function urlRetornoPago(base: string): string {
  return `${base}${RUTA_PAGO_EXITOSO}`;
}

/** Textos neutros de las páginas de regreso: sin montos, sin datos del cobro ni de personas. */
export const TEXTOS_RETORNO = {
  exitoso: {
    titulo: "Recibimos tu regreso desde Payku",
    cuerpo:
      "La pyme verá el pago confirmado cuando Payku lo notifique y kuadrAI lo verifique. Si pagaste, guarda el comprobante que te envió Payku.",
  },
  rechazado: {
    titulo: "El pago no se completó",
    cuerpo: "No se hizo ningún cargo desde kuadrAI. Si quieres intentarlo de nuevo, vuelve al link de pago que te enviaron.",
  },
  pie: "kuadrAI no mueve tu plata: los pagos los procesa Payku.",
} as const;
