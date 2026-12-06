import { ErrorPayout, PaykuPayoutAdapter, type EntornoPayout, type PayoutProvider } from "./payout-adapter";
import { crearAlmacenPayoutMock, MockPayoutAdapter, type AlmacenPayoutMock } from "./payout-mock";

export interface EntornoPayoutFabrica extends EntornoPayout {
  PAYKU_PUBLIC_TOKEN?: string | undefined;
  PAYKU_PRIVATE_TOKEN?: string | undefined;
}

export interface OpcionesFabricaPayout {
  /**
   * Usa el mock. Lo decide quien llama (en web: solo en modo emulador, igual que
   * `pagosDemoPermitidos`). En emulador se usa el mock AUNQUE haya tokens, para
   * que la demo local nunca llame al sandbox por accidente.
   */
  permitirMock?: boolean;
  almacenMock?: AlmacenPayoutMock;
  fetch?: typeof fetch;
}

/**
 * Elige el proveedor de payouts:
 * - `permitirMock` (emulador) → `MockPayoutAdapter`;
 * - con ambos tokens → `PaykuPayoutAdapter` (que falla cerrado fuera del sandbox);
 * - sin tokens y sin mock → `ErrorPayout("configuracion")`.
 */
export function crearPayoutProvider(env: EntornoPayoutFabrica, opciones: OpcionesFabricaPayout = {}): PayoutProvider {
  if (opciones.permitirMock === true) return new MockPayoutAdapter(opciones.almacenMock ?? crearAlmacenPayoutMock());
  const tokenPublico = env.PAYKU_PUBLIC_TOKEN?.trim();
  const tokenPrivado = env.PAYKU_PRIVATE_TOKEN?.trim();
  if (!tokenPublico || !tokenPrivado) throw new ErrorPayout("configuracion");
  return new PaykuPayoutAdapter({ tokenPublico, tokenPrivado, env, ...(opciones.fetch ? { fetch: opciones.fetch } : {}) });
}

export function esPayoutMock(p: PayoutProvider): p is MockPayoutAdapter {
  return p instanceof MockPayoutAdapter;
}
