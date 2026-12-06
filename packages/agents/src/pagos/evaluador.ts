import { formatearClp, clp, type Agreement, type Charge, type PreparedPayment, type Receipt, type ServiceEntry } from "@kuadrai/shared";
import type { MotivoRechazo, verificarMandato } from "../mandatos/verificar";

/**
 * Evaluador PURO de un pago preparado (§6.0, "Pagar: kuadrai prepara, la
 * persona paga"). Decide si a la pyme se le puede mostrar "Pagar en Payku":
 *
 * 1. servicios confirmados por el cliente (días/entregables del período de la boleta),
 * 2. boleta que calza (`receipts.cruce` = "calza" y monto del cobro = líquido o bruto),
 * 3. riesgo OK (sin retención interna, sin alertas abiertas, puntaje < 60),
 * 4. dentro de un mandato vigente con firma válida (`verificarMandato`),
 * 5. segunda aprobación sobre $300.000 (skill mover-plata-cl).
 *
 * Además, condiciones del cobro mismo: máximo por operación y máximo diario por
 * destinatario (skill mover-plata-cl §3): lo listo y lo pagado hoy hacia la
 * misma persona más este cobro no puede pasar el tope.
 *
 * Cada verificación bloquea por separado. kuadrAI no ejecuta el pago: aquí no
 * hay nada que pague ni transfiera. Montos en enteros CLP.
 */

/** Tabla de umbrales (skill mover-plata-cl §3 y §5). Configuración, no lógica. */
export const UMBRALES_PAGO = {
  /** Sobre esto, rechazo (máximo por operación). */
  maximoPorOperacion: 1_000_000,
  /** Sobre esto, rechazo: suma del día hacia un mismo destinatario (listos + pagados hoy + este). */
  maximoDiarioPorDestinatario: 2_000_000,
  /** Sobre esto (estricto), segunda aprobación o reautenticación reciente. */
  segundaAprobacion: 300_000,
  /** Reautenticación "reciente" para la segunda aprobación. */
  reautenticacionMs: 5 * 60_000,
  /** Puntaje desde el que se bloquea. */
  bloqueoRiesgo: 60,
} as const;

/** Señal de riesgo explicable (nunca caja negra). */
export interface SenalRiesgo {
  codigo: string;
  puntos: number;
  descripcion: string;
}

/** Puntos de las señales que calcula el evaluador. */
export const PUNTOS_RIESGO = {
  retencionActiva: 100,
  alertaAbierta: 60,
  posibleDuplicado: 25,
} as const;

export interface EntradaEvaluacion {
  cobro: Pick<Charge, "estado" | "monto" | "url">;
  /**
   * Monto ya comprometido hoy con el mismo destinatario, SIN este cobro: pagos
   * preparados "listo" (aún pagables) más los pagados por el usuario hoy (hora de
   * Santiago). Lo calcula el servidor en la misma transacción. Un valor inválido
   * bloquea (falla cerrado).
   */
  acumuladoDiarioDestinatario: number;
  /** Solo el estado: líquido o bruto lo decide la boleta (`conRetencion`), no el acuerdo. */
  acuerdo: Pick<Agreement, "estado">;
  /**
   * Registros de servicio del acuerdo. `confirmado` solo cuenta si además figura
   * en una confirmación del cliente (lo resuelve quien llama).
   */
  servicios: Array<Pick<ServiceEntry, "fecha" | "estado"> & { confirmadoPorCliente: boolean }>;
  /** Boleta elegida para el cobro (la que calza en monto y no respalda otro cobro) o null. */
  boleta: Pick<Receipt, "bruto" | "liquido" | "periodo" | "cruce" | "conRetencion"> | null;
  /** Había boletas del monto, pero todas respaldan ya otro cobro (una boleta, un cobro). */
  boletaOcupada?: boolean;
  /** Acepta el host del proveedor mock del seed (solo fuera de la plataforma). */
  permitirHostMock?: boolean;
  riesgo: {
    retencionActiva: boolean;
    alertasAbiertas: number;
    senales?: SenalRiesgo[];
  };
  /** Mandato aplicado y su verificación (`verificarMandato` en el servidor) o null si no hay. */
  mandato: { firmaValida: boolean; verificacion: ReturnType<typeof verificarMandato> } | null;
  /** Segunda aprobación: reautenticación reciente o aprobación de otra persona. */
  segundaAprobacion: { otorgada: boolean };
}

export type ResultadoEvaluacion = Pick<PreparedPayment, "verificaciones" | "motivosBloqueo" | "puntajeRiesgo"> & {
  estado: "bloqueado" | "listo";
  /** Señales que sumaron al puntaje (para explicarlo). */
  senales: SenalRiesgo[];
};

const pesos = (n: number) => formatearClp(clp(n));

