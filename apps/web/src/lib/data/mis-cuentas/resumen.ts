/**
 * "Mis cuentas" (T-43): resumen simple para quien boletea honorarios.
 * Lógica pura, sin Next ni Firebase: de boletas, obligaciones y servicios saca
 * lo ganado en el mes y en el año, lo que retuvieron los clientes, lo que le
 * toca pagar a la persona, lo que le queda líquido, lo que le deben y los
 * próximos pasos. Todas las fechas son calendario "YYYY-MM-DD" en
 * America/Santiago; los montos, enteros CLP.
 *
 * Fuentes (tablas configurables de `@kuadrai/shared`):
 * - Retención por año: `tasaRetencionBp` / `calcularRetencion` (Ley 21.133,
 *   sii.cl/destacados/boletas_honorarios/aumento_gradual.html).
 * - F29 del mes siguiente (día 20 para emisores de BHE): `vencimientoF29`
 *   (sii.cl/preguntas_frecuentes/impuestos_mensuales/001_130_1060.htm).
 * - Operación Renta: 1 al 30 de abril del año siguiente al año comercial
 *   (`PLAZOS.rentaF22`).
 *
 * No es asesoría tributaria: los casos dudosos se marcan "por confirmar".
 */
import {
  PLAZOS,
  calcularRetencion,
  clp,
  tasaRetencionBp,
  vencimientoF29,
  type Agreement,
  type Clp,
  type Obligation,
  type Receipt,
  type ServiceEntry,
  type TaxDocument,
} from "@kuadrai/shared";
import { calcularMontoRegistro } from "@/lib/data/honorarios/reglas";
import { clasificarVencimiento, type ClaseVencimiento } from "@/lib/data/documentos/vencimientos";

// ---------------------------------------------------------------- Tipos

/** Quién paga la retención de una boleta al SII. */
export type QuienRetiene = "cliente" | "tu" | "por_confirmar";

/** Estado de pago de una boleta, desde el punto de vista de quien la emitió. */
export type PagoBoleta = "pagada" | "impaga" | "parcial" | "sin_dato";

/** Una BHE emitida, normalizada desde `taxDocuments` y/o `receipts`. */
export interface BoletaResumen {
  /** Clave estable: "BHE:<folio>". */
  clave: string;
  folio: string;
  fechaEmision: string;
  cliente: string;
  bruto: Clp;
  tasaBp: number;
  /** Retención total de la boleta (la pague el cliente o la persona). */
  retencion: Clp;
  quienRetiene: QuienRetiene;
  /** Lo que el cliente le transfiere: líquido si retiene, bruto si no. */
  aRecibir: Clp;
  pago: PagoBoleta;
  /** Viene de datos de demostración (origen "mock"): nunca se suma con tus datos reales. */
  demo: boolean;
}

/** Contraparte reducida: lo único que importa para saber si retiene. */
export interface ClienteRetencion {
  id: string;
  retieneHonorarios: boolean;
}

export interface TotalesPeriodo {
  /** Suma del bruto de las BHE emitidas (sin anuladas). */
  bruto: Clp;
  /** Retención que pagan los clientes al SII por la persona. */
  retenidoPorClientes: Clp;
  /** Retención de boletas sin retención: la persona la paga como PPM en su F29. */
  aPagarPorTi: Clp;
  /** Retención de boletas sin dato de quién retiene. */
  porConfirmar: Clp;
  /** Bruto menos todas las retenciones (conservador: descuenta también lo por confirmar). */
  liquido: Clp;
  cantidadBoletas: number;
}

export interface PorCobrar {
  /** Lo que falta recibir de BHE impagas o con pago parcial (monto completo de la boleta). */
  boletasImpagas: Clp;
  cantidadBoletasImpagas: number;
  /** Hay boletas con pago parcial: el monto real pendiente puede ser menor. */
  hayPagosParciales: boolean;
  /** Bruto de servicios confirmados que todavía no tienen boleta. */
  serviciosSinBoletaBruto: Clp;
  /** Lo que recibiría por esos servicios (líquido si el cliente retiene) con la tasa de hoy. */
  serviciosSinBoletaARecibir: Clp;
  cantidadServiciosSinBoleta: number;
  /** boletasImpagas + serviciosSinBoletaARecibir. */
  total: Clp;
}

export type TipoPaso = "obligacion" | "ppm" | "renta" | "boletear" | "cambio_tasa";
export type UrgenciaPaso = ClaseVencimiento | "info";

