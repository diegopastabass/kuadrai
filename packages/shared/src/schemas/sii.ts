import { z } from "zod";
import { BlindIndexSchema, ClpSchema, ClpPositivoSchema, DocBaseSchema, FechaSchema, IdSchema, RolSchema, SealedBoxSchema } from "./common";

// ---------- Usuario ----------
export const TipoContribuyenteSchema = z.enum(["persona_natural", "empresa"]);

export const UserProfileSchema = z.object({
  uid: IdSchema,
  roles: z.array(RolSchema).min(1),
  nombreVisible: z.string().min(1).max(80),
  tipoContribuyente: TipoContribuyenteSchema,
  llevaContabilidad: z.boolean(),
  inicioActividades: z.boolean(),
  rutSealed: SealedBoxSchema.optional(),
  rutIndex: BlindIndexSchema.optional(),
  creadoEn: z.number().int(),
  /** Aceptación del aviso de privacidad al registrarse (T-55): versión del texto y cuándo. */
  privacidad: z
    .object({
      version: z.string().min(1).max(32),
      aceptadaEn: z.number().int(),
    })
    .optional(),
});
export type UserProfile = z.infer<typeof UserProfileSchema>;

// ---------- Contrapartes (clientes, proveedores, freelancers) ----------
export const CounterpartySchema = DocBaseSchema.extend({
  nombre: z.string().min(1).max(120),
  tipo: z.enum(["pyme", "persona", "freelancer", "proveedor"]),
  /** Si está obligada a retener honorarios (persona jurídica o con contabilidad). */
  retieneHonorarios: z.boolean(),
  rutSealed: SealedBoxSchema.optional(),
  rutIndex: BlindIndexSchema.optional(),
  contactoSealed: SealedBoxSchema.optional(),
  /** uid de kuadrAI si la contraparte también es usuaria (agentes que se pagan entre ellos). */
  uidVinculado: IdSchema.optional(),
});
export type Counterparty = z.infer<typeof CounterpartySchema>;

// ---------- Documentos tributarios (fuente: docs/tributario-cl.md) ----------
export const CODIGOS_DTE = {
  33: "Factura Electrónica",
  34: "Factura No Afecta o Exenta Electrónica",
  39: "Boleta Electrónica",
  41: "Boleta Exenta Electrónica",
  52: "Guía de Despacho Electrónica",
  56: "Nota de Débito Electrónica",
  61: "Nota de Crédito Electrónica",
  110: "Factura de Exportación Electrónica",
  111: "Nota de Débito de Exportación Electrónica",
  112: "Nota de Crédito de Exportación Electrónica",
} as const;

export const TipoDocumentoSchema = z.union([
  z.object({ clase: z.literal("dte"), codigo: z.union([z.literal(33), z.literal(34), z.literal(39), z.literal(41), z.literal(52), z.literal(56), z.literal(61), z.literal(110), z.literal(111), z.literal(112)]) }),
  z.object({ clase: z.literal("honorarios"), codigo: z.enum(["BHE", "BTE"]) }),
  /** Invoice de proveedor extranjero: no es DTE, se ingresa por PDF/OCR. */
  z.object({ clase: z.literal("invoice_extranjera") }),
]);

export const TaxDocumentSchema = DocBaseSchema.extend({
  tipo: TipoDocumentoSchema,
  direccion: z.enum(["emitido", "recibido"]),
  folio: z.string().min(1).max(40),
  fechaEmision: FechaSchema,
  contraparteId: IdSchema.optional(),
  contraparteNombre: z.string().max(120),
  /** RUT de la contraparte (p. ej. importado del RCV): sellado + blind index, NUNCA en claro. */
  rutSealed: SealedBoxSchema.optional(),
  rutIndex: BlindIndexSchema.optional(),
  neto: ClpSchema,
  iva: ClpSchema,
  exento: ClpSchema,
  total: ClpSchema,
  /** Moneda original (invoices internacionales); los montos CLP se calculan con tipoCambio. */
  moneda: z.string().length(3).default("CLP"),
  /** Monto en unidades menores de la moneda original (centavos), entero. */
  montoMonedaOriginalMinor: z.number().int().safe().optional(),
  /** Tipo de cambio como decimal en texto ("948.37") para no perder precisión; la conversión a CLP redondea en un solo helper. */
  tipoCambio: z.object({
    valor: z.string().regex(/^\d+(\.\d{1,6})?$/).refine((v) => Number(v) > 0, { message: "tipoCambio debe ser mayor que 0" }),
    fecha: FechaSchema,
    fuente: z.string().max(200),
  }).optional(),
  estadoPago: z.enum(["pendiente", "pagado_parcial", "pagado", "anulado"]),
  origen: z.enum(["mock", "rcv_archivo", "ocr", "manual"]),
});
export type TaxDocument = z.infer<typeof TaxDocumentSchema>;

/** Obligaciones y deudas tributarias (F29, giros, renta). Plazos en tabla de configuración. */
export const ObligationSchema = DocBaseSchema.extend({
  tipo: z.enum(["F29", "giro", "renta_F22", "ppm", "retencion", "otro"]),
  descripcion: z.string().max(200),
  periodo: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  vencimiento: FechaSchema,
  monto: ClpPositivoSchema,
  estado: z.enum(["pendiente", "pagada", "vencida"]),
  fuente: z.string().max(200),
});
export type Obligation = z.infer<typeof ObligationSchema>;
