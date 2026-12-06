/**
 * Lógica pura del formulario de cobros (sin SDK ni Next): validación Zod,
 * referencia `KUA-XXXXXX` y URLs de retorno. La usan las Server Actions de
 * `acciones.ts`; tests en `esquemas.test.ts`.
 */
import { randomInt } from "node:crypto";
import { z } from "zod";
import { MONTO_MAXIMO_COBRO_CLP } from "./politica";
import { urlRetornoPago } from "./retorno";


/** "18000", "18.000" o "$18.000" → 18000. Sin decimales ni negativos. */
const MontoFormularioSchema = z
  .string()
  .trim()
  .transform((s) => s.replace(/^\$\s?/, ""))
  .refine((s) => /^(\d{1,3}(\.\d{3})+|\d+)$/.test(s), { message: "Ingresa un monto en pesos, sin decimales." })
  .transform((s) => Number(s.replaceAll(".", "")))
  .pipe(
    z
      .number()
      .int()
      .safe()
      .positive({ message: "El monto debe ser mayor que cero." })
      .max(MONTO_MAXIMO_COBRO_CLP, { message: "El monto máximo por cobro es $5.000.000." }),
  );

export const FormularioCobroSchema = z.object({
  monto: MontoFormularioSchema,
  asunto: z.string().trim().min(1, { message: "Cuéntale a tu cliente qué le cobras." }).max(200, { message: "Máximo 200 caracteres." }),
  emailPagador: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email({ message: "Ingresa un correo válido." }).max(100, { message: "Máximo 100 caracteres." })),
});
export type FormularioCobro = z.infer<typeof FormularioCobroSchema>;

export type CampoFormularioCobro = keyof FormularioCobro;

/** Lee el FormData (solo strings; un File o un campo ausente cuenta como vacío). */
export function leerFormularioCobro(formData: FormData): Record<CampoFormularioCobro, string> {
  const s = (k: string) => {
    const v = formData.get(k);
    return typeof v === "string" ? v : "";
  };
  return { monto: s("monto"), asunto: s("asunto"), emailPagador: s("emailPagador") };
}

/** Primer mensaje de error por campo (para mostrarlo bajo cada input). */
export function erroresPorCampo(error: z.ZodError): Partial<Record<CampoFormularioCobro, string>> {
  const salida: Partial<Record<CampoFormularioCobro, string>> = {};
  for (const issue of error.issues) {
    const campo = issue.path[0];
    if ((campo === "monto" || campo === "asunto" || campo === "emailPagador") && !salida[campo]) {
      salida[campo] = issue.message;
    }
  }
  return salida;
}

/** Sin 0/O ni 1/I/L: se dicta por teléfono sin confusiones. */
const ALFABETO_REFERENCIA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const REGEX_REFERENCIA = /^KUA-[A-HJKMNP-Z2-9]{6}$/;

/** Referencia `KUA-XXXXXX` (viaja como `order` a Payku). La unicidad se verifica en la transacción. */
export function generarReferencia(aleatorio: (max: number) => number = randomInt): string {
  let sufijo = "";
  for (let i = 0; i < 6; i++) sufijo += ALFABETO_REFERENCIA[aleatorio(ALFABETO_REFERENCIA.length)];
  return `KUA-${sufijo}`;
}

/** ¿Hay una URL pública https para que Payku notifique? (sin ella, el usuario usa "Actualizar estado"). */
export function hayUrlPublica(origenesApp: string | undefined): boolean {
  return urlsDeCobro(origenesApp, { cobroId: "x", firma: "x" }).urlNotificacion !== undefined;
}

/**
 * URLs que se le entregan al proveedor. La base sale de configuración
 * (`KUADRAI_ORIGEN_APP`, primer origen), nunca del header Host (inyectable).
 * `urlreturn` va a la página pública `/pago/exitoso` (el pagador no tiene sesión;
 * `/cobros` lo mandaba al login). `urlnotify` solo si la base es https (el port lo
 * exige; en local no hay webhook) y lleva el cobro (`c`) y su firma (`t`, ver
 * `firmaNotificacion`). Detalle y URLs del panel: docs/payku-urls.md.
 */
export function urlsDeCobro(
  origenesApp: string | undefined,
  notificacion: { cobroId: string; firma: string },
): { urlRetorno: string; urlNotificacion?: string } {
  const primero = origenesApp?.split(",")[0]?.trim();
  let base = "http://localhost:3000";
  if (primero) {
    try {
      const u = new URL(primero);
      if (u.protocol === "https:" || u.protocol === "http:") base = u.origin;
    } catch {
      // Configuración inválida: se queda en localhost (sin webhook).
    }
  }
  const urlRetorno = urlRetornoPago(base);
  if (!base.startsWith("https://")) return { urlRetorno };
  const q = new URLSearchParams({ c: notificacion.cobroId, t: notificacion.firma });
  return { urlRetorno, urlNotificacion: `${base}/api/webhooks/payku?${q.toString()}` };
}
