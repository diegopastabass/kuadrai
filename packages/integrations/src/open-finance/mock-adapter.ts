import {
  ConsentimientoInvalidoError,
  FechaSchema,
  MovimientoCuentaSchema,
  SaldoCuentaSchema,
  TitularCuentaSchema,
  type AlcanceOpenFinance,
  type MovimientoCuenta,
  type OpenFinanceProvider,
  type SaldoCuenta,
  type TitularCuenta,
} from "@kuadrai/shared";

/**
 * Finanzas abiertas en modo demostración (§6.6, docs/open-finance.md).
 * - Solo LECTURA: kuadrAI no es PSIP y no inicia pagos.
 * - Sin conexión a bancos, sin scraping y sin credenciales: todo es sintético.
 * - Cada llamada exige un consentimiento vigente con el alcance pedido. La
 *   fuente de verdad del consentimiento se inyecta (`verificarConsentimiento`):
 *   en la app la lee desde Firestore.
 */

/** Lo mínimo que el adapter necesita saber de un consentimiento. */
export interface ConsentimientoVerificado {
  estado: "pendiente" | "autorizado" | "rechazado" | "expirado" | "revocado";
  /** Último día de vigencia (YYYY-MM-DD, hora de Santiago), inclusive. */
  vigenteHasta: string;
  alcances: readonly string[];
}

/** Devuelve `null`/`undefined` si el consentimiento no existe. */
export type VerificadorConsentimiento = (
  consentId: string,
) => ConsentimientoVerificado | null | undefined | Promise<ConsentimientoVerificado | null | undefined>;

export interface OpcionesMockOpenFinance {
  verificarConsentimiento: VerificadorConsentimiento;
  /** Reloj inyectable (tests). Por defecto, `new Date()`. */
  reloj?: () => Date;
}

const FORMATO_FECHA_SANTIAGO = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Santiago",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Fecha calendario (YYYY-MM-DD) de un instante, en hora de Santiago. */
export function fechaSantiago(instante: Date): string {
  return FORMATO_FECHA_SANTIAGO.format(instante);
}

function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Cuentas sintéticas: solo los últimos 4 dígitos, nunca el número completo. */
const CUENTAS = [
  { cuentaId: "mock-cta-corriente", cuentaEnmascarada: "****1234", tipo: "corriente", disponible: 1_284_350, contable: 1_310_350 },
  { cuentaId: "mock-cta-vista", cuentaEnmascarada: "****5678", tipo: "vista", disponible: 96_400, contable: 96_400 },
] as const;

/** Movimientos sintéticos relativos a "hoy" (días hacia atrás). Glosas sin RUT ni cuentas. */
const MOVIMIENTOS: ReadonlyArray<{ diasAtras: number; cuentaId: string; monto: number; glosa: string }> = [
  { diasAtras: 1, cuentaId: "mock-cta-corriente", monto: 508_500, glosa: "Transferencia recibida · cliente ****" },
  { diasAtras: 2, cuentaId: "mock-cta-corriente", monto: -45_990, glosa: "Pago proveedor · insumos" },
  { diasAtras: 4, cuentaId: "mock-cta-vista", monto: -18_750, glosa: "Compra supermercado" },
  { diasAtras: 6, cuentaId: "mock-cta-corriente", monto: 120_000, glosa: "Abono link de cobro" },
  { diasAtras: 9, cuentaId: "mock-cta-corriente", monto: -3_990, glosa: "Comisión mantención cuenta" },
  { diasAtras: 12, cuentaId: "mock-cta-vista", monto: -32_400, glosa: "Pago cuenta de luz" },
  { diasAtras: 15, cuentaId: "mock-cta-corriente", monto: 350_000, glosa: "Transferencia recibida · cliente ****" },
  { diasAtras: 21, cuentaId: "mock-cta-corriente", monto: -91_500, glosa: "Pago impuestos mensuales" },
  { diasAtras: 27, cuentaId: "mock-cta-vista", monto: 60_000, glosa: "Traspaso entre cuentas propias" },
  { diasAtras: 40, cuentaId: "mock-cta-corriente", monto: -250_000, glosa: "Pago arriendo local" },
];

export class MockOpenFinanceAdapter implements OpenFinanceProvider {
  readonly nombre = "mock" as const;
  private readonly verificar: VerificadorConsentimiento;
  private readonly reloj: () => Date;

  constructor(opciones: OpcionesMockOpenFinance) {
    this.verificar = opciones.verificarConsentimiento;
    this.reloj = opciones.reloj ?? (() => new Date());
  }

  async obtenerSaldos(consentId: string): Promise<SaldoCuenta[]> {
    await this.exigir(consentId, "saldos");
    const hoy = fechaSantiago(this.reloj());
    return CUENTAS.map((c) => SaldoCuentaSchema.parse({ ...c, fecha: hoy }));
  }

  async obtenerMovimientos(consentId: string, desde: string, hasta: string): Promise<MovimientoCuenta[]> {
    const d = FechaSchema.parse(desde);
    const h = FechaSchema.parse(hasta);
    if (d > h) throw new RangeError("Rango de fechas inválido: `desde` es posterior a `hasta`");
    await this.exigir(consentId, "transacciones");
    const hoy = fechaSantiago(this.reloj());
    return MOVIMIENTOS.map((m) =>
      MovimientoCuentaSchema.parse({
        cuentaId: m.cuentaId,
        fecha: sumarDias(hoy, -m.diasAtras),
        monto: m.monto,
        glosaEnmascarada: m.glosa,
      }),
    ).filter((m) => m.fecha >= d && m.fecha <= h);
  }

  async obtenerTitular(consentId: string): Promise<TitularCuenta> {
    await this.exigir(consentId, "titular");
    return TitularCuentaSchema.parse({ nombre: "Titular Demo", rutEnmascarado: "**.***.***-*" });
  }

  /**
   * El mock no guarda nada (datos deterministas), así que no hay qué borrar.
   * El acceso se corta porque el verificador lee el estado `revocado` en la
   * fuente de verdad. Un adaptador real debe además borrar lo traído (NCG 569).
   */
  async revocar(consentId: string): Promise<void> {
    void consentId;
  }

  private async exigir(consentId: string, alcance: AlcanceOpenFinance): Promise<void> {
    const c = await this.verificar(consentId);
    if (!c) throw new ConsentimientoInvalidoError("inexistente");
    if (c.estado === "revocado") throw new ConsentimientoInvalidoError("revocado");
    const hoy = fechaSantiago(this.reloj());
    if (c.estado === "expirado" || c.vigenteHasta < hoy) throw new ConsentimientoInvalidoError("expirado");
    // Pendiente o rechazado: no hay autorización que usar.
    if (c.estado !== "autorizado") throw new ConsentimientoInvalidoError("inexistente");
    if (!c.alcances.includes(alcance)) throw new ConsentimientoInvalidoError("alcance");
  }
}

/**
 * Elige el proveedor de finanzas abiertas. Hoy siempre es el mock: el SFA rige
 * desde julio de 2027 y no hay agregador contratado.
 * TODO(legal): un adaptador real exige contrato con un agregador o la
 * inscripción como PSBI en el SFA; nunca credenciales bancarias del usuario.
 */
export function crearOpenFinanceProvider(
  _env: Readonly<Record<string, string | undefined>>,
  opciones: OpcionesMockOpenFinance,
): MockOpenFinanceAdapter {
  return new MockOpenFinanceAdapter(opciones);
}
