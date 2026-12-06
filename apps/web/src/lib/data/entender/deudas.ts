/**
 * "Deudas en un lugar" (E-10, RF-EXP-03, T-47): lógica PURA, sin SDK ni Next.
 * Junta lo que me deben (fiado, cobros pendientes) y lo que debo (obligaciones
 * tributarias, PPM y renta del copiloto, documentos recibidos impagos y fiado
 * con saldo a favor del cliente). Cada ítem lleva su fuente. Se ordena por
 * vencimiento (los sin fecha al final). Montos enteros CLP.
 *
 * No es asesoría tributaria: lo dudoso dice "revísalo con tu contador".
 */
import { sumarDias, type Charge, type Obligation, type TaxDocument } from "@kuadrai/shared";
import type { PasoSiguiente } from "@/lib/data/mis-cuentas/resumen";
import type { SaldoFiado } from "@/lib/data/fiado/saldo";
import { AVISO_CONTADOR, AVISO_NO_ASESORIA, type FuenteDeuda, type GrupoDeudas, type ItemDeuda, type VistaDeudas } from "./tipos";

/**
 * Plazo de pago de facturas (Ley 21.131): 30 días desde la recepción, salvo pacto
 * (hasta 60). Solo aplica a facturas; las boletas de honorarios y los invoices
 * extranjeros no tienen plazo legal fijo. Se estima desde la emisión porque no
 * guardamos la fecha de recepción: por eso el texto dice "estimada".
 */
export const DIAS_PAGO_FACTURA = 30;
/** DTE de factura a los que aplica la Ley 21.131 (afecta, exenta, de compra). */
const CODIGOS_FACTURA = new Set<number>([33, 34, 46]);

export interface LibretaParaDeudas {
  id: string;
  clienteNombre: string;
  saldo: SaldoFiado;
  saldoConfiable: boolean;
}

export interface EntradaDeudas {
  hoy: string;
  libretas: readonly LibretaParaDeudas[];
  cobros: readonly Pick<Charge, "id" | "referencia" | "monto" | "asunto" | "estado" | "origen" | "creadoEn">[];
  obligaciones: readonly Pick<Obligation, "id" | "tipo" | "descripcion" | "periodo" | "vencimiento" | "monto" | "estado">[];
  documentosRecibidos: readonly Pick<TaxDocument, "id" | "tipo" | "direccion" | "folio" | "fechaEmision" | "contraparteNombre" | "total" | "estadoPago" | "origen">[];
  /** Pasos de "Mis cuentas" (solo se usan `ppm` y `renta`). */
  pasosTributarios?: readonly PasoSiguiente[];
  truncado?: boolean;
}

const FUENTES: Record<FuenteDeuda, { etiqueta: string; ruta: string }> = {
  fiado: { etiqueta: "Tu libreta de fiado", ruta: "/fiado" },
  cobros: { etiqueta: "Tus cobros", ruta: "/cobros" },
  obligaciones: { etiqueta: "Tus obligaciones tributarias", ruta: "/copiloto" },
  copiloto: { etiqueta: "Calculado por el copiloto tributario", ruta: "/copiloto" },
  documentos: { etiqueta: "Documentos recibidos", ruta: "/documentos" },
};

const fuente = (tipo: FuenteDeuda) => ({ tipo, ...FUENTES[tipo] });

const TITULO_OBLIGACION: Record<Obligation["tipo"], string> = {
  F29: "F29 (declaración mensual)",
  giro: "Giro del SII",
  renta_F22: "Renta (F22)",
  ppm: "PPM",
  retencion: "Retención de honorarios",
  otro: "Obligación tributaria",
};

/** Documentos que no son deuda: guías de despacho y notas de crédito. */
const CODIGOS_NO_DEUDA = new Set<number>([52, 61, 112]);

function estadoPorFecha(vencimiento: string | null, hoy: string): ItemDeuda["estado"] {
  if (vencimiento === null) return "sin_fecha";
  return vencimiento < hoy ? "vencida" : "por_vencer";
}

const enteroPositivo = (n: number) => Number.isSafeInteger(n) && n > 0;

function grupo(items: ItemDeuda[]): GrupoDeudas {
  const ordenados = [...items].sort((a, b) => {
    if (a.vencimiento !== b.vencimiento) {
      if (a.vencimiento === null) return 1;
      if (b.vencimiento === null) return -1;
      return a.vencimiento < b.vencimiento ? -1 : 1;
    }
    return (b.monto ?? 0) - (a.monto ?? 0) || a.id.localeCompare(b.id);
  });
  return {
    items: ordenados,
    total: ordenados.reduce((s, i) => s + (i.monto ?? 0), 0),
    sinMonto: ordenados.filter((i) => i.monto === null).length,
  };
}