export interface PasoSiguiente {
  id: string;
  tipo: TipoPaso;
  titulo: string;
  detalle: string;
  /** Fecha límite, si la hay. */
  fecha?: string;
  monto?: Clp;
  /** Cómo leer el monto, si no es "lo que pagas" (p. ej. "A cuenta (retenido + PPM)"). */
  etiquetaMonto?: string;
  urgencia: UrgenciaPaso;
}

export interface ResumenMisCuentas {
  hoy: string;
  /** "YYYY-MM" del mes en curso. */
  mes: string;
  anio: number;
  tasaBpHoy: number;
  delMes: TotalesPeriodo;
  delAnio: TotalesPeriodo;
  porCobrar: PorCobrar;
  /** Operación Renta que viene: año en que se declara y año comercial que cubre. */
  renta: { anioDeclaracion: number; anioComercial: number; desde: string; hasta: string; retenidoPorClientes: Clp; ppmPorTi: Clp };
  /** Boletas del año en curso, de la más reciente a la más antigua. */
  boletasDelAnio: BoletaResumen[];
  /**
   * De dónde salen las cifras. La demo y tus datos nunca se suman (igual que en
   * /documentos): si hay al menos una boleta real, las de demo se dejan fuera.
   */
  origen: "tus_datos" | "demo" | "sin_datos";
  /** Boletas de demo que se dejaron fuera porque hay datos reales. */
  demoOmitidas: number;
  pasos: PasoSiguiente[];
}

export interface EntradaResumen {
  hoy: string;
  documentos: readonly TaxDocument[];
  boletas?: readonly Receipt[];
  obligaciones: readonly Obligation[];
  acuerdos: readonly Agreement[];
  servicios: readonly ServiceEntry[];
  clientes?: readonly ClienteRetencion[];
}

// ---------------------------------------------------------------- Utilidades

const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;

function tasaSegura(fecha: string): number | null {
  try {
    return tasaRetencionBp(fecha);
  } catch {
    return null;
  }
}

function suma(xs: readonly number[]): Clp {
  return clp(xs.reduce((s, x) => s + x, 0));
}

