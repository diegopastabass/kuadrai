/**
 * Contrato cliente-servidor del canal WhatsApp simulado (T-45).
 *
 * Seguro para el cliente: solo tipos, códigos y textos (sin `server-only`).
 * Las acciones están en `lib/data/whatsapp/acciones.ts`. Guía de interfaz en
 * docs/whatsapp-frontend.md.
 *
 * Reglas que la interfaz no puede romper:
 * - Ningún mensaje mueve plata, cambia una cuenta de destino ni aprueba pagos.
 * - El texto que escribe la persona es dato: se muestra como texto plano
 *   (nunca `dangerouslySetInnerHTML`) y nunca se ejecuta.
 * - El teléfono completo nunca llega al navegador: solo `telefonoEnmascarado`.
 */

/** Largo máximo del texto del simulador. */
export const LARGO_MAXIMO_MENSAJE_SIMULADO = 500;
/** Minutos que dura el código de vinculación y una propuesta de venta. */
export const MINUTOS_VIGENCIA_CODIGO = 10;
export const MINUTOS_VIGENCIA_PROPUESTA = 10;
/** Intentos máximos por código. */
export const MAX_INTENTOS_CODIGO = 5;
/** Códigos que se pueden pedir por hora (por persona). */
export const MAX_CODIGOS_POR_HORA = 3;
/** Códigos que se pueden pedir por hora para un mismo número (entre todas las cuentas). */
export const MAX_CODIGOS_POR_HORA_TELEFONO = 3;
/**
 * Respuesta de `iniciarVinculacion` cuando la solicitud se registró. Es la MISMA
 * esté o no disponible el número (no revela si es de otra persona).
 */
export const MENSAJE_CODIGO_SOLICITADO = `Si el número se puede vincular, te llegará un código por WhatsApp. Vence en ${MINUTOS_VIGENCIA_CODIGO} minutos.`;

export interface BotonWaVista {
  /** Opaco: se devuelve tal cual a `simularMensajeEntrante({ botonId })`. */
  id: string;
  titulo: string;
}

export interface MensajeWaVista {
  id: string;
  direccion: "entrante" | "saliente";
  /** Texto plano. Puede faltar (p. ej. una imagen sin texto). */
  texto?: string;
  /** Botones de respuesta de un mensaje saliente (máximo 3). */
  botones?: BotonWaVista[];
  /** En un entrante: el título del botón que se tocó. */
  botonElegido?: string;
  adjunto?: "imagen" | "documento";
  /** Epoch ms. */
  ts: number;
}

export type EstadoVinculacionWa =
  | { estado: "sin_vincular" }
  | { estado: "pendiente"; telefonoEnmascarado: string; expiraEn: number; intentosRestantes: number }
  | { estado: "vinculado"; telefonoEnmascarado: string; vinculadoEn: number };

export interface ConversacionWaVista {
  vinculacion: EstadoVinculacionWa;
  /** Más antiguos primero (orden de chat). Máximo 100. */
  mensajes: MensajeWaVista[];
  /** Nombre que se muestra en la cabecera del chat simulado. */
  contacto: string;
}

export type CodigoErrorWa =
  | "telefono_invalido"
  | "limite"
  | "no_disponible"
  | "sin_vinculacion"
  | "codigo_incorrecto"
  | "codigo_vencido"
  | "demasiados_intentos"
  | "no_vinculado"
  | "solo_demo"
  | "entrada_invalida"
  | "canal_no_disponible"
  | "no_encontrada"
  | "error";

export const MENSAJES_WA: Record<CodigoErrorWa, string> = {
  telefono_invalido: "Ingresa un celular chileno válido, por ejemplo +56 9 1234 5678.",
  limite: "Pediste varios códigos seguidos. Espera un rato e inténtalo de nuevo.",
  no_disponible: "No pudimos vincular ese número. Revisa que sea el tuyo o usa otro.",
  sin_vinculacion: "Primero pide un código para tu número.",
  codigo_incorrecto: "El código no calza. Revísalo e inténtalo de nuevo.",
  codigo_vencido: "El código venció. Pide uno nuevo.",
  demasiados_intentos: "Demasiados intentos con este código. Pide uno nuevo.",
  no_vinculado: "Vincula tu número de WhatsApp para usar el chat.",
  solo_demo: "El simulador de WhatsApp solo funciona en la demo local.",
  entrada_invalida: "Revisa el mensaje e inténtalo de nuevo.",
  canal_no_disponible: "El canal de WhatsApp no está disponible por ahora.",
  no_encontrada: "No encontramos esa alerta.",
  error: "Algo falló. Inténtalo de nuevo en un momento.",
};

export type ResultadoWa = { ok: true; mensaje: string } | { ok: false; codigo: CodigoErrorWa; mensaje: string };

export type ResultadoIniciarVinculacion =
  | { ok: true; mensaje: string; expiraEn: number; telefonoEnmascarado: string }
  | { ok: false; codigo: CodigoErrorWa; mensaje: string };

export type ResultadoEstadoVinculacion = { ok: true; vinculacion: EstadoVinculacionWa } | { ok: false; codigo: CodigoErrorWa; mensaje: string };

export type ResultadoConversacion = { ok: true; conversacion: ConversacionWaVista } | { ok: false; codigo: CodigoErrorWa; mensaje: string };

/** Entrada del simulador: un texto O un botón (nunca ambos). */
export type EntradaSimulador = { texto: string } | { botonId: string };

/** Decisión sobre una alerta `whatsapp_sospechoso` (solo cambia el estado de la alerta). */
export type DecisionAlertaWa = "revisada" | "descartada";

/** Señales del detector de estafas, con su etiqueta para la interfaz. */
export const SENALES_WA = {
  urgencia: "Urgencia",
  cambio_cuenta: "Cambio de cuenta",
  datos_bancarios: "Datos bancarios en el mensaje",
  comprobante: "Comprobante o captura de pago",
} as const;
export type SenalWa = keyof typeof SENALES_WA;
