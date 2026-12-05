/**
 * Catálogo cerrado de la solicitud de consentimiento (NCG 569). La finalidad
 * nunca es texto libre: la persona elige una de estas y se guarda su texto.
 * Puro, sin `server-only`: lo usa también el formulario.
 */
import { z } from "zod";

/** Institución que entrega los datos. Hoy es un banco de demostración. */
export const INSTITUCION_MOCK = "Banco Demo (mock)";
/** Quién recibe los datos (institución receptora). */
export const INSTITUCION_RECEPTORA = "kuadrAI";

export const FINALIDADES = {
  conciliar: "Cuadrar los movimientos de tu cuenta con tus cobros y boletas.",
  explicar: "Explicarte en lenguaje simple en qué se te va la plata.",
  flujo_caja: "Proyectar cuánta plata vas a tener en los próximos 30 días.",
} as const;

export type ClaveFinalidad = keyof typeof FINALIDADES;
export const ClaveFinalidadSchema = z.enum(Object.keys(FINALIDADES) as [ClaveFinalidad, ...ClaveFinalidad[]]);

/**
 * Id de un consentimiento de finanzas abiertas: `of-` + UUID en minúsculas.
 * Sin `/` ni otros caracteres: nunca puede escapar de `consents/{id}`.
 */
export const ConsentIdSchema = z
  .string()
  .regex(/^of-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "Id de consentimiento inválido");

/** Finalidad que queda registrada cuando la persona dice "No autorizar" sin elegir una. */
export const FINALIDAD_SOLICITUD_RECHAZADA = "Solicitud de acceso a datos de tu cuenta (no autorizada).";
