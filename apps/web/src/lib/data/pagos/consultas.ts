import "server-only";

/**
 * Lectura de los pagos preparados para la pantalla /pagos (DAL, T-10c).
 *
 * "Pagar en Payku" solo se ofrece si el pago quedó "listo" Y, al mostrarlo,
 * sigue valiendo: el cobro espera pago con el mismo monto y no cambió desde la
 * preparación, el mandato sigue vigente con firma válida y no hay retención
 * interna. Del freelancer solo se expone su nombre corto y el monto; nunca el
 * correo sellado ni otros datos del cobro.
 *
 * PayOut con wallet (ADR-0008, T-44c): si existe `payouts/{ppId}` en un estado
 * distinto de "fallido" (o ilegible: falla cerrado), NO se muestra `urlPago` ni
 * se ofrece la wallet, para que nadie pague dos veces. El pago preparado sigue
 * "listo" durante el payout; la señal es el documento del payout.
 * T-44d (L4): un `payouts/{ppId}` con OTRO `ownerUid` también cuenta como activo
 * (falla cerrado), sin exponer su estado.
 */
import { ChargeSchema, clp, COLLECTIONS, EstadoPayoutSchema, formatearClp, MandateSchema, PreparedPaymentSchema, ReceiptSchema, type PreparedPayment } from "@kuadrai/shared";
import type { EstadoPagoWallet } from "@/lib/data/wallet/tipos";
import { requerirSesion } from "@/lib/auth/session";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { enPlataforma } from "@/lib/firebase/entorno";
import { consultaRetencionesActivas } from "@/lib/data/alertas/consultas";
import { hoySantiago } from "@/lib/data/finanzas-abiertas/vigencia";
import { firmaMandatoValida } from "@/lib/data/mandatos/firma";
import { nombresDeUsuarios } from "@/lib/data/mandatos/consultas";
import { urlDePagoPermitida } from "./agentes";
import { ESTADOS_POR_PAGAR, listarCobrosRecibidos, RUTA_PAGOS, idPagoPreparado } from "./preparar";

const LIMITE_PAGOS = 200;

export interface PagoVista {
  id: string;
  chargeId: string;
  nombre: string;
  /** Formateado con `formatearClp`. */
  montoClp: string;
  estado: PreparedPayment["estado"];
  verificaciones: PreparedPayment["verificaciones"];
  motivosBloqueo: string[];
  puntajeRiesgo: number;
  /** URL https del checkout de Payku: solo si el pago está listo y sigue valiendo. */
  urlPago?: string;
  /** Por qué un pago "listo" no muestra el botón ahora. */
  aviso?: string;
  /**
   * T-44c: se puede ofrecer "Pagar con wallet" (listo, sigue valiendo y sin payout).
   * El servidor vuelve a verificar todo al preparar y al firmar.
   */
  puedePagarConWallet?: true;
  /** T-44c: estado del pago con wallet si existe `payouts/{id}` (el id del payout es el del pago). */
  estadoWallet?: EstadoPagoWallet;
}

export interface PantallaPagos {
  pagos: PagoVista[];
  /** Cobros recibidos que aún no se revisan. */
  sinRevisar: number;
  retencionActiva: boolean;
}

