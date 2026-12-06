import { calcularRetencion, clp, formatearClp, sumarDias, tasaRetencionBp, type Agreement, type Receipt, type ServiceEntry } from "@kuadrai/shared";

/**
 * Cruce PURO de una boleta de honorarios (BHE/BTE) con lo que el cliente
 * confirmó en su acuerdo (§6.3, T-19). Sin Firebase ni Next, sin `Date.now`:
 * el servidor lo corre dentro de la transacción con los datos que leyó.
 *
 * Qué revisa, y en este orden aparecen las diferencias:
 * 1. Tipo de boleta: BTE si el acuerdo la requiere (prestador sin inicio de actividades), BHE si no.
 * 2. Período: la boleta debe caer dentro del acuerdo y cubrir días confirmados.
 * 3. Cantidad y monto: bruto de la boleta vs bruto de lo confirmado en ese período.
 * 4. Retención: con o sin retención según `clienteRetiene` (BTE siempre con retención),
 *    tasa del AÑO de emisión (`RETENCION_HONORARIOS_BP`, Ley 21.133,
 *    sii.cl/destacados/boletas_honorarios/aumento_gradual.html) y redondeo al peso.
 *
 * Los textos salen en español de Chile con la diferencia exacta y no llevan
 * datos personales (ni nombres ni RUT): solo cantidades, montos y fechas.
 * No es asesoría tributaria: los casos dudosos dicen "revísalo con tu contador".
 */

export type BoletaCruce = Pick<Receipt, "tipo" | "bruto" | "retencion" | "liquido" | "fechaEmision" | "tasaBp" | "conRetencion"> & {
  periodo?: Receipt["periodo"];
};
export type AcuerdoCruce = Pick<Agreement, "tarifa" | "periodo" | "clienteRetiene" | "requiereBte">;
export type RegistroCruce = Pick<ServiceEntry, "fecha" | "cantidad" | "estado">;

export interface OpcionesCruce {
  /**
   * Monto de una cantidad según la tarifa del acuerdo. El servidor pasa
   * `calcularMontoRegistro` (único helper de monto de servicios): aquí no se multiplica a mano.
   */
  montoDe: (cantidad: number) => number;
  /**
   * Solo para boletas SIN período: fecha de emisión de la boleta previa del mismo
   * acuerdo. La boleta cubre lo confirmado DESPUÉS de esa fecha y hasta su emisión.
   * - `null`: no hay boleta previa (cubre todo lo confirmado hasta su emisión).
   * - `undefined`: no se puede determinar (p. ej. otra boleta el mismo día) → `revisar`.
   */
  ultimaEmisionPrevia?: string | null;
}

export interface EsperadoCruce {
  /** Suma de cantidades confirmadas que cubre la boleta (días, horas o hitos). */
  cantidadConfirmada: number;
  /** Bruto de lo confirmado (en proyecto: el precio pactado solo si TODO está confirmado). */
  brutoConfirmado: number;
  /** Tasa del año de emisión, en puntos básicos (null si la fecha está fuera de la tabla). */
  tasaBp: number | null;
  anio: number;
  /** Si la boleta debería venir con retención del cliente. */
  conRetencion: boolean;
  /** Retención correcta sobre el bruto de la boleta (0 si no corresponde retener o no se puede calcular). */
  retencion: number;
}

export interface ResultadoCruce {
  /**
   * `revisar`: no hay diferencias demostrables, pero tampoco se puede afirmar que
   * calza (no se sabe qué días cubre, quedan hitos sin confirmar o no está claro
   * quién emite). `ReceiptSchema.cruce.estado` aún no tiene `revisar`: el servidor
   * lo guarda como `no_calza` con los avisos como diferencias (ver `paraGuardar`).
   */
  estado: "calza" | "no_calza" | "revisar" | "sin_acuerdo";
  /** Cada una con la diferencia exacta; máximo 300 caracteres (ReceiptSchema). */
  diferencias: string[];
  /** Avisos que impiden afirmar que calza (motivo de `revisar`). */
  porRevisar: string[];
  /** Avisos informativos que no cambian el estado (BTE, días por confirmar). */
  avisos: string[];
  esperado: EsperadoCruce | null;
}

