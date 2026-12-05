import {
  CobroCreadoSchema,
  CrearCobroInputSchema,
  type CobroCreado,
  type CrearCobroInput,
  type EstadoCobroProveedor,
  type EstadoPayku,
  type PaymentProvider,
} from "@kuadrai/shared";
import { ErrorPago } from "./errores";

/**
 * Proveedor de cobros sin red, para tests y para la demo sin token de Payku.
 * Mismos estados que Payku. No mueve plata: solo guarda en memoria.
 */

export const URL_CHECKOUT_MOCK = "https://checkout.mock.kuadrai.test";

/** Almacén en memoria inyectable (la app lo deja en `globalThis` para compartirlo entre requests). */
export interface AlmacenMock {
  cobros: Map<string, EstadoCobroProveedor>;
}

export function crearAlmacenMock(): AlmacenMock {
  return { cobros: new Map() };
}

const ID_MOCK = /^[A-Za-z0-9_-]{1,80}$/;

export interface OpcionesMock {
  ahora?: () => number;
}

export class MockPaymentAdapter implements PaymentProvider {
  readonly nombre = "mock" as const;
  readonly #almacen: AlmacenMock;
  readonly #ahora: () => number;

  constructor(almacen: AlmacenMock = crearAlmacenMock(), opciones: OpcionesMock = {}) {
    this.#almacen = almacen;
    this.#ahora = opciones.ahora ?? Date.now;
  }

  async crearCobro(input: CrearCobroInput): Promise<CobroCreado> {
    const datos = CrearCobroInputSchema.safeParse(input);
    if (!datos.success) throw new ErrorPago("entrada_invalida");
    // Mismo formato que el seed (`mock_<referencia>`): permite rehidratar el almacén en la demo.
    const providerId = `mock_${datos.data.referencia}`;
    if (this.#almacen.cobros.has(providerId)) throw new ErrorPago("duplicado");
    this.#almacen.cobros.set(providerId, {
      providerId,
      estado: "register",
      referencia: datos.data.referencia,
      monto: datos.data.monto,
      moneda: "CLP",
    });
    return CobroCreadoSchema.parse({ providerId, url: `${URL_CHECKOUT_MOCK}/${providerId}` });
  }

  async consultarCobro(providerId: string): Promise<EstadoCobroProveedor> {
    if (!ID_MOCK.test(providerId)) throw new ErrorPago("id_invalido");
    const cobro = this.#almacen.cobros.get(providerId);
    if (!cobro) throw new ErrorPago("no_encontrado");
    return { ...cobro };
  }

  /**
   * SOLO tests y modo demo: simula que el pagador terminó en el checkout. No
   * concilia nada; quien lo use debe pasar por el mismo camino del webhook.
   */
  simularPago(providerId: string, estado: EstadoPayku): void {
    const cobro = this.#almacen.cobros.get(providerId);
    if (!cobro) throw new ErrorPago("no_encontrado");
    const pagadoEn = estado === "success" ? this.#ahora() : cobro.pagadoEn;
    this.#almacen.cobros.set(providerId, { ...cobro, estado, ...(pagadoEn !== undefined ? { pagadoEn } : {}) });
  }

  /**
   * SOLO modo demo: registra en memoria un cobro mock ya guardado en Firestore
   * (p. ej. del seed o de antes de reiniciar el servidor), en estado `register`.
   * No pisa uno existente.
   */
  registrarExistente(cobro: { providerId: string; referencia: string; monto: number }): void {
    if (!ID_MOCK.test(cobro.providerId) || this.#almacen.cobros.has(cobro.providerId)) return;
    this.#almacen.cobros.set(cobro.providerId, {
      providerId: cobro.providerId,
      estado: "register",
      referencia: cobro.referencia,
      monto: cobro.monto,
      moneda: "CLP",
    });
  }
}
