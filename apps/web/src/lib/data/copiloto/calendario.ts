/**
 * Calendario tributario del copiloto (T-25): lógica pura. Junta los próximos
 * hitos de quien boletea: F29 con su PPM, fin de mes, Operación Renta y cambio
 * de tasa. Reutiliza "Mis cuentas" (`proximosPasos` para el PPM y las
 * obligaciones, `proximaOperacionRenta`, `nombreMes`) y la tabla de plazos de
 * `@kuadrai/shared` (`vencimientoF29`): el F29 vence el día 20 si se declara y
 * paga por internet (o el hábil siguiente); si no, el 12.
 */
import { FUENTE_PLAZOS, FUENTE_RETENCION, clp, siguienteHabil, sumarDias, vencimientoF29, type Clp } from "@kuadrai/shared";
import { TEXTO_IMPUTACION_RENTA, nombreMes, proximaOperacionRenta, type ResumenMisCuentas } from "@/lib/data/mis-cuentas/resumen";

export type TipoHito = "ppm" | "f29" | "fin_mes" | "renta" | "cambio_tasa" | "obligacion";

export interface Hito {
  id: string;
  tipo: TipoHito;
  fecha: string;
  titulo: string;
  detalle: string;
  monto?: Clp;
  fuente: string;
}

export const MIN_HITOS = 3;
export const MAX_HITOS = 6;

const fmt = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 });
const pesos = (n: number) => fmt.format(n);
const FUENTE_RENTA = "Operación Renta: 1 al 30 de abril (sii.cl)";

/** "YYYY-MM" del mes siguiente. */
export function mesSiguiente(mes: string): string {
  const [y, m] = mes.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

/** Último día del mes "YYYY-MM". */
export function finDeMes(mes: string): string {
  return sumarDias(`${mesSiguiente(mes)}-01`, -1);
}

/** Próximos hitos desde hoy (inclusive), ordenados por fecha, entre 3 y 6. */
export function calendarioTributario(resumen: ResumenMisCuentas): Hito[] {
  const { hoy, mes } = resumen;
  const hitos: Hito[] = [];

  // PPM pendiente (de Mis cuentas) y obligaciones con fecha.
  const periodosConPpm = new Set<string>();
  for (const p of resumen.pasos) {
    if (!p.fecha || p.fecha < hoy) continue;
    if (p.tipo === "ppm") {
      const periodo = p.id.replace(/^ppm:/, "");
      periodosConPpm.add(periodo);
      hitos.push({
        id: `ppm:${periodo}`,
        tipo: "ppm",
        fecha: p.fecha,
        titulo: `F29: paga ${pesos(p.monto ?? 0)} de PPM de ${nombreMes(periodo)}`,
        detalle: `Por tus boletas sin retención de ${nombreMes(periodo)}. Vence ese día si declaras y pagas por internet; si no, el ${fechaCorta(vencimientoF29(periodo, false))}. Se usa primero para tus cotizaciones previsionales (si te corresponden) y después para tu impuesto anual.`,
        ...(p.monto !== undefined ? { monto: p.monto } : {}),
        fuente: `${FUENTE_RETENCION} · ${FUENTE_PLAZOS}`,
      });
    } else if (p.tipo === "obligacion") {
      hitos.push({
        id: p.id,
        tipo: "obligacion",
        fecha: p.fecha,
        titulo: p.titulo,
        detalle: p.detalle,
        ...(p.monto !== undefined ? { monto: p.monto } : {}),
        fuente: "Tus obligaciones registradas",
      });
    } else if (p.tipo === "cambio_tasa") {
      hitos.push({ id: p.id, tipo: "cambio_tasa", fecha: p.fecha, titulo: p.titulo, detalle: p.detalle, fuente: FUENTE_RETENCION });
    }
  }

  // F29 del mes en curso, si todavía no hay PPM: se avisa por si emites sin retención.
  if (!periodosConPpm.has(mes)) {
    hitos.push({
      id: `f29:${mes}`,
      tipo: "f29",
      fecha: vencimientoF29(mes, true),
      titulo: `F29 de ${nombreMes(mes)}: solo si emites boletas sin retención`,
      detalle: `Si este mes un cliente no te retiene, pagas ese porcentaje como PPM en el F29 hasta esa fecha declarando por internet (si no, el ${fechaCorta(vencimientoF29(mes, false))}). Si todos tus clientes retienen, no hay PPM que pagar.`,
      fuente: FUENTE_PLAZOS,
    });
  }

  // Fin de mes: este y el siguiente.
  for (const m of [mes, mesSiguiente(mes)]) {
    const fecha = finDeMes(m);
    if (fecha < hoy) continue;
    hitos.push({
      id: `fin_mes:${m}`,
      tipo: "fin_mes",
      fecha,
      titulo: `Cierre de ${nombreMes(m)}`,
      detalle: "Emite las boletas de los servicios que ya te pagaron (máximo 90 días después del pago) y revisa cuáles tuvieron retención: lo que no, va a tu bolsa de impuestos.",
      fuente: "sii.cl/ayudas/nuevos_contribuyentes/boleta-honorarios.html",
    });
  }

  // Operación Renta.
  const renta = proximaOperacionRenta(hoy);
  const aCuenta = resumen.renta.retenidoPorClientes + resumen.renta.ppmPorTi;
  const detalleRenta = `Declaras lo que ganaste en ${renta.anioComercial}.${aCuenta > 0 ? ` Llevas ${pesos(aCuenta)} a cuenta (retenido + PPM).` : ""} ${TEXTO_IMPUTACION_RENTA}`;
  if (renta.desde >= hoy) {
    hitos.push({
      id: `renta_inicio:${renta.anioDeclaracion}`,
      tipo: "renta",
      fecha: renta.desde,
      titulo: `Parte la Operación Renta ${renta.anioDeclaracion}`,
      detalle: detalleRenta,
      ...(aCuenta > 0 ? { monto: clp(aCuenta) } : {}),
      fuente: FUENTE_RENTA,
    });
  }
  hitos.push({
    id: `renta_fin:${renta.anioDeclaracion}`,
    tipo: "renta",
    // Si el 30 de abril cae en inhábil, el plazo pasa al hábil siguiente.
    fecha: siguienteHabil(renta.hasta),
    titulo: `Último día de la Operación Renta ${renta.anioDeclaracion}`,
    detalle: `Plazo para presentar tu declaración anual (F22) del año comercial ${renta.anioComercial}. Revísalo con tu contador.`,
    fuente: FUENTE_RENTA,
  });

  return hitos.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id.localeCompare(b.id)).slice(0, MAX_HITOS);
}

function fechaCorta(fecha: string): string {
  const [y, m, d] = fecha.split("-");
  return `${d}-${m}-${y}`;
}