/** "YYYY-MM" del mes anterior. */
export function mesAnterior(mes: string): string {
  const [y, m] = mes.split("-").map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/**
 * Operación Renta que viene: si hoy es hasta el 30 de abril, la de este año
 * (año comercial anterior); si no, la del año siguiente (año comercial actual).
 */
export function proximaOperacionRenta(hoy: string): { anioDeclaracion: number; anioComercial: number; desde: string; hasta: string } {
  const anio = Number(hoy.slice(0, 4));
  const hastaEsteAnio = `${anio}-${PLAZOS.rentaF22.hasta}`;
  const anioDeclaracion = hoy <= hastaEsteAnio ? anio : anio + 1;
  return {
    anioDeclaracion,
    anioComercial: anioDeclaracion - 1,
    desde: `${anioDeclaracion}-${PLAZOS.rentaF22.desde}`,
    hasta: `${anioDeclaracion}-${PLAZOS.rentaF22.hasta}`,
  };
}

function pagoDesdeEstado(estado: TaxDocument["estadoPago"]): PagoBoleta {
  if (estado === "pagado") return "pagada";
  if (estado === "pagado_parcial") return "parcial";
  return "impaga";
}

// ---------------------------------------------------------------- Boletas

/**
 * Mapa contraparte → retiene. Manda la contraparte (es un atributo del cliente);
 * si no está, el acuerdo con ese cliente (`clienteRetiene`). Si dos acuerdos
 * con el mismo cliente se contradicen, queda sin dato.
 */
function mapaRetencion(acuerdos: readonly Agreement[], clientes: readonly ClienteRetencion[]): Map<string, boolean | null> {
  const mapa = new Map<string, boolean | null>();
  for (const a of acuerdos) {
    const previo = mapa.get(a.clienteId);
    mapa.set(a.clienteId, previo === undefined || previo === a.clienteRetiene ? a.clienteRetiene : null);
  }
  for (const c of clientes) mapa.set(c.id, c.retieneHonorarios);
  return mapa;
}

/**
 * Normaliza las BHE emitidas por la persona. Une `taxDocuments` (honorarios,
 * BHE, emitido, no anuladas) con `receipts` (BHE) por folio: de la boleta de
 * kuadrAI toma el bruto, la tasa y si tuvo retención; del documento SII, el
 * estado de pago. Las BTE no cuentan: las emite y retiene quien contrata.
 */
export function normalizarBoletas(
  documentos: readonly TaxDocument[],
  boletas: readonly Receipt[],
  acuerdos: readonly Agreement[],
  clientes: readonly ClienteRetencion[] = [],
): BoletaResumen[] {
  const retiene = mapaRetencion(acuerdos, clientes);
  const clienteDeAcuerdo = new Map(acuerdos.map((a) => [a.id, a.clienteId]));
  const porClave = new Map<string, BoletaResumen>();

  for (const d of documentos) {
    if (d.tipo.clase !== "honorarios" || d.tipo.codigo !== "BHE" || d.direccion !== "emitido") continue;
    if (d.estadoPago === "anulado" || !RE_FECHA.test(d.fechaEmision)) continue;
    const tasaBp = tasaSegura(d.fechaEmision);
    if (tasaBp === null || !Number.isSafeInteger(d.total) || d.total < 0) continue;
    const { retencion, liquido } = calcularRetencion(d.total, tasaBp);
    const r = d.contraparteId ? retiene.get(d.contraparteId) : undefined;
    const quienRetiene: QuienRetiene = r === true ? "cliente" : r === false ? "tu" : "por_confirmar";
    const clave = `BHE:${d.folio}`;
    if (porClave.has(clave)) continue;
    porClave.set(clave, {
      clave,
      folio: d.folio,
      fechaEmision: d.fechaEmision,
      cliente: d.contraparteNombre || "Cliente",
      bruto: clp(d.total),
      tasaBp,
      retencion: clp(retencion),
      quienRetiene,
      aRecibir: clp(quienRetiene === "cliente" ? liquido : d.total),
      pago: pagoDesdeEstado(d.estadoPago),
      demo: d.origen === "mock",
    });
  }

  for (const b of boletas) {
    if (b.tipo !== "BHE" || !RE_FECHA.test(b.fechaEmision)) continue;
    const clave = `BHE:${b.folio}`;
    const doc = porClave.get(clave);
    const quienRetiene: QuienRetiene = b.conRetencion ? "cliente" : "tu";
    const cliente = doc?.cliente ?? (b.agreementId && clienteDeAcuerdo.has(b.agreementId) ? "Cliente del acuerdo" : "Cliente");
    porClave.set(clave, {
      clave,
      folio: b.folio,
      fechaEmision: b.fechaEmision,
      cliente,
      bruto: clp(b.bruto),
      tasaBp: b.tasaBp,
      retencion: clp(b.retencion),
      quienRetiene,
      aRecibir: clp(b.conRetencion ? b.liquido : b.bruto),
      pago: doc?.pago ?? "sin_dato",
      demo: b.origen === "mock" && (doc?.demo ?? true),
    });
  }

  return [...porClave.values()].sort((a, b) => (a.fechaEmision === b.fechaEmision ? b.folio.localeCompare(a.folio) : a.fechaEmision < b.fechaEmision ? 1 : -1));
}

/**
 * PPM de boletas sin retención: por mes y tasa, `calcularRetencion(suma de
 * brutos, tasa)` (un solo redondeo por mes, como en el F29), no la suma de los
 * redondeos de cada boleta.
 */
export function ppmDe(boletas: readonly BoletaResumen[]): Clp {
  const grupos = new Map<string, { tasaBp: number; bruto: number }>();
  for (const b of boletas) {
    if (b.quienRetiene !== "tu") continue;
    const clave = `${b.fechaEmision.slice(0, 7)}|${b.tasaBp}`;
    const g = grupos.get(clave) ?? { tasaBp: b.tasaBp, bruto: 0 };
    g.bruto += b.bruto;
    grupos.set(clave, g);
  }
  return suma([...grupos.values()].map((g) => calcularRetencion(g.bruto, g.tasaBp).retencion));
}

/** Texto común de la Operación Renta (revisión tributaria T-43, Ley 21.133). */
export const TEXTO_IMPUTACION_RENTA =
  "En abril, lo retenido y tus PPM se usan primero para pagar tus cotizaciones previsionales (si te corresponden) y luego tu impuesto. Si sobra, el SII te lo devuelve; si falta, pagas la diferencia. Revísalo con tu contador.";

/** Totales de un conjunto de boletas. */
export function totalizar(boletas: readonly BoletaResumen[]): TotalesPeriodo {
  const bruto = suma(boletas.map((b) => b.bruto));
  const retenidoPorClientes = suma(boletas.filter((b) => b.quienRetiene === "cliente").map((b) => b.retencion));
  const aPagarPorTi = ppmDe(boletas);
  const porConfirmar = suma(boletas.filter((b) => b.quienRetiene === "por_confirmar").map((b) => b.retencion));
  return {
    bruto,
    retenidoPorClientes,
    aPagarPorTi,
    porConfirmar,
    liquido: clp(bruto - retenidoPorClientes - aPagarPorTi - porConfirmar),
    cantidadBoletas: boletas.length,
  };
}

// ---------------------------------------------------------------- Servicios sin boleta

/**
 * Servicios confirmados que no quedan cubiertos por ninguna boleta del mismo
 * acuerdo (`receipts.agreementId` + `periodo`). Solo acuerdos de la persona
 * (freelancerUid). En "proyecto" la tarifa es el precio total: cuenta una vez
 * si todos los hitos registrados están confirmados y el acuerdo no tiene boleta.
 */
export function serviciosSinBoleta(
  acuerdos: readonly Agreement[],
  servicios: readonly ServiceEntry[],
  boletas: readonly Receipt[],
  hoy: string,
): { bruto: Clp; aRecibir: Clp; cantidad: number; tasaBp: number } {
  const tasaBp = tasaSegura(hoy) ?? 0;
  const porAcuerdo = new Map<string, ServiceEntry[]>();
  for (const s of servicios) porAcuerdo.set(s.agreementId, [...(porAcuerdo.get(s.agreementId) ?? []), s]);

  let bruto = 0;
  let aRecibir = 0;
  let cantidad = 0;
  for (const a of acuerdos) {
    if (a.estado === "cancelado" || a.estado === "borrador") continue;
    const registros = porAcuerdo.get(a.id) ?? [];
    const boletasAcuerdo = boletas.filter((b) => b.agreementId === a.id);
    let brutoAcuerdo = 0;
    if (a.tarifa.unidad === "proyecto") {
      const confirmados = registros.filter((r) => r.estado === "confirmado");
      const pendientes = registros.filter((r) => r.estado === "registrado" || r.estado === "enviado");
      if (confirmados.length > 0 && pendientes.length === 0 && boletasAcuerdo.length === 0) {
        brutoAcuerdo = a.tarifa.monto;
        cantidad += confirmados.length;
      }
    } else {
      const sinBoleta = registros.filter(
        (r) => r.estado === "confirmado" && !boletasAcuerdo.some((b) => b.periodo && r.fecha >= b.periodo.desde && r.fecha <= b.periodo.hasta),
      );
      if (sinBoleta.length > 0) {
        brutoAcuerdo = calcularMontoRegistro(a, sinBoleta.reduce((s, r) => s + r.cantidad, 0));
        cantidad += sinBoleta.length;
      }
    }
    if (brutoAcuerdo === 0) continue;
    bruto += brutoAcuerdo;
    aRecibir += a.clienteRetiene ? calcularRetencion(brutoAcuerdo, tasaBp).liquido : brutoAcuerdo;
  }
  return { bruto: clp(bruto), aRecibir: clp(aRecibir), cantidad, tasaBp };
}

// ---------------------------------------------------------------- Textos

/** "1600" → "16 %", "1525" → "15,25 %" (sin decimales sobrantes). */
export function textoTasaCorta(bp: number): string {
  return `${(bp / 100).toLocaleString("es-CL", { maximumFractionDigits: 2 })} %`;
}

/** "1525" → "15,25 %". */
export function textoTasa(bp: number): string {
  return `${(bp / 100).toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;
}

const fmtClp = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 });
const pesos = (m: number) => fmtClp.format(m);

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"] as const;

/** "2026-11" → "noviembre de 2026". */
export function nombreMes(mes: string): string {
  const [y, m] = mes.split("-").map(Number) as [number, number];
  return `${MESES[m - 1]} de ${y}`;
}

const TITULO_OBLIGACION: Record<Obligation["tipo"], string> = {
  F29: "Declara tu F29",
  ppm: "Paga tu PPM en el F29",
  retencion: "Declara retenciones en el F29",
  renta_F22: "Operación Renta",
  giro: "Paga un giro del SII",
  otro: "Trámite tributario",
};

// ---------------------------------------------------------------- Próximos pasos

/**
 * Lo que la persona debe hacer, ordenado por fecha (lo sin fecha al final).
 * - Obligaciones no pagadas (las renta_F22 de la misma Operación Renta se
 *   funden en el paso de renta).
 * - PPM del mes anterior y del mes en curso, si hay boletas sin retención y no
 *   hay ya una obligación F29/PPM para ese período.
 * - Operación Renta con lo que ya retuvieron los clientes.
 * - Servicios confirmados sin boleta.
 * - En diciembre, aviso de cambio de tasa si el próximo año sube.
 */
export function proximosPasos(
  hoy: string,
  boletas: readonly BoletaResumen[],
  obligaciones: readonly Obligation[],
  sinBoleta: { bruto: Clp; cantidad: number },
): PasoSiguiente[] {
  const pasos: PasoSiguiente[] = [];
  const renta = proximaOperacionRenta(hoy);
  const mes = hoy.slice(0, 7);

  for (const o of obligaciones) {
    if (o.estado === "pagada") continue;
    if (o.tipo === "renta_F22" && o.vencimiento >= renta.desde && o.vencimiento <= renta.hasta) continue;
    const periodo = o.periodo ? ` de ${nombreMes(o.periodo)}` : "";
    pasos.push({
      id: `obl:${o.id}`,
      tipo: "obligacion",
      titulo: `${TITULO_OBLIGACION[o.tipo]}${periodo}`,
      detalle: o.descripcion,
      fecha: o.vencimiento,
      ...(o.monto > 0 ? { monto: clp(o.monto) } : {}),
      urgencia: clasificarVencimiento(o, hoy),
    });
  }

  const periodosCubiertos = new Set(obligaciones.filter((o) => o.periodo && (o.tipo === "F29" || o.tipo === "ppm")).map((o) => o.periodo as string));
  for (const periodo of [mesAnterior(mes), mes]) {
    if (periodosCubiertos.has(periodo)) continue;
    const delPeriodo = boletas.filter((b) => b.fechaEmision.startsWith(periodo) && b.quienRetiene === "tu");
    const monto = ppmDe(delPeriodo);
    if (monto === 0) continue;
    const vence = vencimientoF29(periodo, true);
    if (vence < hoy) continue;
    pasos.push({
      id: `ppm:${periodo}`,
      tipo: "ppm",
      titulo: `Paga ${pesos(monto)} de PPM en tu F29`,
      detalle: `Tus boletas de ${nombreMes(periodo)} sin retención: ese monto lo pagas tú, a cuenta de tus cotizaciones y tu impuesto anual. La fecha supone que declaras y pagas por internet; si no, vence el día 12.`,
      fecha: vence,
      monto,
      urgencia: clasificarVencimiento({ vencimiento: vence, estado: "pendiente" }, hoy),
    });
  }

  const delAnioComercial = boletas.filter((b) => b.fechaEmision.startsWith(`${renta.anioComercial}-`));
  const retenido = suma(delAnioComercial.filter((b) => b.quienRetiene === "cliente").map((b) => b.retencion));
  const ppm = ppmDe(delAnioComercial);
  const partes = [
    retenido > 0
      ? `Tus clientes ya retuvieron ${pesos(retenido)} por ti en ${renta.anioComercial}; en abril el SII lo usa para tu declaración.`
      : `En abril el SII junta lo que ganaste en ${renta.anioComercial} y te propone tu declaración.`,
    ppm > 0 ? `Súmale ${pesos(ppm)} de PPM de tus boletas sin retención.` : "",
    TEXTO_IMPUTACION_RENTA,
  ].filter(Boolean);
  pasos.push({
    id: `renta:${renta.anioDeclaracion}`,
    tipo: "renta",
    titulo: `Operación Renta ${renta.anioDeclaracion}`,
    detalle: partes.join(" "),
    fecha: renta.hasta,
    ...(retenido + ppm > 0 ? { monto: clp(retenido + ppm), etiquetaMonto: "A cuenta (retenido + PPM)" } : {}),
    urgencia: clasificarVencimiento({ vencimiento: renta.hasta, estado: "pendiente" }, hoy),
  });

  // En diciembre, si la tasa sube el 1 de enero, se avisa junto a lo pendiente sin boleta (tasa desde la tabla).
  const anioHoy = Number(hoy.slice(0, 4));
  const tasaActual = tasaSegura(hoy);
  const tasaEnero = tasaSegura(`${anioHoy + 1}-01-01`);
  const avisoTasaNueva =
    hoy.slice(5, 7) === "12" && tasaActual !== null && tasaEnero !== null && tasaEnero !== tasaActual
      ? ` Si la emites desde el 1 de enero, retiene ${textoTasaCorta(tasaEnero)}.`
      : "";
  if (sinBoleta.cantidad > 0) {
    pasos.push({
      id: "boletear",
      tipo: "boletear",
      titulo: `Emite tu boleta por ${pesos(sinBoleta.bruto)}`,
      detalle: `Tienes ${sinBoleta.cantidad} ${sinBoleta.cantidad === 1 ? "servicio confirmado" : "servicios confirmados"} sin boleta. Emítela en sii.cl en el momento del pago, a más tardar 90 días después.${avisoTasaNueva}`,
      monto: sinBoleta.bruto,
      urgencia: "info",
    });
  }

  const anio = Number(hoy.slice(0, 4));
  const tasaHoy = tasaSegura(hoy);
  const tasaProx = tasaSegura(`${anio + 1}-01-01`);
  if (hoy.slice(5, 7) === "12" && tasaHoy !== null && tasaProx !== null && tasaProx !== tasaHoy) {
    pasos.push({
      id: `tasa:${anio + 1}`,
      tipo: "cambio_tasa",
      titulo: `Desde el 1 de enero la retención sube a ${textoTasa(tasaProx)}`,
      detalle: `Las boletas que emitas desde ${anio + 1} retienen ${textoTasa(tasaProx)} (hoy ${textoTasa(tasaHoy)}). Lo fija la Ley 21.133.`,
      fecha: `${anio + 1}-01-01`,
      urgencia: "info",
    });
  }

  return pasos.sort((a, b) => {
    if (a.fecha && b.fecha) return a.fecha.localeCompare(b.fecha);
    if (a.fecha) return -1;
    if (b.fecha) return 1;
    return 0;
  });
}

// ---------------------------------------------------------------- Resumen

/** Resumen completo para la página "Mis cuentas". Los datos ya vienen filtrados por dueño. */
export function resumirCuentas(e: EntradaResumen): ResumenMisCuentas {
  const boletasRecibo = e.boletas ?? [];
  const normalizadas = normalizarBoletas(e.documentos, boletasRecibo, e.acuerdos, e.clientes ?? []);
  const hayReales = normalizadas.some((b) => !b.demo);
  const todas = hayReales ? normalizadas.filter((b) => !b.demo) : normalizadas;
  const mes = e.hoy.slice(0, 7);
  const anio = Number(e.hoy.slice(0, 4));
  // Lo futuro (fecha de emisión posterior a hoy) no cuenta como ganado todavía.
  const hastaHoy = todas.filter((b) => b.fechaEmision <= e.hoy);
  const delMes = hastaHoy.filter((b) => b.fechaEmision.startsWith(`${mes}-`));
  const delAnio = hastaHoy.filter((b) => b.fechaEmision.startsWith(`${anio}-`));

  const impagas = todas.filter((b) => b.pago === "impaga" || b.pago === "parcial");
  const sinBoleta = serviciosSinBoleta(e.acuerdos, e.servicios, boletasRecibo, e.hoy);
  const boletasImpagas = suma(impagas.map((b) => b.aRecibir));

  const renta = proximaOperacionRenta(e.hoy);
  const anioComercial = todas.filter((b) => b.fechaEmision.startsWith(`${renta.anioComercial}-`));

  return {
    hoy: e.hoy,
    mes,
    anio,
    tasaBpHoy: tasaSegura(e.hoy) ?? 0,
    delMes: totalizar(delMes),
    delAnio: totalizar(delAnio),
    porCobrar: {
      boletasImpagas,
      cantidadBoletasImpagas: impagas.length,
      hayPagosParciales: impagas.some((b) => b.pago === "parcial"),
      serviciosSinBoletaBruto: sinBoleta.bruto,
      serviciosSinBoletaARecibir: sinBoleta.aRecibir,
      cantidadServiciosSinBoleta: sinBoleta.cantidad,
      total: clp(boletasImpagas + sinBoleta.aRecibir),
    },
    renta: {
      ...renta,
      retenidoPorClientes: suma(anioComercial.filter((b) => b.quienRetiene === "cliente").map((b) => b.retencion)),
      ppmPorTi: ppmDe(anioComercial),
    },
    boletasDelAnio: delAnio,
    origen: hayReales ? "tus_datos" : normalizadas.length > 0 ? "demo" : "sin_datos",
    demoOmitidas: normalizadas.length - todas.length,
    pasos: proximosPasos(e.hoy, todas, e.obligaciones, sinBoleta),
  };
}