export async function listarPagosPreparados(uid: string): Promise<PantallaPagos> {
  const sesion = await requerirSesion(RUTA_PAGOS);
  if (sesion.uid !== uid) throw new Error("No autorizado");
  const db = firestoreAdmin();
  const hoy = hoySantiago();

  const snap = await db.collection(COLLECTIONS.preparedPayments).where("ownerUid", "==", uid).limit(LIMITE_PAGOS).get();
  const pagos: PreparedPayment[] = [];
  for (const d of snap.docs) {
    const p = PreparedPaymentSchema.safeParse({ ...d.data(), id: d.id });
    if (p.success && p.data.ownerUid === uid) pagos.push(p.data);
  }

  const [cobrosSnap, mandatosSnap, boletasSnap, retencionSnap, abiertasSnap, recibidos, payoutsSnap] = await Promise.all([
    pagos.length > 0 ? db.getAll(...pagos.map((p) => db.collection(COLLECTIONS.charges).doc(p.chargeId))) : Promise.resolve([]),
    (() => {
      const ids = [...new Set(pagos.flatMap((p) => (p.mandateId ? [p.mandateId] : [])))];
      return ids.length > 0 ? db.getAll(...ids.map((id) => db.collection(COLLECTIONS.mandates).doc(id))) : Promise.resolve([]);
    })(),
    (() => {
      const ids = [...new Set(pagos.flatMap((p) => (p.receiptId ? [p.receiptId] : [])))];
      return ids.length > 0 ? db.getAll(...ids.map((id) => db.collection(COLLECTIONS.receipts).doc(id))) : Promise.resolve([]);
    })(),
    consultaRetencionesActivas(uid).limit(1).get(),
    db.collection(COLLECTIONS.alerts).where("ownerUid", "==", uid).where("estado", "==", "abierta").limit(1).get(),
    listarCobrosRecibidos(sesion),
    pagos.length > 0 ? db.getAll(...pagos.map((p) => db.collection(COLLECTIONS.payouts).doc(p.id))) : Promise.resolve([]),
  ]);
  const payouts = new Map(payoutsSnap.filter((s) => s.exists).map((s) => [s.id, s]));
  const retencionActiva = !retencionSnap.empty;
  const alertaAbierta = !abiertasSnap.empty;
  const boletas = new Map(boletasSnap.map((s) => [s.id, s]));
  const permitirHostMock = !enPlataforma(process.env);
  const cobros = new Map(cobrosSnap.map((s) => [s.id, s]));
  const mandatos = new Map(mandatosSnap.map((s) => [s.id, s]));
  const nombres = await nombresDeUsuarios(pagos.map((p) => p.cobradorId));

  const vistas: PagoVista[] = [];
  for (const p of pagos) {
    const s = cobros.get(p.chargeId);
    const c = s?.exists ? ChargeSchema.safeParse({ ...s.data(), id: s.id }) : null;
    const cobro = c?.success ? c.data : null;
    // Solo cobros de esta persona que siguen esperando pago.
    if (!cobro || cobro.ownerUid !== p.cobradorId || !ESTADOS_POR_PAGAR.has(cobro.estado)) continue;

    let urlPago: string | undefined;
    let aviso: string | undefined;
    let puedePagarConWallet = false;
    // Payout con wallet en curso o hecho: nunca se ofrece otro medio de pago (evita el pago doble).
    const psCualquiera = payouts.get(p.id);
    // De otro dueño (no debería existir): bloquea igual, pero su estado no se muestra.
    const payoutAjeno = psCualquiera !== undefined && psCualquiera.get("ownerUid") !== uid;
    const ps = payoutAjeno ? undefined : psCualquiera;
    const estadoPayout = ps ? EstadoPayoutSchema.safeParse(ps.get("estado")) : null;
    const estadoWallet: EstadoPagoWallet | undefined = estadoPayout?.success ? estadoPayout.data : ps ? "incierto" : undefined;
    const payoutActivo = payoutAjeno || (estadoWallet !== undefined && estadoWallet !== "fallido");
    if (payoutAjeno) {
      aviso = "Este pago no está disponible ahora. Revísalo más tarde o contáctanos.";
    } else if (payoutActivo) {
      aviso = estadoWallet === "success" ? "Este pago ya se hizo con wallet." : "Este pago se está pagando con wallet: revisa su estado antes de hacer otra cosa.";
    } else if (p.estado === "listo") {
      const ms = p.mandateId ? mandatos.get(p.mandateId) : undefined;
      const m = ms?.exists ? MandateSchema.safeParse({ ...ms.data(), id: ms.id }) : null;
      const mandatoOk = !!m?.success && m.data.ownerUid === uid && m.data.estado === "vigente" && m.data.vigenteHasta >= hoy && firmaMandatoValida(uid, m.data);
      const bs = p.receiptId ? boletas.get(p.receiptId) : undefined;
      const b = bs?.exists ? ReceiptSchema.safeParse({ ...bs.data(), id: bs.id }) : null;
      const boletaOk = !!b?.success && b.data.ownerUid === p.cobradorId && b.data.cruce?.estado === "calza" && b.data.actualizadoEn === p.receiptActualizadoEn;
      if (retencionActiva) aviso = "Tienes una retención activa: responde tu alerta antes de pagar.";
      else if (alertaAbierta) aviso = "Tienes una alerta de riesgo sin responder: revísala antes de pagar.";
      else if (!mandatoOk) aviso = "El mandato que cubría este pago ya no está vigente. Revísalo de nuevo.";
      else if (cobro.monto !== p.monto || cobro.actualizadoEn > p.actualizadoEn) aviso = "El cobro cambió desde la última revisión. Revísalo de nuevo.";
      else if (!boletaOk) aviso = "La boleta cambió o ya no calza desde la última revisión. Revísalo de nuevo.";
      else {
        // Un payout fallido no se reintenta por wallet (order = id del pago): queda el link.
        puedePagarConWallet = estadoWallet === undefined;
        if (!cobro.url || !urlDePagoPermitida(cobro.url, { permitirHostMock })) aviso = "El cobro no tiene un link de pago seguro de Payku.";
        else urlPago = cobro.url;
      }
    }
    vistas.push({
      id: p.id,
      chargeId: p.chargeId,
      nombre: nombres.get(p.cobradorId) ?? "tu prestador",
      montoClp: formatearClp(clp(p.monto)),
      estado: p.estado,
      verificaciones: p.verificaciones,
      motivosBloqueo: p.motivosBloqueo,
      puntajeRiesgo: p.puntajeRiesgo,
      ...(urlPago ? { urlPago } : {}),
      ...(aviso ? { aviso } : {}),
      ...(puedePagarConWallet ? { puedePagarConWallet: true as const } : {}),
      ...(estadoWallet ? { estadoWallet } : {}),
    });
  }
  const preparados = new Set(pagos.map((p) => p.id));
  const sinRevisar = recibidos.filter((r) => !preparados.has(idPagoPreparado(r.chargeId))).length;
  vistas.sort((a, b) => Number(b.estado === "listo") - Number(a.estado === "listo") || a.nombre.localeCompare(b.nombre, "es") || a.id.localeCompare(b.id));
  return { pagos: vistas, sinRevisar, retencionActiva };
}
