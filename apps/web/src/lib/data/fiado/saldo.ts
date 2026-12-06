/**
 * Reglas puras de la libreta de fiado (sin SDK ni Next), testeadas en
 * `saldo.test.ts`.
 *
 * El `saldo` guardado en la libreta lo mueven solo los cargos y abonos que anota
 * el servidor. Los abonos por link de Payku NO pasan por la libreta (no se
 * depende del webhook): el saldo que se muestra descuenta los cobros `fiado` de
 * esa libreta que están pagados o conciliados y que la libreta todavía no
 * registró como movimiento (`chargeId`), para no descontarlos dos veces.
 */
import type { Charge, Ledger } from "@kuadrai/shared";

export const ESTADOS_COBRO_PAGADO: ReadonlySet<Charge["estado"]> = new Set(["pagado", "conciliado"]);
export const ESTADOS_COBRO_EN_CURSO: ReadonlySet<Charge["estado"]> = new Set(["enviado", "pendiente"]);

export type LibretaParaSaldo = Pick<Ledger, "id" | "ownerUid" | "saldo" | "movimientos">;
export type CobroParaSaldo = Pick<Charge, "id" | "ownerUid" | "monto" | "estado" | "origen">;

export interface SaldoFiado {
  /** Saldo anotado en la libreta (cargos menos abonos registrados). */
  saldoLibreta: number;
  /** Cobros por link pagados o conciliados que la libreta aún no registra. */
  abonadoPorLink: number;
  /** Lo que el cliente debe hoy. Negativo = saldo a favor del cliente. */
  saldo: number;
  /** Links de cobro enviados que aún no se pagan. */
  enCurso: number;
  /** Máximo para un nuevo link: lo que debe menos lo que ya está cobrado en links abiertos. */
  disponibleParaLink: number;
}

/** Cobros que cuentan para la libreta: del mismo dueño, origen `fiado` y `origen.id` = libreta. */
function esDeLaLibreta(libreta: LibretaParaSaldo, c: CobroParaSaldo): boolean {
  return c.ownerUid === libreta.ownerUid && c.origen.tipo === "fiado" && c.origen.id === libreta.id;
}

export function calcularSaldo(libreta: LibretaParaSaldo, cobros: readonly CobroParaSaldo[]): SaldoFiado {
  const registrados = new Set(libreta.movimientos.map((m) => m.chargeId).filter((id): id is string => Boolean(id)));
  let abonadoPorLink = 0;
  let enCurso = 0;
  const vistos = new Set<string>();
  for (const c of cobros) {
    if (!esDeLaLibreta(libreta, c) || vistos.has(c.id)) continue;
    vistos.add(c.id);
    if (ESTADOS_COBRO_PAGADO.has(c.estado) && !registrados.has(c.id)) abonadoPorLink += c.monto;
    else if (ESTADOS_COBRO_EN_CURSO.has(c.estado)) enCurso += c.monto;
  }
  const saldo = libreta.saldo - abonadoPorLink;
  return { saldoLibreta: libreta.saldo, abonadoPorLink, saldo, enCurso, disponibleParaLink: Math.max(0, saldo - enCurso) };
}

export type EvaluacionCargo = { ok: true } | { ok: false; motivo: "supera_tope"; maximo: number };

/** Un cargo no puede dejar el saldo por sobre el tope del cliente. */
export function evaluarCargo(saldo: number, tope: number | undefined, monto: number): EvaluacionCargo {
  if (tope === undefined) return { ok: true };
  if (saldo + monto <= tope) return { ok: true };
  return { ok: false, motivo: "supera_tope", maximo: Math.max(0, tope - saldo) };
}