const MAX_TEXTO = 300;
const UNIDADES = { dia: ["día", "días"], hora: ["hora", "horas"], proyecto: ["hito", "hitos"] } as const;
/** Fracción mínima en que se puede expresar una cantidad (medio día, cuarto de hora). */
const PASO: Record<Agreement["tarifa"]["unidad"], number> = { dia: 0.5, hora: 0.25, proyecto: 1 };

const $ = (monto: number) => formatearClp(clp(monto));

function numero(n: number): string {
  return n.toLocaleString("es-CL", { maximumFractionDigits: 2 });
}

/** "1 día", "4,5 días", "2 horas". */
export function textoCantidad(unidad: Agreement["tarifa"]["unidad"], cantidad: number): string {
  const [sing, plur] = UNIDADES[unidad];
  return `${numero(cantidad)} ${cantidad === 1 ? sing : plur}`;
}

/** "1525" → "15,25 %". */
function textoTasa(bp: number): string {
  return `${(bp / 100).toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;
}

/** "2026-09-18" → "18-09-2026". */
function fecha(f: string): string {
  const [y, m, d] = f.split("-");
  return `${d}-${m}-${y}`;
}

function recortar(t: string): string {
  return t.length <= MAX_TEXTO ? t : `${t.slice(0, MAX_TEXTO - 1)}…`;
}

/**
 * Cantidad que cobra la boleta si su bruto es un múltiplo exacto de la tarifa
 * (en pasos de medio día o cuarto de hora); si no, `null` (otro monto).
 */
function cantidadDeBruto(acuerdo: AcuerdoCruce, bruto: number, montoDe: OpcionesCruce["montoDe"]): number | null {
  const unidad = acuerdo.tarifa.unidad;
  if (unidad === "proyecto") return null;
  const paso = PASO[unidad];
  const pasos = Math.round(bruto / (acuerdo.tarifa.monto * paso));
  const cantidad = pasos * paso;
  return cantidad > 0 && montoDe(cantidad) === bruto ? cantidad : null;
}

function rango(registros: readonly RegistroCruce[]): { desde: string; hasta: string } | null {
  if (registros.length === 0) return null;
  const fechas = registros.map((r) => r.fecha).sort();
  return { desde: fechas[0]!, hasta: fechas[fechas.length - 1]! };
}

/** Tasa del año de emisión, o null si la fecha está fuera de la tabla (antes de 2019 o mal formada). */
function tasaDelAnio(fechaEmision: string): number | null {
  try {
    return tasaRetencionBp(fechaEmision);
  } catch {
    return null;
  }
}

/**
 * Cruza la boleta con lo confirmado del acuerdo. Sin acuerdo → `sin_acuerdo`.
 * `calza` solo si no hay ninguna diferencia ni nada por revisar.
 */
export function cruzarBoleta(
  boleta: BoletaCruce,
  acuerdo: AcuerdoCruce | null,
  registros: readonly RegistroCruce[],
  opciones: OpcionesCruce,
): ResultadoCruce {
  if (!acuerdo) {
    return {
      estado: "sin_acuerdo",
      diferencias: ["La boleta no está vinculada a ningún acuerdo en kuadrAI: no hay días confirmados con qué cruzarla."],
      porRevisar: [],
      avisos: [],
      esperado: null,
    };
  }

  const diferencias: string[] = [];
  const porRevisar: string[] = [];
  const avisos: string[] = [];
  const { montoDe } = opciones;
  const unidad = acuerdo.tarifa.unidad;
  const proyecto = unidad === "proyecto";
  const enAcuerdo = (r: RegistroCruce) => r.fecha >= acuerdo.periodo.desde && r.fecha <= acuerdo.periodo.hasta;

  // 1. Tipo de boleta (BTE si el prestador no tiene inicio de actividades).
  if (acuerdo.requiereBte && !acuerdo.clienteRetiene) {
    porRevisar.push("El prestador no tiene inicio de actividades y el cliente no retiene: no está claro quién puede emitir la boleta. Revísalo con tu contador.");
  } else if (acuerdo.requiereBte) {
    avisos.push("Este acuerdo requiere BTE: el prestador no tiene inicio de actividades, así que la boleta la emite y la retiene el cliente.");
    if (boleta.tipo === "BHE") {
      diferencias.push(
        "La boleta es BHE, pero el acuerdo indica que el prestador no tiene inicio de actividades. Si ya lo tiene, actualiza su perfil; si no, corresponde una BTE que emite el cliente.",
      );
    }
  }
  if (!acuerdo.requiereBte && boleta.tipo === "BTE") {
    diferencias.push("La boleta es BTE, pero el acuerdo indica que el prestador tiene inicio de actividades: corresponde que él emita una BHE.");
  }

  // 2. Qué registros cubre la boleta.
  //    Proyecto: todos los hitos del acuerdo (el precio es por el proyecto completo).
  //    Con período: los de su período. Sin período: desde la boleta previa del acuerdo hasta su emisión.
  let cubre: ((r: RegistroCruce) => boolean) | null;
  if (proyecto) {
    cubre = enAcuerdo;
  } else if (boleta.periodo) {
    const { desde, hasta } = boleta.periodo;
    cubre = (r) => enAcuerdo(r) && r.fecha >= desde && r.fecha <= hasta;
  } else if (opciones.ultimaEmisionPrevia === undefined) {
    cubre = null;
    porRevisar.push(
      "No podemos saber qué días cubre esta boleta: no indica período y no se puede distinguir de otra boleta del mismo acuerdo. Revísala a mano antes de pagar.",
    );
  } else {
    const previa = opciones.ultimaEmisionPrevia;
    cubre = (r) => enAcuerdo(r) && r.fecha <= boleta.fechaEmision && (previa === null || r.fecha > previa);
  }

  const todosConfirmados = registros.filter((r) => r.estado === "confirmado");
  const cubiertos = cubre ? registros.filter((r) => r.estado === "confirmado" && cubre(r)) : [];
  const pendientes = cubre ? registros.filter((r) => (r.estado === "enviado" || r.estado === "registrado") && cubre(r)) : [];

  if (boleta.periodo && !proyecto) {
    const { desde, hasta } = boleta.periodo;
    if (desde < acuerdo.periodo.desde || hasta > acuerdo.periodo.hasta) {
      diferencias.push(
        `La boleta es del período ${fecha(desde)} al ${fecha(hasta)} y el acuerdo va del ${fecha(acuerdo.periodo.desde)} al ${fecha(acuerdo.periodo.hasta)}: hay días fuera del acuerdo.`,
      );
    }
    const r = rango(todosConfirmados);
    if (cubiertos.length === 0 && r) {
      diferencias.push(`La boleta cubre del ${fecha(desde)} al ${fecha(hasta)}, pero los días confirmados son del ${fecha(r.desde)} al ${fecha(r.hasta)}: es otro período.`);
    }
    if (boleta.fechaEmision < desde) {
      avisos.push(`La boleta se emitió el ${fecha(boleta.fechaEmision)}, antes de que empezara el período que cobra.`);
    }
  }

  // 3. Cantidad y monto.
  const cantidadConfirmada = cubiertos.reduce((s, r) => s + r.cantidad, 0);
  let brutoConfirmado = 0;
  if (proyecto) {
    // Mismo criterio que `resumenAcuerdo` (apps/web): el precio pactado se cobra con TODO confirmado.
    const hitosPendientes = pendientes.length;
    if (hitosPendientes > 0) {
      porRevisar.push(`Quedan ${textoCantidad("proyecto", hitosPendientes)} sin confirmar; revísalo antes de pagar.`);
    } else if (cantidadConfirmada === 0) {
      diferencias.push(`La boleta cobra ${$(boleta.bruto)} y el cliente aún no confirma hitos del proyecto.`);
    } else {
      brutoConfirmado = acuerdo.tarifa.monto;
      if (boleta.bruto !== brutoConfirmado) {
        diferencias.push(
          `La boleta cobra ${$(boleta.bruto)} y el precio pactado del proyecto es ${$(brutoConfirmado)}: diferencia de ${$(Math.abs(boleta.bruto - brutoConfirmado))}.`,
        );
      }
    }
  } else if (cubre) {
    if (pendientes.length > 0) {
      avisos.push(`Hay ${pendientes.length === 1 ? "1 registro" : `${pendientes.length} registros`} de ese período que el cliente aún no confirma.`);
    }
    brutoConfirmado = montoDe(cantidadConfirmada);
    if (boleta.bruto !== brutoConfirmado) {
      const dif = $(Math.abs(boleta.bruto - brutoConfirmado));
      const cantidadBoleta = cantidadDeBruto(acuerdo, boleta.bruto, montoDe);
      if (cantidadConfirmada === 0) {
        const cobra = cantidadBoleta !== null ? `${textoCantidad(unidad, cantidadBoleta)} (${$(boleta.bruto)})` : $(boleta.bruto);
        diferencias.push(`La boleta cobra ${cobra} y el cliente no ha confirmado ${UNIDADES[unidad][1]} en ese período.`);
      } else if (cantidadBoleta !== null) {
        diferencias.push(
          `La boleta cobra ${textoCantidad(unidad, cantidadBoleta)} (${$(boleta.bruto)}) y el cliente confirmó ${textoCantidad(unidad, cantidadConfirmada)} (${$(brutoConfirmado)}): diferencia de ${textoCantidad(unidad, Math.abs(cantidadBoleta - cantidadConfirmada))}, ${dif}.`,
        );
      } else {
        diferencias.push(
          `La boleta cobra ${$(boleta.bruto)} y el cliente confirmó ${textoCantidad(unidad, cantidadConfirmada)} (${$(brutoConfirmado)}): diferencia de ${dif}, que no corresponde a la tarifa de ${$(acuerdo.tarifa.monto)} por ${UNIDADES[unidad][0]}.`,
        );
      }
    }
  }

  // 4. Retención con la tasa del año de emisión.
  const tasaBp = tasaDelAnio(boleta.fechaEmision);
  const anio = Number(boleta.fechaEmision.slice(0, 4));
  const conRetencion = boleta.tipo === "BTE" ? true : acuerdo.clienteRetiene;
  const retencionCorrecta = conRetencion && tasaBp !== null ? calcularRetencion(boleta.bruto, tasaBp).retencion : 0;

  if (boleta.conRetencion !== conRetencion) {
    diferencias.push(
      conRetencion
        ? "La boleta viene sin retención, pero según los datos del cliente, debería retener (persona jurídica o con contabilidad, o es BTE): debería ir con retención."
        : "La boleta viene con retención, pero el cliente no retiene (persona natural sin contabilidad): debería ir sin retención y el prestador paga ese porcentaje como PPM en su F29.",
    );
  }
  if (tasaBp === null) {
    diferencias.push(
      `La boleta tiene fecha de emisión ${fecha(boleta.fechaEmision)}, fuera de la tabla de retención (desde 2019, Ley 21.133): revisa la fecha.`,
    );
  } else {
    if (boleta.tasaBp !== tasaBp) {
      diferencias.push(`La boleta usa una tasa de ${textoTasa(boleta.tasaBp)} y la de ${anio} es ${textoTasa(tasaBp)} (Ley 21.133).`);
    }
    if (boleta.conRetencion && conRetencion && boleta.retencion !== retencionCorrecta) {
      diferencias.push(
        `La retención de la boleta es ${$(boleta.retencion)} y con ${textoTasa(tasaBp)} sobre ${$(boleta.bruto)} debería ser ${$(retencionCorrecta)}: diferencia de ${$(Math.abs(boleta.retencion - retencionCorrecta))}.`,
      );
    }
  }
  if (boleta.conRetencion && boleta.liquido !== boleta.bruto - boleta.retencion) {
    diferencias.push(
      `El líquido no cuadra: ${$(boleta.bruto)} menos ${$(boleta.retencion)} da ${$(boleta.bruto - boleta.retencion)} y la boleta dice ${$(boleta.liquido)}.`,
    );
  }

  return {
    estado: diferencias.length > 0 ? "no_calza" : porRevisar.length > 0 ? "revisar" : "calza",
    diferencias: diferencias.map(recortar),
    porRevisar: porRevisar.map(recortar),
    avisos: avisos.map(recortar),
    esperado: { cantidadConfirmada, brutoConfirmado, tasaBp, anio, conRetencion, retencion: retencionCorrecta },
  };
}

/**
 * Forma persistible en `receipts.cruce` (el esquema aún no tiene `revisar`):
 * `revisar` se guarda como `no_calza` y lo pendiente de revisar va primero en las
 * diferencias, para que nunca quede como "calza".
 * TODO(líder): agregar `revisar` a `ReceiptSchema.cruce.estado` y guardar tal cual.
 */
export function paraGuardar(r: ResultadoCruce): { estado: "calza" | "no_calza" | "sin_acuerdo"; diferencias: string[] } {
  if (r.estado === "revisar") return { estado: "no_calza", diferencias: [...r.porRevisar] };
  return { estado: r.estado, diferencias: [...r.porRevisar, ...r.diferencias] };
}

export type AcuerdoCandidato = Pick<Agreement, "id" | "periodo" | "estado" | "requiereBte">;

/** Días después del fin del acuerdo en que una boleta sin período todavía puede ser suya. */
export const GRACIA_EMISION_DIAS = 60;

export type VinculoBoleta = { tipo: "unico"; agreementId: string } | { tipo: "ninguno" } | { tipo: "varios"; n: number };

/**
 * Acuerdo al que se puede vincular sola una boleta sin `agreementId`: solo si es
 * INEQUÍVOCO. Candidatos: acuerdos activos o cerrados cuyo período contiene el de
 * la boleta (o, sin período, cuya vigencia más {@link GRACIA_EMISION_DIAS} días
 * contiene su fecha de emisión: se boletea después de trabajar) y cuyo tipo de
 * boleta calza (BTE ↔ `requiereBte`). Con cero o más de uno no se vincula: lo decide la persona.
 */
export function acuerdoInequivoco(boleta: Pick<BoletaCruce, "tipo" | "fechaEmision" | "periodo">, acuerdos: readonly AcuerdoCandidato[]): VinculoBoleta {
  const candidatos = acuerdos.filter((a) => {
    if (a.estado !== "activo" && a.estado !== "cerrado") return false;
    if ((boleta.tipo === "BTE") !== a.requiereBte) return false;
    if (boleta.periodo) return boleta.periodo.desde >= a.periodo.desde && boleta.periodo.hasta <= a.periodo.hasta;
    return boleta.fechaEmision >= a.periodo.desde && boleta.fechaEmision <= sumarDias(a.periodo.hasta, GRACIA_EMISION_DIAS);
  });
  if (candidatos.length === 1) return { tipo: "unico", agreementId: candidatos[0]!.id };
  if (candidatos.length === 0) return { tipo: "ninguno" };
  return { tipo: "varios", n: candidatos.length };
}
