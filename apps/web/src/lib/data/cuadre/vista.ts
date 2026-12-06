/**
 * Arma la vista "Modo cuadre" (T-15) con datos ya leídos y validados. Puro: sin
 * Firestore ni sesión; tests en `vista.test.ts`.
 *
 * - Carriles: movimientos del banco · prefacturas y cobros · facturas y boletas.
 * - Enlaces: las conciliaciones (propuestas, confirmadas y rechazadas) tal como
 *   las guardó el motor o la persona; esta vista NO inventa matches.
 * - Relaciones: un cobro cuyo origen es un documento o boleta de la vista
 *   (prefactura → factura) se dibuja aparte, punteado.
 * - Orden: primero lo enlazado, alineado entre carriles para que las líneas se
 *   crucen lo menos posible; después lo que queda sin calzar, del más nuevo al más antiguo.
 */
import { revisarGlosa } from "@kuadrai/agents";
import { clp, formatearClp, type BankMovement, type Charge, type Reconciliation, type Receipt, type TaxDocument } from "@kuadrai/shared";
import { aplicadoPorObjetivo, claveObjetivo, etiquetaBoleta, etiquetaDocumento, montoEsperadoBoleta } from "@/lib/data/conciliacion/candidatos";
import { ETIQUETA_ESTADO, ETIQUETA_NIVEL, nivelVista, ReconciliationIdSchema } from "@/lib/data/conciliacion/esquemas";
import { PREFIJO_MOVIMIENTO_ARCHIVO } from "@/lib/data/cartolas/plan";
import type {
  ConsentimientosCuadre,
  DocumentoCuadre,
  EnlaceCuadre,
  EstadoCuadre,
  MovimientoCuadre,
  OrigenMovimiento,
  PrefacturaCuadre,
  RelacionDocumento,
  VistaCuadre,
} from "./tipos";

/** Máximo de movimientos que se dibujan (los más recientes, con prioridad a los enlazados). */
export const MAX_MOVIMIENTOS_VISTA = 80;
export const MAX_DOCUMENTOS_VISTA = 80;
export const MAX_PREFACTURAS_VISTA = 60;

const pesos = (n: number) => formatearClp(clp(n));

function fechaCorta(fecha: string): string {
  const [a, m, d] = fecha.split("-");
  return `${d}-${m}-${a}`;
}

/** "YYYY-MM-DD" de un instante en America/Santiago. */
function fechaDe(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}

const mayuscula = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** Cobros que se muestran (los borradores, anulados, rechazados y reembolsados no esperan plata). */
const COBROS_VISIBLES: ReadonlySet<Charge["estado"]> = new Set(["enviado", "pendiente", "pagado", "conciliado"]);

const ESTADO_COBRO: Record<Charge["estado"], string> = {
  borrador: "Borrador",
  enviado: "Link enviado",
  pendiente: "Esperando pago",
  pagado: "Pagado en Payku",
  rechazado: "Rechazado",
  reembolsado: "Reembolsado",
  conciliado: "Conciliado",
  anulado: "Anulado",
};

const ORIGEN_COBRO: Record<Charge["origen"]["tipo"], string> = {
  prefactura: "Prefactura",
  acuerdo: "Acuerdo de honorarios",
  venta_chat: "Venta por chat",
  fiado: "Fiado",
  split: "Gasto compartido",
  manual: "Cobro manual",
};

const ORIGEN_CONCILIACION: Record<Reconciliation["origen"], string> = {
  auto: "Motor de conciliación",
  usuario: "Tú",
  regla: "Regla aprendida",
};

const FUENTE_DOCUMENTO: Record<TaxDocument["origen"], string> = {
  mock: "SII (demo)",
  rcv_archivo: "RCV subido",
  ocr: "Leído de un PDF",
  manual: "Ingresado a mano",
};

const ESTADO_MOVIMIENTO: Record<BankMovement["estado"], EstadoCuadre> = {
  conciliado: "cuadrado",
  propuesto: "por_revisar",
  sin_conciliar: "sin_calzar",
  ignorado: "ignorado",
};

function origenMovimiento(m: BankMovement): OrigenMovimiento {
  if (m.id.startsWith(PREFIJO_MOVIMIENTO_ARCHIVO)) return "archivo";
  if (m.cartolaId.startsWith("of-") || m.cartolaId.startsWith("open-finance")) return "finanzas_abiertas";
  return "demo";
}

