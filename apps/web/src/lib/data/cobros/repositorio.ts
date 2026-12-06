import "server-only";
import { COLLECTIONS, ChargeSchema, type AuditEvent, type Charge, type PaymentProvider } from "@kuadrai/shared";
import { leerCabeza, registrarEnTransaccion } from "@/lib/audit/registrar";
import { requerirSesion } from "@/lib/auth/session";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { registrarAlertaPagoDoble } from "@/lib/data/alertas/pago-doble";
import { ESTADOS_EN_CURSO, evaluarReserva, type CobroParaConciliar, type DecisionAplicable, type DepsConciliacion } from "./conciliacion";
import { evaluarLimiteCobros, ID_COBRO } from "./politica";

/** Fila de la lista de cobros: sin el email sellado ni datos del pagador. */
export interface CobroListado {
  id: string;
  referencia: string;
  asunto: string;
  monto: number;
  estado: Charge["estado"];
  provider: Charge["provider"];
  url?: string;
  creadoEn: number;
  /** Una notificación de pago cayó en enfriamiento: se muestra "Verificando pago…". */
  reconsultaPendiente: boolean;
}

const MAX_LISTADO = 200;

/**
 * Cobros del usuario, más recientes primero. DAL: verifica la sesión y que el
 * `uid` pedido sea el de la sesión. Ordena en Firestore (índice compuesto
 * `charges (ownerUid ASC, creadoEn DESC)`) para que el límite deje los más recientes.
 */
export async function listarCobros(uid: string): Promise<CobroListado[]> {
  const sesion = await requerirSesion("/cobros");
  if (sesion.uid !== uid) throw new Error("No autorizado");
  const snap = await firestoreAdmin().collection(COLLECTIONS.charges).where("ownerUid", "==", uid).orderBy("creadoEn", "desc").limit(MAX_LISTADO).get();
  const filas: CobroListado[] = [];
  for (const doc of snap.docs) {
    const r = ChargeSchema.safeParse(doc.data());
    if (!r.success) continue; // Documento corrupto: no se muestra (y no se loguea su contenido).
    const c = r.data;
    filas.push({
      id: c.id,
      referencia: c.referencia,
      asunto: c.asunto,
      monto: c.monto,
      estado: c.estado,
      provider: c.provider,
      ...(c.url ? { url: c.url } : {}),
      creadoEn: c.creadoEn,
      reconsultaPendiente: c.reconsultaPendiente === true,
    });
  }
  return filas.sort((a, b) => b.creadoEn - a.creadoEn);
}

function aCobroParaConciliar(datos: unknown): CobroParaConciliar | null {
  const r = ChargeSchema.safeParse(datos);
  if (!r.success) return null;
  const c = r.data;
  return {
    id: c.id,
    ownerUid: c.ownerUid,
    referencia: c.referencia,
    monto: c.monto,
    provider: c.provider,
    providerId: c.providerId,
    estado: c.estado,
    ultimaConsultaEn: c.ultimaConsultaEn,
    ultimoMotivo: c.ultimoMotivo,
    reconsultaPendiente: c.reconsultaPendiente === true,
    ...(c.ultimoIntentoEn !== undefined ? { ultimoIntentoEn: c.ultimoIntentoEn } : {}),
  };
}

/** Lee un cobro por id y verifica que sea del usuario (para la acción de demo). */
export async function leerCobroPropio(uid: string, id: string): Promise<(CobroParaConciliar & { provider: Charge["provider"] }) | null> {
  if (!ID_COBRO.test(id)) return null;
  const snap = await firestoreAdmin().collection(COLLECTIONS.charges).doc(id).get();
  if (!snap.exists) return null;
  const r = ChargeSchema.safeParse(snap.data());
  if (!r.success || r.data.ownerUid !== uid) return null;
  const cobro = aCobroParaConciliar(snap.data());
  return cobro ? { ...cobro, provider: r.data.provider } : null;
}