const MOTIVOS_MANDATO: Record<MotivoRechazo, string> = {
  mandato_no_vigente: "El mandato no está vigente (está suspendido, revocado o expirado).",
  mandato_expirado: "El mandato ya venció. Firma uno nuevo en Mandatos.",
  operacion_no_autorizada: "El mandato no autoriza a kuadrAI a preparar pagos de cobros recibidos.",
  contraparte_no_autorizada: "El mandato no incluye a esta persona.",
  monto_invalido: "El monto del cobro no es válido.",
  supera_maximo_por_operacion: "El cobro supera el máximo por pago que firmaste en el mandato.",
  supera_maximo_total: "Con este cobro se pasaría del total que firmaste en el mandato.",
};

/** Motivos legibles de un rechazo de `verificarMandato`. */
export function motivosMandato(motivos: readonly MotivoRechazo[]): string[] {
  return motivos.map((m) => MOTIVOS_MANDATO[m]);
}

const ESTADOS_PAGABLES: ReadonlySet<Charge["estado"]> = new Set(["enviado", "pendiente"]);

/** Host del proveedor mock del seed (emuladores y demo). */
export const HOST_PAGO_MOCK = "pagos.mock.kuadrai.test";
/**
 * Host del checkout que arma `MockPaymentAdapter` (`URL_CHECKOUT_MOCK` de
 * `@kuadrai/integrations/payku`) para los cobros creados en la app. Sin él, todo
 * cobro nuevo del mock quedaba "sin link seguro". Solo vale con `permitirHostMock`
 * (fuera de la nube): en Render o App Hosting sigue rechazado.
 */
export const HOST_CHECKOUT_MOCK = "checkout.mock.kuadrai.test";
const HOSTS_MOCK: ReadonlySet<string> = new Set([HOST_PAGO_MOCK, HOST_CHECKOUT_MOCK]);

/**
 * ¿La URL es un checkout aceptable? Solo https, sin credenciales ni puerto, en
 * `payku.cl` o un subdominio; el host mock solo si se permite (fuera de la plataforma).
 */
export function urlDePagoPermitida(url: string | undefined, opciones: { permitirHostMock?: boolean | undefined } = {}): boolean {
  if (!url) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
  const host = u.hostname.toLowerCase();
  if (host === "payku.cl" || host.endsWith(".payku.cl")) return true;
  return opciones.permitirHostMock === true && HOSTS_MOCK.has(host);
}

