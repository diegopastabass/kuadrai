/**
 * Reglas puras de acuerdos y registro de servicio (§6.3). Sin Firebase ni Next:
 * se testean solas y el servidor las corre DENTRO de la transacción.
 *
 * Fuentes: feriados en `FERIADOS_CL` (tabla configurable, ver
 * `packages/shared/src/config/feriados.ts`) y retención por año en
 * `RETENCION_HONORARIOS_BP` (Ley 21.133,
 * sii.cl/destacados/boletas_honorarios/aumento_gradual.html).
 */
import {
  calcularRetencion,
  clp,
  formatearClp,
  esDiaHabil,
  esFeriado,
  sumarDias,
  tasaRetencionBp,
  type Agreement,
  type Clp,
  type ServiceEntry,
} from "@kuadrai/shared";

/** Jornada de referencia para cruzar acuerdos por día con acuerdos por hora. */
export const JORNADA_HORAS = 8;
/** Sobre esta cantidad de horas en un día se exige `permiteHorasExtra`. */
export const HORAS_JORNADA_NORMAL = 8;
/** Tope de días que recorre `diasHabilesDelPeriodo` (evita bucles enormes). */
export const MAX_DIAS_PERIODO = 731;

export type AcuerdoReglas = Pick<
  Agreement,
  "id" | "freelancerUid" | "tarifa" | "periodo" | "diasHabilesSolamente" | "permiteMedioDia" | "permiteHorasExtra" | "clienteRetiene" | "estado"
>;
export type RegistroExistente = Pick<ServiceEntry, "id" | "agreementId" | "fecha" | "cantidad" | "estado"> & { hito?: string };
export type NuevoRegistro = { fecha: string; cantidad: number; hito?: string };

export type CodigoErrorRegistro =
  | "acuerdo_no_activo"
  | "fecha_invalida"
  | "fuera_de_periodo"
  | "fecha_futura"
  | "dia_no_habil"
  | "medio_dia_no_permitido"
  | "cantidad_invalida"
  | "horas_fuera_de_rango"
  | "horas_extra_no_permitidas"
  | "hito_obligatorio"
  | "duplicado"
  | "solape_entre_acuerdos";

export interface ErrorRegistro {
  codigo: CodigoErrorRegistro;
  mensaje: string;
}

