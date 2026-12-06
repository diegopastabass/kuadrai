import {
  construirCuerpoPayout,
  ErrorPayout,
  ID_PAYOUT,
  type CrearPayoutInput,
  type EstadoPaykuPayout,
  type EstadoPayoutConsultado,
  type PayoutCreado,
  type PayoutProvider,
} from "./payout-adapter";

/**
 * PayOut sin red para emuladores, tests y la demo. Imita los montos del sandbox
 * de Payku (docs/payku-payout-cl.md §8):
 * - 1000, 2000 y 3000 → `success`;
 * - 1500, 2500 y 3500 → `banking_error`;
 * - cualquier otro monto → `processing` en la primera consulta y `success` en la siguiente.
 * Identificadores deterministas (`mockpo_<order>`). No guarda la cuenta ni el
 * RUT: valida la entrada igual que el adaptador real y la descarta.
 */

export const MONTOS_SANDBOX_APROBADOS: ReadonlySet<number> = new Set([1000, 2000, 3000]);
export const MONTOS_SANDBOX_RECHAZADOS: ReadonlySet<number> = new Set([1500, 2500, 3500]);

interface PayoutMockGuardado {
  order: string;
  monto: number;
  consultas: number;
}

export interface AlmacenPayoutMock {
  payouts: Map<string, PayoutMockGuardado>;
}

export function crearAlmacenPayoutMock(): AlmacenPayoutMock {
  return { payouts: new Map() };
}

export const idPayoutMock = (order: string) => `mockpo_${order}`;

export class MockPayoutAdapter implements PayoutProvider {
  readonly nombre = "mock" as const;
  readonly #almacen: AlmacenPayoutMock;

  constructor(almacen: AlmacenPayoutMock = crearAlmacenPayoutMock()) {
    this.#almacen = almacen;
  }

  async crearPayout(input: CrearPayoutInput): Promise<PayoutCreado> {
    const cuerpo = construirCuerpoPayout(input);
    const order = String(cuerpo.order);
    const id = idPayoutMock(order);
    if (this.#almacen.payouts.has(id)) throw new ErrorPayout("duplicado");
    this.#almacen.payouts.set(id, { order, monto: Number(cuerpo.amount), consultas: 0 });
    return { identificadorPayout: id, identificadorWallet: "mockwallet" };
  }

  async consultarPayout(identificador: string): Promise<EstadoPayoutConsultado> {
    if (typeof identificador !== "string" || !ID_PAYOUT.test(identificador)) throw new ErrorPayout("id_invalido");
    const p = this.#almacen.payouts.get(identificador);
    if (!p) throw new ErrorPayout("no_encontrado");
    p.consultas += 1;
    let estado: EstadoPaykuPayout;
    if (MONTOS_SANDBOX_APROBADOS.has(p.monto)) estado = "success";
    else if (MONTOS_SANDBOX_RECHAZADOS.has(p.monto)) estado = "banking_error";
    else estado = p.consultas <= 1 ? "processing" : "success";
    return {
      identificadorPayout: identificador,
      estado,
      order: p.order,
      monto: p.monto,
      conMotivoRechazo: estado === "banking_error",
    };
  }

  /**
   * SOLO modo demo: registra un payout mock ya guardado en Firestore (p. ej. tras
   * reiniciar el servidor), sin pisar uno existente.
   */
  registrarExistente(p: { order: string; monto: number }): void {
    const id = idPayoutMock(p.order);
    if (!ID_PAYOUT.test(id) || this.#almacen.payouts.has(id)) return;
    this.#almacen.payouts.set(id, { order: p.order, monto: p.monto, consultas: 0 });
  }
}