/** Arma la vista de deudas. Ignora datos inválidos (montos no enteros, estados pagados). */
export function armarDeudas(e: EntradaDeudas): VistaDeudas {
  const meDeben: ItemDeuda[] = [];
  const debo: ItemDeuda[] = [];

  for (const l of e.libretas) {
    const s = l.saldo.saldo;
    if (!Number.isSafeInteger(s) || s === 0) continue;
    const confianza = l.saldoConfiable ? "" : " El saldo puede no estar al día.";
    if (s > 0) {
      meDeben.push({
        id: `fiado:${l.id}`,
        direccion: "me_deben",
        tipo: "fiado",
        titulo: `Fiado de ${l.clienteNombre}`,
        detalle: (l.saldo.enCurso > 0 ? "Tiene un link de cobro abierto." : "Sin link de cobro abierto.") + confianza,
        monto: s,
        vencimiento: null,
        vencimientoEstimado: false,
        estado: "sin_fecha",
        fuente: fuente("fiado"),
        demo: false,
      });
    } else {
      debo.push({
        id: `fiado:${l.id}`,
        direccion: "debo",
        tipo: "fiado_a_favor",
        titulo: `Saldo a favor de ${l.clienteNombre}`,
        detalle: `Te pagó de más: devuélveselo o descuéntalo de su próxima compra.${confianza}`,
        monto: -s,
        vencimiento: null,
        vencimientoEstimado: false,
        estado: "sin_fecha",
        fuente: fuente("fiado"),
        demo: false,
      });
    }
  }

  // Cobros enviados y no pagados. Los de fiado ya están dentro del saldo de la libreta.
  for (const c of e.cobros) {
    if (c.estado !== "enviado" && c.estado !== "pendiente") continue;
    if (c.origen.tipo === "fiado" || !enteroPositivo(c.monto)) continue;
    meDeben.push({
      id: `cobro:${c.id}`,
      direccion: "me_deben",
      tipo: "cobro_pendiente",
      titulo: c.asunto,
      detalle: `Link de cobro ${c.referencia}, todavía sin pagar.`,
      monto: c.monto,
      vencimiento: null,
      vencimientoEstimado: false,
      estado: "sin_fecha",
      fuente: fuente("cobros"),
      demo: false,
    });
  }

  for (const o of e.obligaciones) {
    if (o.estado === "pagada" || !Number.isSafeInteger(o.monto) || o.monto < 0) continue;
    const periodo = o.periodo ? ` de ${o.periodo}` : "";
    debo.push({
      id: `obligacion:${o.id}`,
      direccion: "debo",
      tipo: "obligacion_tributaria",
      titulo: `${TITULO_OBLIGACION[o.tipo]}${periodo}`,
      detalle: o.monto > 0 ? o.descripcion : `${o.descripcion}. Monto por confirmar: ${AVISO_CONTADOR.toLowerCase()}`,
      monto: o.monto > 0 ? o.monto : null,
      vencimiento: o.vencimiento,
      vencimientoEstimado: false,
      estado: estadoPorFecha(o.vencimiento, e.hoy),
      fuente: fuente("obligaciones"),
      demo: false,
    });
  }

  for (const p of e.pasosTributarios ?? []) {
    if (p.tipo === "ppm" && p.monto !== undefined && enteroPositivo(p.monto) && p.fecha) {
      debo.push({
        id: `copiloto:${p.id}`,
        direccion: "debo",
        tipo: "ppm",
        titulo: p.titulo,
        detalle: "Por tus boletas sin retención. Se paga en tu F29.",
        monto: p.monto,
        vencimiento: p.fecha,
        vencimientoEstimado: false,
        estado: estadoPorFecha(p.fecha, e.hoy),
        fuente: fuente("copiloto"),
        demo: false,
      });
    } else if (p.tipo === "renta" && p.fecha) {
      debo.push({
        id: `copiloto:${p.id}`,
        direccion: "debo",
        tipo: "renta",
        titulo: p.titulo,
        detalle: `Lo retenido y tus PPM van a cuenta; según tu declaración puede quedar algo por pagar o a favor. ${AVISO_CONTADOR}`,
        monto: null,
        vencimiento: p.fecha,
        vencimientoEstimado: false,
        estado: estadoPorFecha(p.fecha, e.hoy),
        fuente: fuente("copiloto"),
        demo: false,
      });
    }
  }

  for (const d of e.documentosRecibidos) {
    if (d.direccion !== "recibido" || (d.estadoPago !== "pendiente" && d.estadoPago !== "pagado_parcial")) continue;
    if (d.tipo.clase === "dte" && CODIGOS_NO_DEUDA.has(d.tipo.codigo)) continue;
    if (!enteroPositivo(d.total) || !/^\d{4}-\d{2}-\d{2}$/.test(d.fechaEmision)) continue;
    const nombreTipo = d.tipo.clase === "honorarios" ? `Boleta de honorarios` : d.tipo.clase === "invoice_extranjera" ? "Invoice" : "Factura";
    const esFactura = d.tipo.clase === "dte" && CODIGOS_FACTURA.has(d.tipo.codigo);
    const vence = esFactura ? sumarDias(d.fechaEmision, DIAS_PAGO_FACTURA) : null;
    debo.push({
      id: `documento:${d.id}`,
      direccion: "debo",
      tipo: "documento_por_pagar",
      titulo: `${nombreTipo} ${d.folio} de ${d.contraparteNombre || "un proveedor"}`,
      detalle:
        d.estadoPago === "pagado_parcial"
          ? "Pagada en parte: lo pendiente puede ser menor que el total."
          : esFactura
            ? `Fecha estimada: ${DIAS_PAGO_FACTURA} días desde que la recibiste (Ley 21.131); puede variar si pactaron otro plazo.`
            : "Sin plazo legal fijo: revisa lo acordado con quien la emitió.",
      monto: d.total,
      vencimiento: vence,
      vencimientoEstimado: vence !== null,
      estado: estadoPorFecha(vence, e.hoy),
      fuente: fuente("documentos"),
      demo: d.origen === "mock",
    });
  }

  const avisos = [AVISO_NO_ASESORIA];
  if (debo.some((i) => i.tipo === "renta" || i.tipo === "ppm" || i.tipo === "obligacion_tributaria")) avisos.push(`Impuestos: ${AVISO_CONTADOR.toLowerCase()}`);

  return { ok: true, hoy: e.hoy, meDeben: grupo(meDeben), debo: grupo(debo), truncado: Boolean(e.truncado), avisos };
}
