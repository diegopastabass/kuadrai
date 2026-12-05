import { z } from "zod";
import { ClpPositivoSchema, ClpSchema, FechaSchema } from "../schemas/common";

/**
 * Port de finanzas abiertas (§6.6, docs/open-finance.md). "Listo para el SFA":
 * el SFA rige desde julio de 2027; hoy solo existe MockOpenFinanceAdapter.
 * Solo LECTURA (saldos, movimientos, titular): kuadrAI no es PSIP y no inicia pagos.
 * Toda llamada exige un consentimiento vigente (`consentId`) con el alcance pedido.
 */
export interface OpenFinanceProvider {
  readonly nombre: "mock" | "agregador";
  obtenerSaldos(consentId: string): Promise<SaldoCuenta[]>;
  obtenerMovimientos(consentId: string, desde: string, hasta: string): Promise<MovimientoCuenta[]>;
  obtenerTitular(consentId: string): Promise<TitularCuenta>;
  /** Al revocar: cortar acceso y borrar los datos traídos (NCG 569). */
  revocar(consentId: string): Promise<void>;
}

/** Alcances (categorías de datos, NCG 569 Tabla 3) que kuadrAI puede pedir. */
export const AlcanceOpenFinanceSchema = z.enum(["saldos", "transacciones", "titular"]);
export type AlcanceOpenFinance = z.infer<typeof AlcanceOpenFinanceSchema>;

/** Vigencias permitidas por la NCG 569 (máximo 36 meses). */
export const VigenciaConsentimientoSchema = z.enum(["un_uso", "7d", "1m", "3m", "6m", "12m", "36m"]);
export type VigenciaConsentimiento = z.infer<typeof VigenciaConsentimientoSchema>;

export const SolicitudConsentimientoSchema = z.object({
  institucion: z.string().min(1).max(120),
  finalidad: z.string().min(1).max(500),
  alcances: z.array(AlcanceOpenFinanceSchema).min(1),
  vigencia: VigenciaConsentimientoSchema,
});
export type SolicitudConsentimiento = z.infer<typeof SolicitudConsentimientoSchema>;

export const SaldoCuentaSchema = z.object({
  cuentaId: z.string().max(64),
  /** Número enmascarado (****1234): nunca el número completo. */
  cuentaEnmascarada: z.string().regex(/^\*{4}\d{4}$/),
  tipo: z.enum(["corriente", "vista", "ahorro", "rut"]),
  disponible: ClpSchema,
  contable: ClpSchema,
  fecha: FechaSchema,
});
export type SaldoCuenta = z.infer<typeof SaldoCuentaSchema>;

export const MovimientoCuentaSchema = z.object({
  cuentaId: z.string().max(64),
  fecha: FechaSchema,
  monto: ClpSchema,
  /** Glosa ya enmascarada por el adapter (sin RUT ni números de cuenta completos). */
  glosaEnmascarada: z.string().max(200),
});
export type MovimientoCuenta = z.infer<typeof MovimientoCuentaSchema>;

export const TitularCuentaSchema = z.object({
  nombre: z.string().max(120),
  /** Solo para comparar con el emisor (mover-plata-cl); el adapter no lo persiste en claro. */
  rutEnmascarado: z.string().max(20),
  saldoTotal: ClpPositivoSchema.optional(),
});
export type TitularCuenta = z.infer<typeof TitularCuentaSchema>;

export class ConsentimientoInvalidoError extends Error {
  constructor(readonly codigo: "inexistente" | "expirado" | "revocado" | "alcance") {
    super(`Consentimiento inválido: ${codigo}`);
    this.name = "ConsentimientoInvalidoError";
  }
}