export function evaluarPagoPreparado(e: EntradaEvaluacion): ResultadoEvaluacion {
  const motivos: string[] = [];
  const monto = e.cobro.monto;
  const montoValido = Number.isSafeInteger(monto) && monto > 0;

  // Condiciones del cobro mismo (no son una verificación del esquema, pero bloquean).
  if (!montoValido) motivos.push("El monto del cobro no es válido.");
  else if (monto > UMBRALES_PAGO.maximoPorOperacion) {
    motivos.push(`El cobro supera el máximo por pago de kuadrAI (${pesos(UMBRALES_PAGO.maximoPorOperacion)}).`);
  }
  const acumulado = e.acumuladoDiarioDestinatario;
  if (!Number.isSafeInteger(acumulado) || acumulado < 0) {
    motivos.push("No pudimos calcular cuánto llevas pagado hoy a esta persona. Inténtalo de nuevo más tarde.");
  } else if (montoValido && acumulado + monto > UMBRALES_PAGO.maximoDiarioPorDestinatario) {
    const disponible = Math.max(0, UMBRALES_PAGO.maximoDiarioPorDestinatario - acumulado);
    motivos.push(
      `Con este cobro pasarías el máximo diario de ${pesos(UMBRALES_PAGO.maximoDiarioPorDestinatario)} hacia esta persona (hoy llevas ${pesos(acumulado)} listos o pagados; quedan ${pesos(disponible)}).`,
    );
  }
  if (!ESTADOS_PAGABLES.has(e.cobro.estado)) motivos.push("Este cobro ya no está esperando pago.");
  if (!urlDePagoPermitida(e.cobro.url, { permitirHostMock: e.permitirHostMock })) motivos.push("El cobro no tiene un link de pago seguro de Payku.");
  if (e.acuerdo.estado !== "activo" && e.acuerdo.estado !== "cerrado") motivos.push("El acuerdo de este cobro no está activo.");

  // 1. Servicios confirmados en el período de la boleta.
  let serviciosConfirmados = false;
  if (!e.boleta?.periodo) {
    motivos.push("No sabemos qué días cubre este cobro: falta una boleta con período.");
  } else {
    const { desde, hasta } = e.boleta.periodo;
    const enPeriodo = e.servicios.filter((s) => s.fecha >= desde && s.fecha <= hasta);
    const confirmados = enPeriodo.filter((s) => s.estado === "confirmado" && s.confirmadoPorCliente);
    const objetados = enPeriodo.filter((s) => s.estado === "objetado");
    const sinConfirmar = enPeriodo.filter((s) => !(s.estado === "confirmado" && s.confirmadoPorCliente) && s.estado !== "objetado");
    if (confirmados.length === 0) motivos.push("Aún no confirmas los días o entregables de este cobro.");
    else if (objetados.length > 0) motivos.push(`Objetaste ${objetados.length === 1 ? "1 día" : `${objetados.length} días`} del período de la boleta.`);
    else if (sinConfirmar.length > 0) {
      motivos.push(`Hay ${sinConfirmar.length === 1 ? "1 día" : `${sinConfirmar.length} días`} del período sin tu confirmación.`);
    }
    serviciosConfirmados = confirmados.length > 0 && objetados.length === 0 && sinConfirmar.length === 0;
  }

  // 2. Boleta que calza con lo confirmado y con el monto del cobro.
  let documentoCalza = false;
  if (!e.boleta) {
    motivos.push(e.boletaOcupada ? "Esta boleta ya respalda otro cobro." : "No hay una boleta de honorarios que calce con el monto del cobro.");
  } else {
    // La boleta dice si lleva retención: con retención se paga el líquido; sin ella, el bruto.
    const esperado = e.boleta.conRetencion ? e.boleta.liquido : e.boleta.bruto;
    const montoCalza = montoValido && monto === esperado;
    const cruceCalza = e.boleta.cruce?.estado === "calza";
    if (!cruceCalza) {
      motivos.push(
        e.boleta.cruce
          ? "La boleta no calza con los días confirmados."
          : "La boleta aún no se cruza con los días confirmados.",
      );
    }
    if (!montoCalza) {
      motivos.push(
        `El cobro (${montoValido ? pesos(monto) : "monto inválido"}) no calza con la boleta (${pesos(esperado)} ${e.boleta.conRetencion ? "líquido" : "bruto"}).`,
      );
    }
    documentoCalza = cruceCalza && montoCalza;
  }

  // 3. Riesgo: retención interna, alertas abiertas y señales explicables.
  const senales: SenalRiesgo[] = [];
  if (e.riesgo.retencionActiva) {
    senales.push({ codigo: "retencion_activa", puntos: PUNTOS_RIESGO.retencionActiva, descripcion: "Tienes una retención activa por una alerta de riesgo." });
  }
  if (e.riesgo.alertasAbiertas > 0) {
    senales.push({ codigo: "alerta_abierta", puntos: PUNTOS_RIESGO.alertaAbierta, descripcion: "Tienes una alerta de riesgo sin responder." });
  }
  for (const s of e.riesgo.senales ?? []) if (Number.isSafeInteger(s.puntos) && s.puntos > 0) senales.push(s);
  const puntajeRiesgo = Math.min(100, senales.reduce((a, s) => a + s.puntos, 0));
  const riesgoOk = !e.riesgo.retencionActiva && e.riesgo.alertasAbiertas === 0 && puntajeRiesgo < UMBRALES_PAGO.bloqueoRiesgo;
  if (e.riesgo.retencionActiva) motivos.push("Tienes una retención activa: responde la alerta en Alertas antes de pagar.");
  if (e.riesgo.alertasAbiertas > 0 && !e.riesgo.retencionActiva) motivos.push("Tienes una alerta de riesgo sin responder.");
  if (!e.riesgo.retencionActiva && e.riesgo.alertasAbiertas === 0 && !riesgoOk) {
    motivos.push(`Puntaje de riesgo alto (${puntajeRiesgo}/100): ${senales.map((s) => s.descripcion).join(" ")}`.slice(0, 300));
  }

  // 4. Mandato vigente, con firma válida y dentro de sus límites.
  let dentroDeMandato = false;
  if (!e.mandato) {
    motivos.push("No tienes un mandato que cubra pagos a esta persona. Créalo en Mandatos.");
  } else {
    if (!e.mandato.firmaValida) motivos.push("La firma del mandato no es válida: revócalo y firma uno nuevo.");
    if (!e.mandato.verificacion.ok) motivos.push(...motivosMandato(e.mandato.verificacion.motivos));
    dentroDeMandato = e.mandato.firmaValida && e.mandato.verificacion.ok;
  }

  // 5. Segunda aprobación sobre el umbral.
  const requiere = montoValido && monto > UMBRALES_PAGO.segundaAprobacion;
  const segundaAprobacion: PreparedPayment["verificaciones"]["segundaAprobacion"] = !requiere
    ? "no_requerida"
    : e.segundaAprobacion.otorgada
      ? "aprobada"
      : "pendiente";
  if (segundaAprobacion === "pendiente") {
    motivos.push(`Pagos sobre ${pesos(UMBRALES_PAGO.segundaAprobacion)} necesitan una segunda aprobación: vuelve a iniciar sesión para confirmarlo.`);
  }

  const verificaciones = { serviciosConfirmados, documentoCalza, riesgoOk, dentroDeMandato, segundaAprobacion };
  const todoOk = serviciosConfirmados && documentoCalza && riesgoOk && dentroDeMandato && segundaAprobacion !== "pendiente";
  const motivosBloqueo = [...new Set(motivos)].map((m) => m.slice(0, 300));
  return {
    verificaciones,
    motivosBloqueo,
    puntajeRiesgo,
    senales,
    estado: todoOk && motivosBloqueo.length === 0 ? "listo" : "bloqueado",
  };
}
