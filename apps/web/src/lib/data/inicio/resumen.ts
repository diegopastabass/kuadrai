/**
 * Vista "Inicio" (vista "Hoy" del README): cifras y plan de acción del día.
 * Lógica pura, sin Next ni Firebase. Junta lo que ya calculan las otras
 * secciones (cobros, conciliación, fiado, documentos SII, cuenta de cobro,
 * alertas, pagos, ventas, honorarios, finanzas abiertas) y lo ordena por
 * urgencia. Montos en enteros CLP; fechas "YYYY-MM-DD" en America/Santiago.
 *
 * Cada fuente puede venir `null` si su lectura falló: entonces su cifra se
 * muestra "sin dato" y no genera tareas. Nunca se convierte un error en un
 * cero, ni en "no tienes cuenta" (falla cerrado hacia no afirmar).
 *
 * T-59: las fuentes vienen de lecturas livianas (`./lecturas`): conteos donde
 * basta un número y listas con tope. Si una lista llegó a su tope, la cifra
 * sale marcada `parcial` y los textos dicen "al menos" / "N+".
 */
import { clp, formatearClp, tasaRetencionBp, type Charge, type Obligation, type Reconciliation } from "@kuadrai/shared";
import { diasHasta, formatearFecha } from "@/lib/data/documentos/vencimientos";

/** Ventana en que una obligación tributaria pendiente aparece en "Para hoy". */
export const DIAS_AVISO_FISCO = 30;
/** Cuántas conciliaciones confirmadas muestra "Lo último cuadrado". */
export const MAX_ULTIMOS = 2;

const ESTADOS_POR_COBRAR: ReadonlySet<Charge["estado"]> = new Set(["enviado", "pendiente"]);

export interface EntradaInicio {
  hoy: string;
  /** Cobros abiertos (enviados, pendientes y borradores), más recientes primero. */
  cobros: ReadonlyArray<{ id: string; asunto: string; monto: number; estado: Charge["estado"] }> | null;
  /** La lectura de cobros llegó a su tope: cantidades y montos son un mínimo. */
  cobrosParcial?: boolean;
  /** Ventas por chat: cuántas hay y cuántas esperan pago (enviadas o pendientes). */
  ventas: { total: number; porPagar: number } | null;
  conciliaciones: {
    /** Confirmadas. Solo las candidatas a "Lo último cuadrado" traen `movimientos`. */
    confirmadas: ReadonlyArray<{
      conciliacion: Pick<Reconciliation, "confianza" | "objetivos" | "movementIds" | "actualizadoEn">;
      movimientos: ReadonlyArray<{ fecha: string }>;
    }>;
    /** Propuestas por confirmar o rechazar. */
    porRevisar: number;
    /** La lectura de confirmadas llegó a su tope: la suma es un mínimo. */
    parcial?: boolean;
    /** Asunto de los cobros que aparecen en "Lo último cuadrado". */
    asuntos?: ReadonlyArray<{ id: string; asunto: string }>;
  } | null;
  /** `saldoConfiable: false` = la lectura de cobros del fiado llegó a su tope: no se afirma una cifra. */
  libretas: ReadonlyArray<{ clienteNombre: string; tope?: number; saldo: { saldo: number }; saldoConfiable?: boolean }> | null;
  obligaciones: ReadonlyArray<Pick<Obligation, "tipo" | "descripcion" | "vencimiento" | "monto" | "estado">> | null;
  tieneCuentaCobro: boolean | null;
  /** Alertas por responder (`abierta`) y alertas con retención interna activa. */
  alertas: { abiertas: number; retenciones: number } | null;
  /**
   * Pagos preparados guardados como `listo`. NO se re-evalúan (mandato, cobro,
   * boleta): eso lo hace /pagos. Por eso Inicio dice "preparados", no "listos para aprobar".
   */
  pagos: { preparados: number } | null;
  /** Registros de servicio: sin enviar (`registrado`) y esperando confirmación (`enviado`). */
  honorarios: { porEnviar: number; porConfirmar: number } | null;
  /** Consentimientos de finanzas abiertas con su estado visible (vigencia ya aplicada). */
  permisosFinanzas: ReadonlyArray<{ estadoVisible: string }> | null;
}

