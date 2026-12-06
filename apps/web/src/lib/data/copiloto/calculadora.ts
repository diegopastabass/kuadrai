/**
 * Calculadora bruto ↔ líquido del copiloto tributario (T-25). Lógica pura, sin
 * Next ni Firebase (se usa en el cliente y en el servidor). Montos en enteros CLP.
 *
 * Reutiliza la tabla y el redondeo de `@kuadrai/shared` (`tasaRetencionBp`,
 * `calcularRetencion`): la retención es `round(bruto × tasa / 10000)` al peso,
 * igual que en la boleta del SII (Ley 21.133,
 * sii.cl/destacados/boletas_honorarios/aumento_gradual.html).
 *
 * Cálculo inverso ("necesito recibir $X líquidos"): se busca el bruto MÍNIMO
 * cuyo líquido es ≥ X, partiendo de `ceil(X × 10000 / (10000 − tasa))` y
 * ajustando peso a peso con el mismo redondeo. Como con tasas bajo el 100 % el
 * líquido sube de a $0 o $1 por cada peso de bruto, siempre se llega exacto;
 * igual se informa la diferencia por si cambiara la regla de redondeo.
 *
 * No es asesoría tributaria; ante dudas, revísalo con tu contador.
 */
import { FUENTE_RETENCION, calcularRetencion, tasaRetencionBp } from "@kuadrai/shared";

/** Años que ofrece la calculadora (la tasa queda en 17 % desde 2028). */
export const ANIOS_CALCULADORA = [2026, 2027, 2028] as const;
export type AnioCalculadora = (typeof ANIOS_CALCULADORA)[number];

/** Tope de la calculadora: diez mil millones de pesos (bruto × tasa sigue siendo un entero seguro). */
export const MONTO_MAXIMO = 10_000_000_000;

export type ModoCalculo = "desde_bruto" | "desde_liquido";

export interface EntradaCalculo {
  modo: ModoCalculo;
  /** Bruto de la boleta (desde_bruto) o líquido que quieres que te quede (desde_liquido). */
  monto: number;
  anio: number;
  /** true si el cliente retiene (empresa, institución pública o con contabilidad). */
  conRetencion: boolean;
}

export interface ResultadoCalculo {
  modo: ModoCalculo;
  anio: number;
  tasaBp: number;
  conRetencion: boolean;
  /** Monto pedido (bruto o líquido según el modo). */
  pedido: number;
  /** Por cuánto boleteas. */
  bruto: number;
  /** Retención de la boleta (la paga el cliente o tú como PPM). */
  retencion: number;
  /** Bruto − retención: lo que te queda una vez pagada la retención o el PPM. */
  liquido: number;
  /** Lo que te transfiere el cliente: el líquido si retiene, el bruto si no. */
  aRecibir: number;
  /** Lo que apartas para tu PPM del F29 (0 si el cliente retiene). */
  aApartar: number;
  /** Solo desde_liquido: líquido obtenido − pedido (0 o, como máximo, $1). */
  diferencia: number;
  /** Pasos del cálculo en texto, para mostrar la fórmula. */
  formula: string[];
  fuente: string;
}

export class MontoInvalido extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "MontoInvalido";
  }
}

/** Tasa en bp del año de emisión (tabla de `@kuadrai/shared`). */
export function tasaDelAnio(anio: number): number {
  return tasaRetencionBp(`${anio}-01-01`);
}

function validarMonto(monto: number): void {
  if (!Number.isSafeInteger(monto) || monto < 0) throw new MontoInvalido("Ingresa un monto en pesos, sin decimales.");
  if (monto > MONTO_MAXIMO) throw new MontoInvalido("El monto supera el máximo de la calculadora ($10.000.000.000).");
}

const liquidoDe = (bruto: number, tasaBp: number) => calcularRetencion(bruto, tasaBp).liquido;

/**
 * Bruto mínimo cuyo líquido (con el redondeo al peso de `calcularRetencion`)
 * es ≥ `liquidoPedido`. Devuelve también la diferencia (líquido real − pedido).
 */
export function brutoParaLiquido(liquidoPedido: number, tasaBp: number): { bruto: number; liquido: number; diferencia: number } {
  validarMonto(liquidoPedido);
  if (!Number.isInteger(tasaBp) || tasaBp < 0 || tasaBp >= 10000) throw new MontoInvalido("Tasa fuera de rango.");
  const divisor = 10000 - tasaBp;
  // ceil entero, sin float: (a + d − 1) / d.
  let bruto = Math.floor((liquidoPedido * 10000 + divisor - 1) / divisor);
  while (liquidoDe(bruto, tasaBp) < liquidoPedido) bruto++;
  while (bruto > 0 && liquidoDe(bruto - 1, tasaBp) >= liquidoPedido) bruto--;
  const liquido = liquidoDe(bruto, tasaBp);
  return { bruto, liquido, diferencia: liquido - liquidoPedido };
}

const fmt = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 });
const pesos = (n: number) => fmt.format(n);
const tasaTexto = (bp: number) => `${(bp / 100).toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;

/** Calcula la boleta en cualquiera de los dos sentidos, con su fórmula y fuente. */
export function calcularBoleta(e: EntradaCalculo): ResultadoCalculo {
  validarMonto(e.monto);
  const tasaBp = tasaDelAnio(e.anio);
  const t = tasaTexto(tasaBp);

  let bruto: number;
  let diferencia = 0;
  const formula: string[] = [];
  if (e.modo === "desde_bruto") {
    bruto = e.monto;
  } else {
    const r = brutoParaLiquido(e.monto, tasaBp);
    bruto = r.bruto;
    diferencia = r.diferencia;
    formula.push(
      `Bruto = líquido × 10.000 ÷ (10.000 − ${tasaBp}), redondeado hacia arriba y ajustado al peso: el bruto más bajo cuyo líquido llega a ${pesos(e.monto)}.`,
    );
  }

  const { retencion, liquido } = calcularRetencion(bruto, tasaBp);
  formula.push(`Retención = ${pesos(bruto)} × ${t} = ${pesos(retencion)} (redondeada al peso).`);
  formula.push(`Líquido = ${pesos(bruto)} − ${pesos(retencion)} = ${pesos(liquido)}.`);
  if (e.conRetencion) {
    formula.push(`Tu cliente te transfiere ${pesos(liquido)} y paga ${pesos(retencion)} al SII por ti en su F29.`);
  } else {
    formula.push(
      `Sin retención, tu cliente te transfiere ${pesos(bruto)} y tú apartas ${pesos(retencion)} para pagarlo como PPM en tu F29 (en el F29 se calcula sobre el total del mes, así que puede variar en $1).`,
    );
  }
  if (diferencia > 0) formula.push(`Con el redondeo al peso te quedan ${pesos(diferencia)} más de lo que pediste.`);

  return {
    modo: e.modo,
    anio: e.anio,
    tasaBp,
    conRetencion: e.conRetencion,
    pedido: e.monto,
    bruto,
    retencion,
    liquido,
    aRecibir: e.conRetencion ? liquido : bruto,
    aApartar: e.conRetencion ? 0 : retencion,
    diferencia,
    formula,
    fuente: `Tasa ${e.anio}: ${t}. ${FUENTE_RETENCION}`,
  };
}
