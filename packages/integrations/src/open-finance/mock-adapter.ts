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
import { CARTOLA_DEMO, fechaMovimientoDemo } from "./cartola-demo";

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

/** Cuentas sintéticas: solo los últimos 4 dígitos, nunca el número completo. */
const CUENTAS = [
  { cuentaId: "mock-cta-corriente", cuentaEnmascarada: "****1234", tipo: "corriente", disponible: 1_284_350, contable: 1_310_350 },
  { cuentaId: "mock-cta-vista", cuentaEnmascarada: "****5678", tipo: "vista", disponible: 96_400, contable: 96_400 },
] as const;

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
    const movimientos: MovimientoCuenta[] = [];
    for (const m of CARTOLA_DEMO) {
      const fecha = fechaMovimientoDemo(m, hoy);
      if (fecha === null || fecha < d || fecha > h) continue;
      movimientos.push(MovimientoCuentaSchema.parse({ cuentaId: m.cuentaId, fecha, monto: m.monto, glosaEnmascarada: m.glosa }));
    }
    return movimientos;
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
