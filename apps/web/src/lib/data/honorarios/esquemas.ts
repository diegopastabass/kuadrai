/**
 * Entradas de las Server Actions de honorarios (Zod) y la forma de su respuesta.
 * Sin `server-only`: el formulario del cliente importa los tipos y los textos.
 * El servidor vuelve a validar siempre: nada de lo que manda el cliente se cree.
 */
import { z } from "zod";
import { ClpPositivoSchema, FechaSchema } from "@kuadrai/shared";
import { esFechaValida, MAX_DIAS_PERIODO } from "./reglas";

const fechaReal = FechaSchema.refine(esFechaValida, { message: "La fecha no es válida." });

/** Id de documento que llega del cliente: sin "/" ni otros caracteres que cambien la ruta en Firestore. */
const IdEntradaSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/, "Identificador inválido.");

// Caracteres de control y de dirección bidi (spoofing de texto). La nota admite saltos de línea.
const CONTROL_O_BIDI = /[\u0000-\u001F\u007F‪-‮⁦-⁩]/;
const CONTROL_O_BIDI_SALVO_SALTO = /[\u0000-\u0009\u000B-\u001F\u007F‪-‮⁦-⁩]/;
const MENSAJE_CARACTERES = "Quita los caracteres especiales o invisibles del texto.";

/** Texto libre recortado y sin caracteres de control ni bidi. */
export function textoSeguro(max: number, opciones: { permitirSaltos?: boolean } = {}) {
  const prohibidos = opciones.permitirSaltos ? CONTROL_O_BIDI_SALVO_SALTO : CONTROL_O_BIDI;
  return z
    .string()
    .trim()
    .max(max, `Máximo ${max} caracteres.`)
    .refine((t) => !prohibidos.test(t), { message: MENSAJE_CARACTERES });
}

function diasEntre(desde: string, hasta: string): number {
  return (Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000;
}

/** Nuevo acuerdo. `clienteRetiene`, `clienteUid` y `requiereBte` NO vienen del formulario: los calcula el servidor. */
export const EntradaCrearAcuerdoSchema = z
  .object({
    clienteId: IdEntradaSchema,
    servicio: textoSeguro(200).pipe(z.string().min(3, "Describe el servicio en al menos 3 letras.")),
    unidad: z.enum(["hora", "dia", "proyecto"]),
    monto: ClpPositivoSchema.min(1, "La tarifa tiene que ser mayor que $0.").max(100_000_000, "Revisa la tarifa: parece demasiado alta."),
    desde: fechaReal,
    hasta: fechaReal,
    diasHabilesSolamente: z.boolean(),
    permiteMedioDia: z.boolean(),
    permiteHorasExtra: z.boolean(),
  })
  .strict()
  .refine((e) => e.desde <= e.hasta, { message: "La fecha de término no puede ser anterior a la de inicio.", path: ["hasta"] })
  .refine((e) => diasEntre(e.desde, e.hasta) < MAX_DIAS_PERIODO, { message: "El período no puede pasar de dos años.", path: ["hasta"] });
export type EntradaCrearAcuerdo = z.input<typeof EntradaCrearAcuerdoSchema>;

export const EntradaRegistrarServicioSchema = z
  .object({
    agreementId: IdEntradaSchema,
    fecha: fechaReal,
    cantidad: z.number().positive("La cantidad tiene que ser mayor que cero.").max(24, "Un día tiene como máximo 24 horas."),
    hito: textoSeguro(200).optional(),
    nota: textoSeguro(500, { permitirSaltos: true }).optional(),
  })
  .strict();
export type EntradaRegistrarServicio = z.input<typeof EntradaRegistrarServicioSchema>;

export const EntradaEliminarRegistroSchema = z.object({ agreementId: IdEntradaSchema, entryId: IdEntradaSchema }).strict();
export type EntradaEliminarRegistro = z.input<typeof EntradaEliminarRegistroSchema>;

/** Respuesta de toda acción: ok, o errores en español claro (por campo y generales). */
export type EstadoAccion =
  | { estado: "inicial" }
  | { estado: "ok"; mensaje: string; id?: string }
  | { estado: "error"; errores: string[]; porCampo?: Record<string, string> };

export const ESTADO_INICIAL: EstadoAccion = { estado: "inicial" };
