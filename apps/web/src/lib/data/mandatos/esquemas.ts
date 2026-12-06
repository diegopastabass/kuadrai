/**
 * Entradas de las Server Actions de mandatos (Zod), textos legibles y límites.
 * Sin `server-only`: el formulario del cliente importa tipos y textos. El
 * servidor vuelve a validar todo.
 */
import { z } from "zod";
import { clp, ClpPositivoSchema, FechaSchema, formatearClp, type Mandate } from "@kuadrai/shared";
import { esFechaValida, fechaLegible } from "@/lib/data/honorarios/reglas";
import { textoSeguro } from "@/lib/data/honorarios/esquemas";

export const RUTA_MANDATOS = "/mandatos";

/**
 * Máximo por pago que se puede firmar. El máximo por operación de mover-plata-cl
 * es $1.000.000, pero sobre $300.000 se exige segunda aprobación y aún no hay
 * reautenticación reciente.
 * TODO(auth): subir a 1_000_000 cuando la sesión exponga `auth_time` y la
 * segunda aprobación pueda otorgarse.
 */
export const MAXIMO_POR_PAGO_MANDATO = 300_000;
/** Tope del total de un mandato (demo). */
export const MAXIMO_TOTAL_MANDATO = 20_000_000;
/** Vigencia máxima de un mandato. */
export const VIGENCIA_MAXIMA_DIAS = 366;
/** Mandatos activos (vigentes o suspendidos) por persona: la retención interna suspende hasta 100. */
export const MAX_MANDATOS_ACTIVOS = 50;
/** Tope de mandatos por alerta (`RetencionInternaSchema.mandatosSuspendidos`). */
export const MAX_MANDATOS_POR_ALERTA = 100;

const IdEntradaSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/, "Identificador inválido.");

const montoMandato = (campo: string, max: number) =>
  ClpPositivoSchema.min(1, `${campo} tiene que ser mayor que $0.`).max(max, `${campo} no puede superar ${formatearClp(clp(max))}.`);

export const EntradaCrearMandatoSchema = z
  .object({
    contraparteUid: IdEntradaSchema,
    maxPorOperacion: montoMandato("El máximo por pago", MAXIMO_POR_PAGO_MANDATO),
    maxTotal: montoMandato("El total", MAXIMO_TOTAL_MANDATO),
    vigenteHasta: FechaSchema.refine(esFechaValida, { message: "La fecha no es válida." }),
    proposito: textoSeguro(150).pipe(z.string().min(3, "Cuenta para qué es el mandato en al menos 3 letras.")),
  })
  .strict()
  .refine((e) => e.maxPorOperacion <= e.maxTotal, { message: "El máximo por pago no puede superar el total.", path: ["maxPorOperacion"] });
export type EntradaCrearMandato = z.infer<typeof EntradaCrearMandatoSchema>;

export const EntradaRevocarMandatoSchema = z.object({ mandatoId: IdEntradaSchema }).strict();

export type EstadoAccionMandato =
  | { estado: "inicial" }
  | { estado: "ok"; mensaje: string }
  | { estado: "error"; mensaje: string; porCampo?: Record<string, string> };

export const ESTADO_INICIAL_MANDATO: EstadoAccionMandato = { estado: "inicial" };

/** Quita caracteres de control, de dirección (bidi) y de ancho cero (suplantación visual). */
export function quitarInvisibles(texto: string): string {
  return texto.replace(/[\u0000-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, "");
}

/**
 * Primer tramo de `nombreVisible` ("Camila · Cerámica" → "Camila") sin caracteres
 * de control, de dirección (bidi) ni de ancho cero, que permiten suplantar un
 * nombre a la vista. Sin recortar el largo.
 */
export function limpiarNombreVisible(nombreVisible: string | undefined): string {
  return quitarInvisibles((nombreVisible ?? "").split("·")[0]!).trim();
}

/** "Diego · Desarrollador freelance" → "Diego" (solo el nombre, nada más del freelancer). */
export function nombreCorto(nombreVisible: string | undefined): string {
  const limpio = limpiarNombreVisible(nombreVisible);
  return (limpio || "tu prestador").slice(0, 60);
}

/** "31-12-2026" → "31/12/2026". */
function fechaConBarras(fecha: string): string {
  return fechaLegible(fecha).replaceAll("-", "/");
}

/**
 * Texto legible del mandato (§6.0): lo que la persona firma. Queda dentro de
 * la firma JWS, así que cambiarlo invalida el mandato.
 */
export function textoLegibleMandato(m: { nombre: string; maxPorOperacion: number; maxTotal: number; proposito: string; vigenteHasta: string }): string {
  const porPago = formatearClp(clp(m.maxPorOperacion));
  const total = formatearClp(clp(m.maxTotal));
  const tope = m.maxTotal === m.maxPorOperacion ? `hasta ${porPago}` : `hasta ${porPago} por pago (${total} en total)`;
  return `kuadrAI puede preparar pagos ${tope} a ${m.nombre} por ${m.proposito}, hasta el ${fechaConBarras(m.vigenteHasta)}; tú confirmas cada pago.`.slice(0, 500);
}

export const ETIQUETAS_ESTADO_MANDATO: Record<Mandate["estado"], { etiqueta: string; icono: "success" | "clock" | "close" | "error"; color: "success" | "warning" | "secondary" | "error" }> = {
  vigente: { etiqueta: "Vigente", icono: "success", color: "success" },
  suspendido: { etiqueta: "En pausa por una alerta", icono: "clock", color: "warning" },
  revocado: { etiqueta: "Revocado", icono: "close", color: "secondary" },
  expirado: { etiqueta: "Vencido", icono: "error", color: "secondary" },
};
