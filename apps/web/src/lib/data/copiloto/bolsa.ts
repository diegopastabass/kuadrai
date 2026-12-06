/**
 * Bolsa de impuestos (T-25): lógica pura. Lo que la persona debería tener
 * apartado HOY para pagar el PPM de sus boletas sin retención en el F29 que
 * todavía no vence. Reutiliza los pasos de "Mis cuentas" (`proximosPasos`, que
 * calcula el PPM con `ppmDe`: un redondeo por mes y tasa, como el F29), así las
 * dos pantallas muestran la misma cifra.
 *
 * kuadrAI NO mueve plata: la bolsa es una meta de ahorro (`savingsGoals` con
 * `automatica: "bolsa_impuestos"`) que la persona aparta por su cuenta.
 */
import { clp, FUENTE_PLAZOS, FUENTE_RETENCION, type Clp, type SavingsGoal } from "@kuadrai/shared";
import type { ResumenMisCuentas } from "@/lib/data/mis-cuentas/resumen";

export interface PpmPendiente {
  /** "YYYY-MM" de las boletas. */
  periodo: string;
  /** Vencimiento del F29 (día 20 o hábil siguiente, declarando por internet). */
  vence: string;
  monto: Clp;
}

export interface CalculoBolsa {
  /** Lo que debería estar apartado hoy: PPM de los F29 que no han vencido. */
  meta: Clp;
  pendientes: PpmPendiente[];
  /** PPM de todo el año en curso (contexto: parte ya pudo haberse pagado). */
  ppmDelAnio: Clp;
  /** Retención de boletas sin dato de quién retiene: conviene apartarla por si acaso. */
  porConfirmarDelAnio: Clp;
  anio: number;
  /** Próximo vencimiento con PPM, si hay. */
  proximoVencimiento?: string;
  formula: string;
  fuente: string;
}

export const TEXTO_NO_MUEVE_PLATA =
  "kuadrAI no mueve tu plata: la bolsa es una meta que tú apartas por tu cuenta (por ejemplo, en una cuenta de ahorro) y pagas en tu F29.";

/** Meta de la bolsa a partir del resumen de Mis cuentas (ya filtrado por dueño). */
export function calcularBolsa(resumen: ResumenMisCuentas): CalculoBolsa {
  const pendientes: PpmPendiente[] = resumen.pasos
    .filter((p) => p.tipo === "ppm" && p.monto !== undefined && p.fecha !== undefined)
    .map((p) => ({ periodo: p.id.replace(/^ppm:/, ""), vence: p.fecha as string, monto: p.monto as Clp }))
    .sort((a, b) => a.vence.localeCompare(b.vence));
  const meta = clp(pendientes.reduce((s, p) => s + p.monto, 0));
  const proximo = pendientes[0]?.vence;
  return {
    meta,
    pendientes,
    ppmDelAnio: resumen.delAnio.aPagarPorTi,
    porConfirmarDelAnio: resumen.delAnio.porConfirmar,
    anio: resumen.anio,
    ...(proximo ? { proximoVencimiento: proximo } : {}),
    formula: "Meta = suma del PPM de cada mes cuyo F29 aún no vence. PPM del mes = bruto de tus boletas sin retención × tasa del año, redondeado al peso.",
    fuente: `${FUENTE_RETENCION} · F29: ${FUENTE_PLAZOS}`,
  };
}

/** Id del documento de la bolsa: uno por usuario. */
export function idBolsa(uid: string): string {
  return `bolsa_impuestos_${uid}`;
}

/**
 * Documento `savingsGoals` de la bolsa. Conserva lo que la persona ya marcó
 * como apartado (`acumulado`) y la fecha de creación si ya existía.
 */
export function documentoBolsa(uid: string, calculo: CalculoBolsa, existente: SavingsGoal | null, ahora: number): SavingsGoal {
  return {
    id: idBolsa(uid),
    ownerUid: uid,
    creadoEn: existente?.creadoEn ?? ahora,
    actualizadoEn: ahora,
    nombre: "Bolsa de impuestos (PPM)",
    meta: calculo.meta,
    acumulado: existente?.acumulado ?? clp(0),
    ...(calculo.proximoVencimiento ? { fechaObjetivo: calculo.proximoVencimiento } : {}),
    automatica: "bolsa_impuestos",
  };
}

/** true si guardar no cambiaría nada visible (misma meta y misma fecha objetivo). */
export function bolsaSinCambios(existente: SavingsGoal | null, nuevo: SavingsGoal): boolean {
  return existente !== null && existente.meta === nuevo.meta && existente.fechaObjetivo === nuevo.fechaObjetivo && existente.automatica === "bolsa_impuestos";
}