/**
 * Reserva un cupo de `crearCobro` en `rateLimits/{uid}` (máximo 20 por hora) en
 * una transacción. Se llama ANTES de crear el cobro en Payku, para que un
 * usuario sobre el límite nunca genere cobros en el proveedor. Escribe con
 * merge: el doc comparte otros contadores (siiSync, rcvUpload).
 */
export async function reservarCupoCobro(uid: string): Promise<boolean> {
  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.rateLimits).doc(uid);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const { permitido, ventana } = evaluarLimiteCobros(snap.get("crearCobro"), Date.now());
    if (permitido) tx.set(ref, { crearCobro: ventana }, { merge: true });
    return permitido;
  });
}

/**
 * Dependencias de conciliación con Firestore (Admin SDK). El cobro se lee por
 * id (`c` autenticado del webhook, o el de la demo); la reserva de consulta y
 * la aplicación son transacciones; el cambio va junto a su auditoría.
 */
export function depsConciliacionFirestore(proveedor: PaymentProvider, actor: AuditEvent["actor"]): DepsConciliacion {
  const db = firestoreAdmin();
  const cobros = db.collection(COLLECTIONS.charges);

  return {
    proveedor: proveedor.nombre,
    async reservarConsulta(cobroId, ahora, enfriamientoMs) {
      if (!ID_COBRO.test(cobroId)) return { resultado: "sin_cobro" };
      const ref = cobros.doc(cobroId);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const cobro = snap.exists ? aCobroParaConciliar(snap.data()) : null;
        const resultado = evaluarReserva(cobro, ahora, proveedor.nombre, enfriamientoMs);
        if (resultado === "enfriamiento" && cobro && ESTADOS_EN_CURSO.has(cobro.estado) && !cobro.reconsultaPendiente) {
          // No se pierde la notificación: el usuario la puede disparar con "Actualizar estado".
          tx.update(ref, { reconsultaPendiente: true });
        }
        if (resultado !== "ok" || !cobro) return { resultado };
        tx.update(ref, { ultimoIntentoEn: ahora });
        return { resultado, cobro: { ...cobro, ultimoIntentoEn: ahora } };
      });
    },
    consultar: (providerId) => proveedor.consultarCobro(providerId),
    async aplicar(cobroId, decidir) {
      const ref = cobros.doc(cobroId);
      return db.runTransaction(async (tx): Promise<DecisionAplicable> => {
        const snap = await tx.get(ref);
        const actual = snap.exists ? aCobroParaConciliar(snap.data()) : null;
        if (!actual) return { cambios: null, auditoria: null };
        const cabeza = await leerCabeza(tx, actual.ownerUid);
        const decision = decidir(actual);
        const consulta =
          decision.consultaExitosaEn !== undefined ? { ultimaConsultaEn: decision.consultaExitosaEn, reconsultaPendiente: false } : {};
        if (decision.cambios || decision.ultimoMotivo !== undefined || decision.consultaExitosaEn !== undefined) {
          tx.update(ref, {
            ...(decision.cambios ?? {}),
            ...(decision.ultimoMotivo !== undefined ? { ultimoMotivo: decision.ultimoMotivo } : {}),
            ...consulta,
            actualizadoEn: Date.now(),
          });
        }
        if (decision.auditoria) {
          registrarEnTransaccion(
            tx,
            {
              ownerUid: actual.ownerUid,
              actor,
              accion: decision.auditoria.accion,
              recurso: { coleccion: COLLECTIONS.charges, id: actual.id },
              resultado: decision.auditoria.resultado,
              motivo: decision.auditoria.motivo,
            },
            cabeza,
          );
        }
        return decision;
      });
    },
    ahora: () => Date.now(),
    // Posible pago doble (T-44c): alerta visible para quien cobra; el reembolso solo se propone.
    async alertarPagoDoble(cobro) {
      await registrarAlertaPagoDoble({ ownerUid: cobro.ownerUid, recursoId: cobro.id, monto: cobro.monto, origen: "payin" });
    },
  };
}
