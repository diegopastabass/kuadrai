/**
 * Validación pura de los formularios de fiado (sin SDK ni Next). Montos en
 * enteros CLP; nombres y detalles solo con texto simple (sin links).
 */
import { z } from "zod";
import { MONTO_MAXIMO_COBRO_CLP } from "../cobros/politica";
import { IdempotencyKeySchema } from "../ventas/idempotencia";

export const RUTA_FIADO = "/fiado";
/** Ids de documento (Firestore auto-id o del seed). */
export const ID_LIBRETA = /^[A-Za-z0-9_-]{1,128}$/;
/** Límites de tamaño: un doc de libreta no debe crecer sin control. */
export const MAX_LIBRETAS = 300;
export const MAX_MOVIMIENTOS = 500;

const MENSAJE_MONTO = "Ingresa un monto en pesos, sin decimales.";

/** "8500", "8.500" o "$8.500" → 8500. Sin decimales ni negativos. */
export const MontoClpSchema = z
  .string()
  .trim()
  .transform((s) => s.replace(/^\$\s?/, ""))
  .refine((s) => /^(\d{1,3}(\.\d{3})+|\d+)$/.test(s), { message: MENSAJE_MONTO })
  .transform((s) => Number(s.replaceAll(".", "")))
  .pipe(
    z
      .number()
      .int()
      .safe()
      .positive({ message: "El monto debe ser mayor que cero." })
      .max(MONTO_MAXIMO_COBRO_CLP, { message: "El monto máximo es $5.000.000." }),
  );

/** Texto simple: letras, números y puntuación básica; sin links ni símbolos de código. */
const TEXTO_SIMPLE = /^[\p{L}\p{M}\d .,'’()/-]+$/u;
/** 7 o más dígitos seguidos (teléfono, cuenta) o la forma de un RUT: datos que no van en la libreta. */
const RE_MUCHOS_DIGITOS = /(?:\d[\s.-]?){7,}/;
const RE_FORMA_RUT = /\d{1,3}(?:\.?\d{3}){1,2}\s*-\s*[\dkK]\b/;
export const MENSAJE_SIN_PII = "No anotes RUT ni teléfono aquí";
const SIN_PII = (s: string) => !RE_MUCHOS_DIGITOS.test(s) && !RE_FORMA_RUT.test(s);
const SIN_LINKS = (s: string) => !/(?:\/\/|www\.|https?:|\.(?:cl|com|net|org|io)\b)/i.test(s);

const NombreSchema = z
  .string()
  .trim()
  .transform((s) => s.replace(/\s+/g, " "))
  .pipe(
    z
      .string()
      .min(1, { message: "Escribe el nombre del cliente." })
      .max(80, { message: "Máximo 80 caracteres." })
      .refine(SIN_PII, { message: MENSAJE_SIN_PII, abort: true })
      .regex(TEXTO_SIMPLE, { message: "Usa solo letras, números y puntos." })
      .refine(SIN_LINKS, { message: "Usa solo letras, números y puntos." }),
  );

const DetalleSchema = z
  .string()
  .trim()
  .transform((s) => s.replace(/\s+/g, " "))
  .pipe(
    z
      .string()
      .max(120, { message: "Máximo 120 caracteres." })
      .refine(SIN_PII, { message: MENSAJE_SIN_PII, abort: true })
      .refine((s) => s === "" || TEXTO_SIMPLE.test(s), { message: "Usa solo letras, números y puntos." })
      .refine(SIN_LINKS, { message: "Usa solo letras, números y puntos." }),
  );

const LibretaIdSchema = z.string().regex(ID_LIBRETA, { message: "Cliente inválido." });

export const NuevoClienteSchema = z.strictObject({
  nombre: NombreSchema,
  tope: z.union([z.literal("").transform(() => undefined), MontoClpSchema]),
});

export const MovimientoSchema = z.strictObject({
  ledgerId: LibretaIdSchema,
  idempotencyKey: IdempotencyKeySchema,
  monto: MontoClpSchema,
  detalle: DetalleSchema,
});

export const CobrarLinkSchema = z.strictObject({
  ledgerId: LibretaIdSchema,
  idempotencyKey: IdempotencyKeySchema,
  monto: MontoClpSchema,
  emailPagador: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email({ message: "Ingresa un correo válido." }).max(100, { message: "Máximo 100 caracteres." })),
});

export type CampoFiado = "nombre" | "tope" | "ledgerId" | "monto" | "detalle" | "emailPagador" | "idempotencyKey";

/** Lee campos string del FormData (un File o un campo ausente cuenta como vacío). */
export function leerCampos<K extends string>(formData: FormData, campos: readonly K[]): Record<K, string> {
  const salida = {} as Record<K, string>;
  for (const k of campos) {
    const v = formData.get(k);
    salida[k] = typeof v === "string" ? v : "";
  }
  return salida;
}

/** Primer mensaje de error por campo. */
export function erroresPorCampo(error: z.ZodError): Partial<Record<CampoFiado, string>> {
  const salida: Partial<Record<CampoFiado, string>> = {};
  for (const issue of error.issues) {
    const campo = issue.path[0] as CampoFiado | undefined;
    if (campo && !salida[campo]) salida[campo] = issue.message;
  }
  return salida;
}
