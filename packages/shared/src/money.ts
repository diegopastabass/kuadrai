/** Montos en pesos chilenos: siempre enteros, nunca float (ver AGENTS.md). */
export type Clp = number & { readonly __brand: "CLP" };

export function clp(monto: number): Clp {
  if (!Number.isSafeInteger(monto)) throw new RangeError(`Monto CLP inválido: ${monto}`);
  return monto as Clp;
}

const fmt = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 });
export function formatearClp(monto: Clp): string {
  return fmt.format(monto);
}