/** Un documento queda "cuadrado" solo sin saldo: con un pago parcial confirmado, el resto sigue sin calzar. */
function estadoConSaldo(saldo: number, segunConciliaciones: EstadoCuadre | undefined): EstadoCuadre {
  if (saldo === 0) return "cuadrado";
  return segunConciliaciones === "por_revisar" ? "por_revisar" : "sin_calzar";
}

export interface EntradaVistaCuadre {
  movimientos: readonly BankMovement[];
  cobros: readonly Charge[];
  documentos: readonly TaxDocument[];
  boletas: readonly Receipt[];
  conciliaciones: readonly Reconciliation[];
  /** Ids de cobros con el link de Payku todavía pagable. */
  cobrosConLinkActivo?: ReadonlySet<string>;
  consentimientos: ConsentimientosCuadre;
  parcial?: boolean;
}

export function armarVistaCuadre(e: EntradaVistaCuadre): VistaCuadre {
  const aplicado = aplicadoPorObjetivo(e.conciliaciones);
  const linkActivo = e.cobrosConLinkActivo ?? new Set<string>();

  // Estado de cada objetivo según las conciliaciones (confirmada gana a propuesta).
  const estadoObjetivo = new Map<string, EstadoCuadre>();
  for (const c of e.conciliaciones) {
    for (const o of c.objetivos) {
      const k = claveObjetivo(o.tipo, o.id);
      if (c.estado === "confirmado") estadoObjetivo.set(k, "cuadrado");
      else if (c.estado === "propuesto" && estadoObjetivo.get(k) !== "cuadrado") estadoObjetivo.set(k, "por_revisar");
    }
  }

  // ---------------------------------------------------------------- Documentos (facturas, notas, boletas)
  const documentos: Array<{ v: DocumentoCuadre; fecha: string }> = [];
  for (const d of e.documentos) {
    if (d.estadoPago === "anulado" || d.moneda !== "CLP") continue;
    const clave = claveObjetivo("taxDocument", d.id);
    const saldo = Math.max(0, d.total - (aplicado.get(clave) ?? 0));
    const estado = estadoConSaldo(d.estadoPago === "pagado" ? 0 : saldo, estadoObjetivo.get(clave));
    documentos.push({ fecha: d.fechaEmision, v: {
      id: d.id,
      clave,
      etiqueta: mayuscula(etiquetaDocumento(d)),
      contraparte: d.contraparteNombre,
      direccion: d.direccion,
      sentidoTexto: d.direccion === "emitido" ? "Por cobrar" : "Por pagar",
      fechaTexto: fechaCorta(d.fechaEmision),
      total: d.total,
      totalTexto: pesos(d.total),
      saldo: d.estadoPago === "pagado" ? 0 : saldo,
      saldoTexto: pesos(d.estadoPago === "pagado" ? 0 : saldo),
      fuente: FUENTE_DOCUMENTO[d.origen],
      estado,
    } });
  }
  for (const b of e.boletas) {
    const clave = claveObjetivo("receipt", b.id);
    const esperado = montoEsperadoBoleta(b);
    const saldo = Math.max(0, esperado - (aplicado.get(clave) ?? 0));
    documentos.push({ fecha: b.fechaEmision, v: {
      id: b.id,
      clave,
      etiqueta: mayuscula(etiquetaBoleta(b)),
      contraparte: b.conRetencion ? "Tu cliente (retiene)" : "Tu cliente",
      direccion: "emitido",
      sentidoTexto: "Por cobrar",
      fechaTexto: fechaCorta(b.fechaEmision),
      total: esperado,
      totalTexto: pesos(esperado),
      saldo,
      saldoTexto: pesos(saldo),
      fuente: "Boleta de honorarios",
      estado: estadoConSaldo(saldo, estadoObjetivo.get(clave)),
    } });
  }
  const clavesDocumento = new Set(documentos.map((d) => d.v.clave));
  const docPorId = new Map(documentos.map((d) => [d.v.id, d.v.clave]));

  // ---------------------------------------------------------------- Prefacturas y cobros
  const prefacturas: Array<{ v: PrefacturaCuadre; fecha: string }> = [];
  const relaciones: RelacionDocumento[] = [];
  for (const c of e.cobros) {
    if (!COBROS_VISIBLES.has(c.estado)) continue;
    const clave = claveObjetivo("charge", c.id);
    const documentoClave = docPorId.get(c.origen.id);
    const estado: EstadoCuadre = c.estado === "conciliado" ? "cuadrado" : (estadoObjetivo.get(clave) ?? "sin_calzar");
    prefacturas.push({ fecha: fechaDe(c.creadoEn), v: {
      id: c.id,
      clave,
      referencia: c.referencia,
      asunto: c.asunto,
      monto: c.monto,
      montoTexto: pesos(c.monto),
      fechaTexto: fechaCorta(fechaDe(c.creadoEn)),
      esPrefactura: c.origen.tipo === "prefactura",
      origenEtiqueta: ORIGEN_COBRO[c.origen.tipo],
      estadoCobro: ESTADO_COBRO[c.estado],
      ...(c.pagadorNombre ? { pagador: c.pagadorNombre } : {}),
      ...(documentoClave ? { documentoClave } : {}),
      estado,
    } });
    if (documentoClave) relaciones.push({ desde: clave, hacia: documentoClave });
  }
  // La factura que respalda un cobro sigue al cobro: si el cobro está cuadrado (o por revisar), ella también.
  const estadoPorCobro = new Map<string, EstadoCuadre>();
  for (const p of prefacturas) {
    if (!p.v.documentoClave || p.v.estado === "sin_calzar") continue;
    if (estadoPorCobro.get(p.v.documentoClave) !== "cuadrado") estadoPorCobro.set(p.v.documentoClave, p.v.estado);
  }
  for (const d of documentos) {
    const heredado = estadoPorCobro.get(d.v.clave);
    if (heredado && d.v.estado !== "cuadrado") d.v.estado = heredado;
  }
  const clavesPrefactura = new Set(prefacturas.map((p) => p.v.clave));

  // ---------------------------------------------------------------- Movimientos
  const movimientosTodos: MovimientoCuadre[] = e.movimientos.map((m) => {
    const g = revisarGlosa(m.glosaEnmascarada);
    return {
      id: m.id,
      clave: `mov:${m.id}`,
      fecha: m.fecha,
      fechaTexto: fechaCorta(m.fecha),
      monto: m.monto,
      montoTexto: pesos(Math.abs(m.monto)),
      tipo: m.monto > 0 ? "Abono" : "Cargo",
      glosa: g.visible,
      glosaSospechosa: g.posibleInstruccion,
      ...(m.nombreOrigen ? { nombreOrigen: m.nombreOrigen } : {}),
      banco: m.banco,
      origen: origenMovimiento(m),
      estado: ESTADO_MOVIMIENTO[m.estado],
    };
  });

  // ---------------------------------------------------------------- Enlaces
  const clavesMovimiento = new Set(movimientosTodos.map((m) => m.clave));
  const enlaces: EnlaceCuadre[] = [];
  for (const c of e.conciliaciones) {
    const desde = c.movementIds.map((id) => `mov:${id}`).filter((k) => clavesMovimiento.has(k));
    const hacia = c.objetivos
      .map((o) => ({ clave: claveObjetivo(o.tipo, o.id), montoAplicado: o.montoAplicado, montoTexto: pesos(o.montoAplicado) }))
      .filter((o) => clavesDocumento.has(o.clave) || clavesPrefactura.has(o.clave));
    if (desde.length === 0 || hacia.length === 0) continue;
    const nivel = nivelVista(c.confianza);
    enlaces.push({
      id: c.id,
      desde,
      hacia,
      confianza: c.confianza,
      nivel,
      nivelEtiqueta: ETIQUETA_NIVEL[nivel],
      estado: c.estado,
      estadoEtiqueta: ETIQUETA_ESTADO[c.estado],
      justificacion: c.justificacion,
      origenEtiqueta: ORIGEN_CONCILIACION[c.origen],
      cobroConLinkActivo: c.estado === "propuesto" && c.objetivos.some((o) => o.tipo === "charge" && linkActivo.has(o.id)),
      accionable: c.estado === "propuesto" && ReconciliationIdSchema.safeParse(c.id).success,
    });
  }
  const ORDEN_ENLACE = { propuesto: 0, confirmado: 1, rechazado: 2 } as const;
  enlaces.sort((a, b) => ORDEN_ENLACE[a.estado] - ORDEN_ENLACE[b.estado] || b.confianza - a.confianza || a.id.localeCompare(b.id));

  // ---------------------------------------------------------------- Orden alineado
  const vivos = enlaces.filter((l) => l.estado !== "rechazado");
  const movOrdenados = [...movimientosTodos].sort((a, b) => {
    const ea = vivos.some((l) => l.desde.includes(a.clave)) ? 0 : 1;
    const eb = vivos.some((l) => l.desde.includes(b.clave)) ? 0 : 1;
    return ea - eb || b.fecha.localeCompare(a.fecha) || a.id.localeCompare(b.id);
  });
  const movimientos = movOrdenados.slice(0, MAX_MOVIMIENTOS_VISTA);
  const posMov = new Map(movimientos.map((m, i) => [m.clave, i]));

  // Posición de cada objetivo: la del primer movimiento que lo toca (directo o vía su prefactura).
  const pos = new Map<string, number>();
  for (const l of vivos) {
    const p = Math.min(...l.desde.map((k) => posMov.get(k) ?? Number.POSITIVE_INFINITY));
    for (const o of l.hacia) pos.set(o.clave, Math.min(pos.get(o.clave) ?? Number.POSITIVE_INFINITY, p));
  }
  for (const r of relaciones) {
    const p = pos.get(r.desde);
    if (p !== undefined) pos.set(r.hacia, Math.min(pos.get(r.hacia) ?? Number.POSITIVE_INFINITY, p + 0.5));
  }
  for (const r of relaciones) {
    const p = pos.get(r.hacia);
    if (p !== undefined && !pos.has(r.desde)) pos.set(r.desde, p - 0.5);
  }
  const lejos = Number.POSITIVE_INFINITY;
  const porPosicion = <T extends { clave: string }>(a: { v: T; fecha: string }, b: { v: T; fecha: string }) =>
    (pos.get(a.v.clave) ?? lejos) - (pos.get(b.v.clave) ?? lejos) || b.fecha.localeCompare(a.fecha) || a.v.clave.localeCompare(b.v.clave);
  const documentosOrdenados = [...documentos].sort(porPosicion).slice(0, MAX_DOCUMENTOS_VISTA).map((d) => d.v);
  const prefacturasOrdenadas = [...prefacturas].sort(porPosicion).slice(0, MAX_PREFACTURAS_VISTA).map((p) => p.v);
  const docs = documentos.map((d) => d.v);
  const cobros = prefacturas.map((p) => p.v);

  // ---------------------------------------------------------------- Resumen
  const contables = movimientosTodos.filter((m) => m.estado !== "ignorado");
  const cuadrados = contables.filter((m) => m.estado === "cuadrado").length;
  const porRevisar = contables.filter((m) => m.estado === "por_revisar").length;
  const sinCalzar = contables.filter((m) => m.estado === "sin_calzar").length;
  const abonosSinCalzar = contables.filter((m) => m.estado === "sin_calzar" && m.monto > 0).reduce((a, m) => a + m.monto, 0);
  const docsConCobro = new Set(relaciones.map((r) => r.hacia));
  const porCobrarDocs = docs.filter((d) => d.direccion === "emitido" && d.estado !== "cuadrado" && !docsConCobro.has(d.clave)).reduce((a, d) => a + d.saldo, 0);
  const porCobrarCobros = cobros
    .filter((p) => p.estado !== "cuadrado" && p.estadoCobro !== ESTADO_COBRO.pagado)
    .reduce((a, p) => a + Math.max(0, p.monto - (aplicado.get(p.clave) ?? 0)), 0);
  const porPagar = docs.filter((d) => d.direccion === "recibido" && d.estado !== "cuadrado").reduce((a, d) => a + d.saldo, 0);

  return {
    movimientos,
    prefacturas: prefacturasOrdenadas,
    documentos: documentosOrdenados,
    enlaces,
    relaciones: relaciones.filter((r) => prefacturasOrdenadas.some((p) => p.clave === r.desde) && documentosOrdenados.some((d) => d.clave === r.hacia)),
    resumen: {
      movimientos: contables.length,
      cuadrados,
      porRevisar,
      sinCalzar,
      avance: contables.length === 0 ? 0 : Math.round((cuadrados * 100) / contables.length),
      abonosSinCalzarTexto: pesos(abonosSinCalzar),
      porCobrarTexto: pesos(porCobrarDocs + porCobrarCobros),
      porPagarTexto: pesos(porPagar),
    },
    consentimientos: e.consentimientos,
    parcial: Boolean(e.parcial) || movOrdenados.length > MAX_MOVIMIENTOS_VISTA || documentos.length > MAX_DOCUMENTOS_VISTA || prefacturas.length > MAX_PREFACTURAS_VISTA,
  };
}