export type TipoTarea = "urgente" | "fisco" | "cobro" | "suave";

export interface Tarea {
  id: string;
  tipo: TipoTarea;
  etiqueta: string;
  titulo: string;
  detalle: string;
  accion: { texto: string; href: string; principal: boolean };
}

export interface Cuadrado {
  monto: number;
  fecha: string;
  detalle: string;
  confianza: number;
}

export interface Acceso {
  texto: string;
  /** Pide atención (se muestra con ícono de aviso). */
  ojo: boolean;
}

export type Seccion =
  | "cobros"
  | "ventas"
  | "fiado"
  | "cuentaCobro"
  | "documentos"
  | "honorarios"
  | "boleta"
  | "copiloto"
  | "conciliacion"
  | "pagos"
  | "alertas"
  | "finanzas";

export interface ResumenInicio {
  /** Frase bajo el saludo: "Tienes $36.000 por cobrar, un F29 en 14 días y una cuenta por registrar." */
  frase: string;
  /** `parcial`: la lectura llegó a su tope; las cifras son un mínimo (mostrar "200+" / "aprox."). */
  porCobrar: { monto: number; cantidad: number; borradores: { monto: number; cantidad: number }; parcial: boolean } | null;
  /** `parcial`: la lectura de confirmadas llegó a su tope; monto y movimientos son un mínimo. */
  cuadrado: { monto: number; movimientos: number; porRevisar: number; parcial: boolean } | null;
  fiado: { monto: number; clientes: number; principal: { nombre: string; saldo: number; tope?: number } | null } | null;
  fisco: { descripcion: string; monto: number; vencimiento: string; dias: number } | null | "sin_dato";
  tareas: Tarea[];
  ultimos: Cuadrado[];
  /** null si no se pudo leer alertas o pagos (no se afirma que está todo tranquilo). */
  sinAlertasNiPagos: boolean | null;
  accesos: Record<Seccion, Acceso>;
}

const $ = (monto: number) => formatearClp(clp(monto));
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
const SIN_DATO: Acceso = { texto: "Sin dato por ahora", ojo: false };

/** "a, b y c". */
function enumerar(partes: readonly string[]): string {
  if (partes.length <= 1) return partes.join("");
  return `${partes.slice(0, -1).join(", ")} y ${partes[partes.length - 1]}`;
}

function textoDias(dias: number): string {
  if (dias === 0) return "hoy";
  if (dias === 1) return "mañana";
  if (dias > 1) return `en ${dias} días`;
  return dias === -1 ? "ayer" : `hace ${-dias} días`;
}

/** Nombre corto de una obligación para la frase del saludo ("un F29", "un giro"). */
function nombreObligacion(tipo: Obligation["tipo"]): string {
  switch (tipo) {
    case "F29":
      return "un F29";
    case "renta_F22":
      return "la Operación Renta";
    case "giro":
      return "un giro";
    default:
      return "un pago al fisco";
  }
}

/** La obligación pendiente más urgente: primero las vencidas, luego la que vence antes. */
function proximaObligacion(obls: NonNullable<EntradaInicio["obligaciones"]>, hoy: string) {
  const pendientes = obls.filter((o) => o.estado !== "pagada").map((o) => ({ ...o, dias: diasHasta(hoy, o.vencimiento) }));
  pendientes.sort((a, b) => a.dias - b.dias || a.descripcion.localeCompare(b.descripcion, "es"));
  return pendientes[0] ?? null;
}

