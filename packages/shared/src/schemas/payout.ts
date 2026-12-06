import { z } from "zod";
import { ClpPositivoSchema, DocBaseSchema, IdSchema, InstanteSchema, SealedBoxSchema } from "./common";

/**
 * PayOut de Payku desde la wallet de la propia pyme: SOLO en sandbox, con firma humana
 * (ADR-0008). Estos documentos solo los escribe y lee el servidor (SERVER_ONLY_COLLECTIONS).
 */

/** Tipo de cuenta según Payku Chile: 1 Corriente · 2 Vista/Cuenta RUT · 3 Ahorro. */
export const TipoCuentaBancariaSchema = z.enum(["1", "2", "3"]);

/** Código de banco de `GET /api/banks?currency=clp` (por ejemplo "0001" o "0012"). */
export const CodigoBancoSchema = z.string().regex(/^\d{3,4}$/);

/**
 * Cuenta de cobro que registra el propio receptor (freelancer) para recibir payouts.
 * Titular, RUT y número de cuenta van sellados con AES-256-GCM (envelope, AAD = uid + ruta);
 * la pyme nunca los ve: solo `bancoNombre` y `ultimos4`.
 */
export const PayoutAccountSchema = DocBaseSchema.extend({
  bancoCodigo: CodigoBancoSchema,
  bancoNombre: z.string().min(2).max(80),
  tipoCuenta: TipoCuentaBancariaSchema,
  /** Últimos 4 dígitos visibles de la cuenta, para mostrar "Banco ••• 1234". */
  ultimos4: z.string().regex(/^\d{4}$/),
  titularNombreSealed: SealedBoxSchema,
  titularRutSealed: SealedBoxSchema,
  numeroCuentaSealed: SealedBoxSchema,
  /** Blind index del RUT del titular: debe calzar con el RUT del emisor de la boleta. */
  titularRutIndex: z.string().regex(/^[0-9a-f]{64}$/),
  /** Blind index del par banco + cuenta: detecta una misma cuenta usada por varios receptores (mula). */
  cuentaIndex: z.string().regex(/^[0-9a-f]{64}$/),
  estado: z.enum(["activa", "revocada"]),
  /**
   * Cuándo empezó a valer como destino (T-44c): se fija al crear, al reactivar y al
   * cambiar `titularRutIndex`. El enfriamiento de la cuenta nueva usa este campo,
   * nunca `creadoEn`. Opcional por compatibilidad con cuentas de T-44a: si falta,
   * la cuenta se trata como recién activada (falla cerrado).
   */
  activadaEn: InstanteSchema.optional(),
});
export type PayoutAccount = z.infer<typeof PayoutAccountSchema>;

/**
 * Reserva de un número de cuenta (`payoutAccountIndex/{cuentaIndex}`, T-44c): un par
 * banco + cuenta pertenece a un solo uid. Se crea con `tx.create` al registrar la
 * cuenta y se conserva aunque la cuenta se revoque, como señal histórica de cuenta
 * mula. Solo servidor (SERVER_ONLY_COLLECTIONS).
 */
export const PayoutAccountIndexSchema = DocBaseSchema.extend({
  /** = `cuentaIndex` (blind index del par banco + cuenta). */
  id: z.string().regex(/^[0-9a-f]{64}$/),
  /** Cuenta de cobro que tomó la reserva por primera vez. */
  payoutAccountId: IdSchema,
});
export type PayoutAccountIndex = z.infer<typeof PayoutAccountIndexSchema>;

/** Estados de un payout: los de Payku más los propios del flujo de kuadrAI. */
export const EstadoPayoutSchema = z.enum([
  /** Lock tomado, aún no se llama a Payku. */
  "reservado",
  /** Payku lo aceptó (`status: success` al crear); falta la confirmación. */
  "pending",
  "processing",
  "success",
  "banking_error",
  "fraud_prevention",
  /** Payku respondió `failed` o rechazó la validación: no salió plata. */
  "fallido",
  /** Timeout o error sin respuesta clara: NO se reintenta solo (ADR-0008 §6). */
  "incierto",
]);
export type EstadoPayout = z.infer<typeof EstadoPayoutSchema>;

/**
 * Un payout por pago preparado: el id del documento es el id del `preparedPayment`
 * y viaja como `order` a Payku.
 */
export const PayoutSchema = DocBaseSchema.extend({
  preparedPaymentId: IdSchema,
  chargeId: IdSchema,
  /** uid del receptor (freelancer). */
  cobradorId: IdSchema,
  payoutAccountId: IdSchema,
  monto: ClpPositivoSchema.positive(),
  estado: EstadoPayoutSchema,
  /** `identifier_payout` de Payku, para reconsultar con `GET /api/payoutv3/{id}`. */
  identificadorPayout: z.string().max(80).optional(),
  /**
   * Proveedor que emitió `identificadorPayout` (T-60): se guarda junto con él y la
   * reconsulta exige que el proveedor activo sea el mismo (un id del mock nunca se
   * consulta en Payku ni al revés). Opcional por compatibilidad: los payouts previos
   * no lo tienen.
   */
  provider: z.enum(["payku", "mock"]).optional(),
  /** Código del motivo de rechazo, sin datos del titular. */
  motivoRechazo: z.string().max(200).optional(),
  /** Hash de la firma humana consumida (un solo uso). */
  firmaHash: z.string().regex(/^[0-9a-f]{64}$/),
  ultimaReconsultaEn: InstanteSchema.optional(),
});
export type Payout = z.infer<typeof PayoutSchema>;