const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** true si "YYYY-MM-DD" es una fecha de calendario real (rechaza 2026-02-30). */
export function esFechaValida(fecha: string): boolean {
  if (!RE_FECHA.test(fecha)) return false;
  const [y, m, d] = fecha.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** "2026-09-18" → "18-09-2026" para mensajes. */
export function fechaLegible(fecha: string): string {
  const [y, m, d] = fecha.split("-");
  return `${d}-${m}-${y}`;
}

/** Fecha de hoy en Chile ("YYYY-MM-DD"), sin depender de la zona del servidor. */
export function hoyEnChile(ahora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" }).format(ahora);
}

/** Registros que cuentan para duplicados y solapes: los objetados quedan fuera (el cliente los rechazó). */
function cuenta(r: RegistroExistente): boolean {
  return r.estado !== "objetado";
}

/** Horas que ocupa un registro en el día, para cruzar acuerdos de distinta unidad. Los hitos no ocupan tiempo. */
function horasOcupadas(unidad: Agreement["tarifa"]["unidad"], cantidad: number): number {
  if (unidad === "dia") return cantidad * JORNADA_HORAS;
  if (unidad === "hora") return cantidad;
  return 0;
}

/**
 * Valida un registro nuevo contra su acuerdo y lo ya registrado.
 *
 * @param registrosExistentes registros del MISMO freelancer: los del acuerdo y,
 *   para el solape, los de sus otros acuerdos (el servidor los lee en la transacción).
 * @param otrosAcuerdos los demás acuerdos del freelancer; solo cuentan los activos.
 * @param hoy fecha de hoy en Chile: no se registra trabajo de un día que no ha llegado.
 *
 * Solape: en un mismo día la suma de días de los acuerdos por día no puede pasar
 * de 1, y la suma de horas (1 día = {@link JORNADA_HORAS} h) no puede pasar de 24.
 */
export function validarRegistro(
  acuerdo: AcuerdoReglas,
  registrosExistentes: readonly RegistroExistente[],
  nuevo: NuevoRegistro,
  otrosAcuerdos: readonly AcuerdoReglas[] = [],
  hoy: string = hoyEnChile(),
): ErrorRegistro[] {
  const errores: ErrorRegistro[] = [];
  const unidad = acuerdo.tarifa.unidad;
  const { fecha, cantidad } = nuevo;

  if (acuerdo.estado !== "activo") {
    errores.push({ codigo: "acuerdo_no_activo", mensaje: "Este acuerdo no está activo: no se pueden registrar servicios." });
  }

  if (!esFechaValida(fecha)) {
    errores.push({ codigo: "fecha_invalida", mensaje: "La fecha no es válida. Elige un día del calendario." });
    return errores;
  }

  if (fecha < acuerdo.periodo.desde || fecha > acuerdo.periodo.hasta) {
    errores.push({
      codigo: "fuera_de_periodo",
      mensaje: `El ${fechaLegible(fecha)} está fuera del período del acuerdo (${fechaLegible(acuerdo.periodo.desde)} al ${fechaLegible(acuerdo.periodo.hasta)}).`,
    });
  }

  if (fecha > hoy) {
    errores.push({
      codigo: "fecha_futura",
      mensaje: `El ${fechaLegible(fecha)} todavía no llega: solo puedes registrar días que ya trabajaste.`,
    });
  }

  if (acuerdo.diasHabilesSolamente && !esDiaHabil(fecha)) {
    errores.push({
      codigo: "dia_no_habil",
      mensaje: esFeriado(fecha)
        ? `El ${fechaLegible(fecha)} es feriado y este acuerdo es solo de días hábiles.`
        : `El ${fechaLegible(fecha)} cae en fin de semana y este acuerdo es solo de días hábiles.`,
    });
  }

  if (!Number.isFinite(cantidad) || cantidad <= 0) {
    errores.push({ codigo: "cantidad_invalida", mensaje: "La cantidad tiene que ser mayor que cero." });
    return errores;
  }

  if (unidad === "dia") {
    if (cantidad === 0.5) {
      if (!acuerdo.permiteMedioDia) {
        errores.push({ codigo: "medio_dia_no_permitido", mensaje: "Este acuerdo no permite medios días. Registra el día completo." });
      }
    } else if (cantidad !== 1) {
      errores.push({ codigo: "cantidad_invalida", mensaje: "En un acuerdo por día se registra un día completo o medio día." });
    }
  } else if (unidad === "hora") {
    if (cantidad > 24) {
      errores.push({ codigo: "horas_fuera_de_rango", mensaje: "Un día tiene como máximo 24 horas." });
    } else if (Math.round(cantidad * 4) !== cantidad * 4) {
      errores.push({ codigo: "cantidad_invalida", mensaje: "Registra las horas en tramos de 15 minutos (por ejemplo 1,5 o 2,25)." });
    } else if (cantidad > HORAS_JORNADA_NORMAL && !acuerdo.permiteHorasExtra) {
      errores.push({
        codigo: "horas_extra_no_permitidas",
        mensaje: `Este acuerdo no permite horas extra: el máximo es ${HORAS_JORNADA_NORMAL} horas por día.`,
      });
    }
  } else {
    if (cantidad !== 1) {
      errores.push({ codigo: "cantidad_invalida", mensaje: "En un acuerdo por proyecto cada registro es un hito." });
    }
    if (!nuevo.hito?.trim()) {
      errores.push({ codigo: "hito_obligatorio", mensaje: "Escribe qué hito o entregable completaste." });
    }
  }

  // Duplicado en el mismo acuerdo. En proyecto, varios hitos el mismo día valen si son distintos.
  const mismoDia = registrosExistentes.filter((r) => cuenta(r) && r.agreementId === acuerdo.id && r.fecha === fecha);
  const duplicado =
    unidad === "proyecto"
      ? mismoDia.some((r) => (r.hito ?? "").trim().toLowerCase() === (nuevo.hito ?? "").trim().toLowerCase())
      : mismoDia.length > 0;
  if (duplicado) {
    errores.push({
      codigo: "duplicado",
      mensaje:
        unidad === "proyecto"
          ? `Ese hito ya está registrado el ${fechaLegible(fecha)}.`
          : `Ya registraste el ${fechaLegible(fecha)} en este acuerdo. Si fue un error, elimina ese registro primero.`,
    });
  }

  // Solape con otros acuerdos activos del mismo freelancer.
  if (unidad !== "proyecto") {
    const activos = new Map(
      otrosAcuerdos
        .filter((a) => a.id !== acuerdo.id && a.estado === "activo" && a.freelancerUid === acuerdo.freelancerUid)
        .map((a) => [a.id, a] as const),
    );
    let dias = unidad === "dia" ? cantidad : 0;
    let horas = horasOcupadas(unidad, cantidad);
    let hayOtros = false;
    for (const r of registrosExistentes) {
      const otro = activos.get(r.agreementId);
      if (!otro || r.fecha !== fecha || !cuenta(r)) continue;
      hayOtros = true;
      if (otro.tarifa.unidad === "dia") dias += r.cantidad;
      horas += horasOcupadas(otro.tarifa.unidad, r.cantidad);
    }
    if (hayOtros && (dias > 1 || horas > 24)) {
      errores.push({
        codigo: "solape_entre_acuerdos",
        mensaje: `El ${fechaLegible(fecha)} ya tiene trabajo registrado en otro acuerdo y, sumado, pasa de un día completo.`,
      });
    }
  }

  return errores;
}

/**
 * Monto de una cantidad (días, horas o hitos) según la tarifa: cantidad × tarifa
 * redondeado a peso entero. ÚNICO helper de monto de servicios: no multiplicar a mano.
 */
export function calcularMontoRegistro(acuerdo: Pick<Agreement, "tarifa">, cantidad: number): Clp {
  if (!Number.isFinite(cantidad) || cantidad < 0) throw new RangeError("Cantidad inválida");
  return clp(Math.round(cantidad * acuerdo.tarifa.monto));
}

export type EstadoRegistro = ServiceEntry["estado"];

export interface ResumenAcuerdo {
  unidad: Agreement["tarifa"]["unidad"];
  /** Suma de cantidades por estado (días, horas o hitos). */
  porEstado: Record<EstadoRegistro, number>;
  confirmado: number;
  /** Registrado + enviado: falta que el cliente confirme. */
  porConfirmar: number;
  /** Bruto de lo confirmado + por confirmar (sin objetados). En proyecto, el precio pactado. */
  brutoEstimado: Clp;
  brutoConfirmado: Clp;
  tasaBp: number;
  anioTasa: number;
  clienteRetiene: boolean;
  /** Retención que hace el cliente (0 si no retiene). */
  retencion: Clp;
  /** Lo que recibe el freelancer: bruto − retención si el cliente retiene; si no, el bruto. */
  liquido: Clp;
  /** Si el cliente no retiene: lo que conviene apartar en la bolsa de impuestos (PPM). */
  montoAApartar: Clp;
}

/** Resumen de un acuerdo: cantidades por estado, bruto estimado, retención y líquido (tasa del año de `hoy`). */
export function resumenAcuerdo(
  acuerdo: Pick<Agreement, "tarifa" | "clienteRetiene">,
  registros: readonly Pick<ServiceEntry, "cantidad" | "estado">[],
  hoy: string = hoyEnChile(),
): ResumenAcuerdo {
  const porEstado: Record<EstadoRegistro, number> = { registrado: 0, enviado: 0, confirmado: 0, objetado: 0 };
  for (const r of registros) porEstado[r.estado] += r.cantidad;
  const confirmado = porEstado.confirmado;
  const porConfirmar = porEstado.registrado + porEstado.enviado;
  const unidad = acuerdo.tarifa.unidad;

  // En proyecto la tarifa es el precio total: los hitos marcan avance, no suman monto.
  const brutoEstimado = unidad === "proyecto" ? clp(acuerdo.tarifa.monto) : calcularMontoRegistro(acuerdo, confirmado + porConfirmar);
  const brutoConfirmado = unidad === "proyecto" ? (confirmado > 0 && porConfirmar === 0 ? brutoEstimado : clp(0)) : calcularMontoRegistro(acuerdo, confirmado);

  const tasaBp = tasaRetencionBp(hoy);
  const calculo = calcularRetencion(brutoEstimado, tasaBp);
  return {
    unidad,
    porEstado,
    confirmado,
    porConfirmar,
    brutoEstimado,
    brutoConfirmado,
    tasaBp,
    anioTasa: Number(hoy.slice(0, 4)),
    clienteRetiene: acuerdo.clienteRetiene,
    retencion: clp(acuerdo.clienteRetiene ? calculo.retencion : 0),
    liquido: clp(acuerdo.clienteRetiene ? calculo.liquido : brutoEstimado),
    montoAApartar: clp(acuerdo.clienteRetiene ? 0 : calculo.retencion),
  };
}

/** Días hábiles (lunes a viernes, sin feriados de la tabla) entre dos fechas, ambas incluidas. */
export function diasHabilesDelPeriodo(desde: string, hasta: string): string[] {
  if (!esFechaValida(desde) || !esFechaValida(hasta)) throw new RangeError("Fechas inválidas");
  const dias: string[] = [];
  let f = desde;
  for (let i = 0; f <= hasta; i++) {
    if (i >= MAX_DIAS_PERIODO) throw new RangeError("Período demasiado largo");
    if (esDiaHabil(f)) dias.push(f);
    f = sumarDias(f, 1);
  }
  return dias;
}

/** "1525" → "15,25 %". */
export function formatearTasa(bp: number): string {
  return `${(bp / 100).toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;
}

/** Cantidad con su unidad en español: "1,5 días", "1 hora", "2 hitos". */
export function formatearCantidad(unidad: Agreement["tarifa"]["unidad"], cantidad: number): string {
  const n = cantidad.toLocaleString("es-CL", { maximumFractionDigits: 2 });
  const [sing, plur] = unidad === "dia" ? ["día", "días"] : unidad === "hora" ? ["hora", "horas"] : ["hito", "hitos"];
  return `${n} ${cantidad === 1 ? sing : plur}`;
}

/** Con esta cantidad de días o menos para el 31 de diciembre, se muestra también la tasa del año siguiente. */
export const DIAS_AVISO_FIN_DE_ANIO = 45;

export interface TasaPosible {
  anio: number;
  tasaBp: number;
}

/**
 * Tasas con que podría emitirse la boleta: la tasa depende del AÑO DE EMISIÓN,
 * que todavía no se conoce. Siempre la del año de `hoy`; además la del siguiente
 * si el período del acuerdo cruza de año o faltan pocos días para fin de año.
 * Fuente: `RETENCION_HONORARIOS_BP` (Ley 21.133).
 */
export function tasasPosibles(hoy: string, periodo?: Pick<Agreement["periodo"], "hasta">): TasaPosible[] {
  const anio = Number(hoy.slice(0, 4));
  const tasas: TasaPosible[] = [{ anio, tasaBp: tasaRetencionBp(hoy) }];
  const diasAFin = (Date.parse(`${anio}-12-31T00:00:00Z`) - Date.parse(`${hoy}T00:00:00Z`)) / 86_400_000;
  const cruzaDeAnio = periodo !== undefined && Number(periodo.hasta.slice(0, 4)) > anio;
  if (cruzaDeAnio || diasAFin <= DIAS_AVISO_FIN_DE_ANIO) tasas.push({ anio: anio + 1, tasaBp: tasaRetencionBp(`${anio + 1}-01-01`) });
  return tasas;
}

/** "15,25 %" o "16 %" (sin decimales de sobra). */
function tasaCorta(bp: number): string {
  return `${(bp / 100).toLocaleString("es-CL", { maximumFractionDigits: 2 })} %`;
}

/**
 * "Retención estimada: $45.369 (15,25 % si la boleta se emite en 2026; en 2027 es 16 %)".
 * Es una estimación: el monto final depende de la fecha de emisión de la boleta.
 */
export function textoRetencionEstimada(bruto: Clp, tasas: readonly TasaPosible[]): string {
  const [primera, ...resto] = tasas;
  if (!primera) return "";
  const monto = calcularRetencion(bruto, primera.tasaBp).retencion;
  const otras = resto.map((t) => `en ${t.anio} es ${tasaCorta(t.tasaBp)}`).join("; ");
  return `Retención estimada: ${formatearClp(clp(monto))} (${tasaCorta(primera.tasaBp)} si la boleta se emite en ${primera.anio}${otras ? `; ${otras}` : ""})`;
}