function detalleObjetivos(
  objetivos: Reconciliation["objetivos"],
  asuntos: ReadonlyMap<string, string>,
): string {
  const nombres = objetivos.map((o) => (o.tipo === "charge" ? asuntos.get(o.id) : o.tipo === "receipt" ? "Boleta de honorarios" : "Documento tributario") ?? "Cobro");
  return enumerar([...new Set(nombres)]);
}

export function calcularResumenInicio(e: EntradaInicio): ResumenInicio {
  const tareas: Tarea[] = [];
  const frase: string[] = [];

  // ---- Por cobrar: links enviados o pendientes (la plata que falta que entre).
  let porCobrar: ResumenInicio["porCobrar"] = null;
  if (e.cobros) {
    const abiertos = e.cobros.filter((c) => ESTADOS_POR_COBRAR.has(c.estado));
    const borradores = e.cobros.filter((c) => c.estado === "borrador");
    const suma = (l: typeof abiertos) => l.reduce((s, c) => s + c.monto, 0);
    porCobrar = {
      monto: suma(abiertos),
      cantidad: abiertos.length,
      borradores: { monto: suma(borradores), cantidad: borradores.length },
      parcial: e.cobrosParcial === true,
    };
    if (abiertos.length > 0) frase.push(`${porCobrar.parcial ? "al menos " : ""}${$(porCobrar.monto)} por cobrar`);
  }
  const masCobros = porCobrar?.parcial ? "+" : "";

  // ---- Cobrado y cuadrado: conciliaciones confirmadas (movimiento de cartola ↔ cobro o documento).
  let cuadrado: ResumenInicio["cuadrado"] = null;
  const ultimos: Cuadrado[] = [];
  if (e.conciliaciones) {
    const confirmadas = e.conciliaciones.confirmadas;
    cuadrado = {
      monto: confirmadas.reduce((s, c) => s + c.conciliacion.objetivos.reduce((t, o) => t + o.montoAplicado, 0), 0),
      movimientos: new Set(confirmadas.flatMap((c) => c.conciliacion.movementIds)).size,
      porRevisar: e.conciliaciones.porRevisar,
      parcial: e.conciliaciones.parcial === true,
    };
    const asuntos = new Map([...(e.cobros ?? []), ...(e.conciliaciones.asuntos ?? [])].map((c) => [c.id, c.asunto]));
    const conFecha = confirmadas.map((c) => ({
      c,
      fecha: c.movimientos.map((m) => m.fecha).sort().at(-1) ?? "",
    }));
    conFecha.sort((a, b) => b.fecha.localeCompare(a.fecha) || b.c.conciliacion.actualizadoEn - a.c.conciliacion.actualizadoEn);
    for (const { c, fecha } of conFecha.slice(0, MAX_ULTIMOS)) {
      ultimos.push({
        monto: c.conciliacion.objetivos.reduce((t, o) => t + o.montoAplicado, 0),
        fecha,
        detalle: detalleObjetivos(c.conciliacion.objetivos, asuntos),
        confianza: c.conciliacion.confianza,
      });
    }
  }

  // ---- Fiado: lo que los clientes deben hoy (saldo positivo de cada libreta).
  let fiado: ResumenInicio["fiado"] = null;
  if (e.libretas && e.libretas.every((l) => l.saldoConfiable !== false)) {
    const deudores = e.libretas.filter((l) => l.saldo.saldo > 0).sort((a, b) => b.saldo.saldo - a.saldo.saldo);
    const p = deudores[0];
    fiado = {
      monto: deudores.reduce((s, l) => s + l.saldo.saldo, 0),
      clientes: deudores.length,
      principal: p ? { nombre: p.clienteNombre, saldo: p.saldo.saldo, ...(p.tope !== undefined ? { tope: p.tope } : {}) } : null,
    };
  }

  // ---- Próximo al fisco.
  let fisco: ResumenInicio["fisco"] = "sin_dato";
  const prox = e.obligaciones ? proximaObligacion(e.obligaciones, e.hoy) : null;
  if (e.obligaciones) fisco = prox ? { descripcion: prox.descripcion, monto: prox.monto, vencimiento: prox.vencimiento, dias: prox.dias } : null;

  // ---- Para hoy, en orden de urgencia.
  // Auditoría T-54: "por responder" es solo `abierta` (`no_reconocida` ya se
  // respondió), y la pausa de pagos se afirma solo si hay una retención activa.
  const alertasAbiertas = e.alertas?.abiertas ?? 0;
  const retenciones = e.alertas?.retenciones ?? 0;
  if (alertasAbiertas > 0) {
    tareas.push({
      id: "alertas",
      tipo: "urgente",
      etiqueta: "Urgente",
      titulo: `${plural(alertasAbiertas, "alerta de seguridad", "alertas de seguridad")} por revisar`,
      detalle:
        retenciones > 0
          ? "Hay movimientos que no calzan con lo que sueles hacer. Mientras siga la retención, tus pagos preparados y cobros automáticos quedan en pausa."
          : "Responde cada alerta para cerrarla. Mientras esté abierta, no podrás pagar desde Pagos.",
      accion: { texto: "Revisar alertas", href: "/alertas", principal: true },
    });
  } else if (retenciones > 0) {
    tareas.push({
      id: "retencion",
      tipo: "urgente",
      etiqueta: "En pausa",
      titulo: "Tu cuenta tiene una retención activa",
      detalle: "Tus pagos preparados y cobros automáticos siguen en pausa. Levántala cuando hayas hablado con tu banco.",
      accion: { texto: "Ver alertas", href: "/alertas", principal: true },
    });
  }

  if (prox && prox.dias < 0) {
    tareas.push({
      id: "fisco-vencido",
      tipo: "urgente",
      etiqueta: "Vencido",
      titulo: `${prox.descripcion} por ${$(prox.monto)} venció ${textoDias(prox.dias)}`,
      detalle: `Vencía el ${formatearFecha(prox.vencimiento)}. Pagar fuera de plazo suma reajustes, intereses y multas.`,
      accion: { texto: "Revisar", href: "/documentos", principal: true },
    });
    frase.push(`${nombreObligacion(prox.tipo)} vencido`);
  }

  if (e.tieneCuentaCobro === false) {
    tareas.push({
      id: "cuenta-cobro",
      tipo: "urgente",
      etiqueta: "Importante",
      titulo: "Registra tu cuenta para recibir pagos",
      detalle: "Sin una cuenta a tu nombre, tus clientes no pueden pagarte con su wallet de Payku.",
      accion: { texto: "Registrar cuenta", href: "/cuenta-cobro", principal: true },
    });
  }

  // T-59: Inicio cuenta los pagos guardados como "listo" sin re-evaluarlos (eso
  // lo hace /pagos), así que no afirma que estén listos para aprobar. Con una
  // retención activa o una alerta abierta, /pagos no deja pagar ninguno: 0.
  const pagosPreparados = !e.pagos || alertasAbiertas > 0 || retenciones > 0 ? 0 : e.pagos.preparados;
  if (pagosPreparados > 0) {
    tareas.push({
      id: "pagos",
      tipo: "cobro",
      etiqueta: "Por pagar",
      titulo: plural(pagosPreparados, "pago preparado", "pagos preparados"),
      detalle: "Revísalos en Pagos antes de pagar: ahí se vuelve a verificar todo.",
      accion: { texto: "Ver pagos", href: "/pagos", principal: false },
    });
  }

  if (e.cobros && porCobrar && porCobrar.cantidad > 0) {
    const asuntos = e.cobros.filter((c) => ESTADOS_POR_COBRAR.has(c.estado)).map((c) => c.asunto);
    const nombrados = asuntos.length <= 2 ? enumerar(asuntos) : `${enumerar(asuntos.slice(0, 2))} y ${porCobrar.parcial ? "al menos " : ""}${asuntos.length - 2} más`;
    tareas.push({
      id: "cobros",
      tipo: "cobro",
      etiqueta: "Por cobrar",
      titulo: porCobrar.parcial
        ? `Al menos ${plural(porCobrar.cantidad, "cobro pendiente", "cobros pendientes")} por ${$(porCobrar.monto)} o más`
        : `${plural(porCobrar.cantidad, "cobro pendiente", "cobros pendientes")} por ${$(porCobrar.monto)}`,
      detalle: `${nombrados}. Comparte el link o actualiza su estado.`,
      accion: { texto: "Ver cobros", href: "/cobros", principal: false },
    });
  }

  if (cuadrado && cuadrado.porRevisar > 0) {
    tareas.push({
      id: "conciliacion",
      tipo: "cobro",
      etiqueta: "Por revisar",
      titulo: `${plural(cuadrado.porRevisar, "coincidencia", "coincidencias")} de tu cartola por confirmar`,
      detalle: "Encontramos abonos que parecen calzar con tus cobros. Confírmalos o recházalos.",
      accion: { texto: "Revisar", href: "/conciliacion", principal: false },
    });
  }

  if (prox && prox.dias >= 0 && prox.dias <= DIAS_AVISO_FISCO) {
    tareas.push({
      id: "fisco",
      tipo: "fisco",
      etiqueta: "Al fisco",
      titulo: `${prox.descripcion} por ${$(prox.monto)} vence el ${formatearFecha(prox.vencimiento)}`,
      detalle: `Vence ${textoDias(prox.dias)}. Plazo según el calendario tributario del SII.`,
      accion: { texto: "Revisar", href: "/documentos", principal: false },
    });
    frase.push(`${nombreObligacion(prox.tipo)} ${textoDias(prox.dias)}`);
  }

  if (e.cobros && porCobrar && porCobrar.borradores.cantidad > 0) {
    const b = e.cobros.filter((c) => c.estado === "borrador");
    const uno = b.length === 1 && !porCobrar.parcial ? b[0] : undefined;
    tareas.push({
      id: "borradores",
      tipo: "suave",
      etiqueta: "Borrador",
      titulo: uno
        ? `${uno.asunto}: ${$(uno.monto)} sin link de cobro`
        : `${porCobrar.parcial ? "Al menos " : ""}${plural(b.length, "borrador", "borradores")} por ${$(porCobrar.borradores.monto)}${porCobrar.parcial ? " o más" : ""} sin link de cobro`,
      detalle: "Termínalo para poder compartirlo con tu cliente.",
      accion: { texto: "Terminar cobro", href: "/cobros", principal: false },
    });
  }

  if (fiado?.principal) {
    const otros = fiado.clientes - 1;
    tareas.push({
      id: "fiado",
      tipo: "suave",
      etiqueta: "Fiado",
      titulo: `${fiado.principal.nombre} te debe ${$(fiado.principal.saldo)}${otros > 0 ? ` (y ${plural(otros, "cliente más", "clientes más")})` : ""}`,
      detalle: "Prepara un recordatorio amable o cóbrale por partes con un link.",
      accion: { texto: "Ir al fiado", href: "/fiado", principal: false },
    });
  }

  const porEnviar = e.honorarios?.porEnviar ?? 0;
  if (porEnviar > 0) {
    tareas.push({
      id: "honorarios",
      tipo: "suave",
      etiqueta: "Honorarios",
      titulo: `${plural(porEnviar, "registro", "registros")} de servicio sin enviar a tu cliente`,
      detalle: "Mándale el link para que confirme los días u horas antes de boletear.",
      accion: { texto: "Ver honorarios", href: "/honorarios", principal: false },
    });
  }

  if (e.tieneCuentaCobro === false) frase.push("una cuenta por registrar");

  // ---- Accesos directos: una línea de estado por sección.
  const ventas = e.ventas;
  const enviados = e.honorarios?.porConfirmar ?? 0;
  const permisos = e.permisosFinanzas?.filter((p) => p.estadoVisible === "autorizado").length ?? 0;
  const tasa = tasaRetencionBp(e.hoy);
  const masCuadrados = cuadrado?.parcial ? "+" : "";
  const accesos: Record<Seccion, Acceso> = {
    cobros: porCobrar
      ? {
          texto:
            porCobrar.cantidad + porCobrar.borradores.cantidad === 0
              ? "Sin cobros abiertos"
              : `${porCobrar.cantidad}${masCobros} ${porCobrar.cantidad === 1 && !masCobros ? "pendiente" : "pendientes"} · ${porCobrar.borradores.cantidad}${masCobros} ${porCobrar.borradores.cantidad === 1 && !masCobros ? "borrador" : "borradores"}`,
          ojo: false,
        }
      : SIN_DATO,
    ventas: ventas ? { texto: ventas.total === 0 ? "Sin ventas todavía" : `${plural(ventas.total, "venta", "ventas")} · ${ventas.porPagar} por pagar`, ojo: false } : SIN_DATO,
    fiado: fiado ? { texto: fiado.clientes === 0 ? "Nadie te debe" : `${plural(fiado.clientes, "cliente", "clientes")} · ${$(fiado.monto)} por cobrar`, ojo: false } : SIN_DATO,
    cuentaCobro: e.tieneCuentaCobro === null ? SIN_DATO : e.tieneCuentaCobro ? { texto: "Cuenta registrada", ojo: false } : { texto: "Sin cuenta registrada", ojo: true },
    documentos:
      fisco === "sin_dato"
        ? SIN_DATO
        : fisco === null
          ? { texto: "Sin vencimientos pendientes", ojo: false }
          : { texto: fisco.dias < 0 ? `Vencido el ${formatearFecha(fisco.vencimiento).slice(0, 5)}` : `Vence el ${formatearFecha(fisco.vencimiento).slice(0, 5)}`, ojo: fisco.dias < 0 },
    honorarios: e.honorarios
      ?{ texto: enviados > 0 ? `${plural(enviados, "registro espera", "registros esperan")} confirmación` : "Nada por confirmar", ojo: false }
      : SIN_DATO,
    boleta: { texto: "Tú la emites, sin dar tu clave", ojo: false },
    copiloto: { texto: `Retención ${e.hoy.slice(0, 4)}: ${(tasa / 100).toLocaleString("es-CL", { minimumFractionDigits: 2 })} %`, ojo: false },
    conciliacion: cuadrado
      ? {
          texto: `${cuadrado.movimientos}${masCuadrados} ${cuadrado.movimientos === 1 && !masCuadrados ? "cuadrado" : "cuadrados"} · ${cuadrado.porRevisar} por revisar`,
          ojo: cuadrado.porRevisar > 0,
        }
      : SIN_DATO,
    pagos: e.pagos ? { texto: pagosPreparados > 0 ? `${plural(pagosPreparados, "preparado", "preparados")} por revisar` : "Nada por pagar", ojo: false } : SIN_DATO,
    alertas: e.alertas
      ? { texto: alertasAbiertas > 0 ? plural(alertasAbiertas, "alerta abierta", "alertas abiertas") : retenciones > 0 ? "Retención activa" : "Sin alertas", ojo: alertasAbiertas > 0 || retenciones > 0 }
      : SIN_DATO,
    finanzas: e.permisosFinanzas ? { texto: permisos > 0 ? plural(permisos, "permiso activo", "permisos activos") : "Sin permisos dados", ojo: false } : SIN_DATO,
  };

  return {
    frase: frase.length > 0 ? `Tienes ${enumerar(frase)}.` : "Todo cuadrado por ahora. Nada urgente que hacer hoy.",
    porCobrar,
    cuadrado,
    fiado,
    fisco,
    tareas,
    ultimos,
    sinAlertasNiPagos: e.alertas && e.pagos ? alertasAbiertas === 0 && retenciones === 0 && pagosPreparados === 0 : null,
    accesos,
  };
}
