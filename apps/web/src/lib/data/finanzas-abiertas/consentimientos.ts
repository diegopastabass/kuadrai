import "server-only";
import {
  COLLECTIONS,
  ConsentimientoInvalidoError,
  ConsentSchema,
  type Consent,
  type MovimientoCuenta,
  type SaldoCuenta,
  type TitularCuenta,
} from "@kuadrai/shared";
import type { QuerySnapshot } from "firebase-admin/firestore";
import { requerirSesion } from "@/lib/auth/session";
import { leerCabeza, registrarEnTransaccion } from "@/lib/audit/registrar";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { ConsentIdSchema } from "./catalogo";
import { proveedorFinanzasAbiertas } from "./proveedor";
import { esUnUso, estadoEfectivo, hoySantiago, sumarDias, type EstadoConsentimiento } from "./vigencia";

/** Consentimiento listo para el panel: con el estado que ve la persona. */
export type ConsentimientoPanel = Consent & { estadoVisible: EstadoConsentimiento };

/** Historial reciente que se muestra (los activos se agregan siempre, sin límite). */
const LIMITE_HISTORIAL = 50;
/** Días de movimientos que se muestran en el resumen. */
const DIAS_MOVIMIENTOS = 30;

const coleccion = () => firestoreAdmin().collection(COLLECTIONS.consents);

async function exigirDueno(uid: string): Promise<void> {
  const sesion = await requerirSesion("/finanzas-abiertas");
  // Frontera DAL: nunca se confía en un uid que no sea el de la sesión.
  if (sesion.uid !== uid) throw new Error("No autorizado");
}

/**
 * Consentimientos de finanzas abiertas del usuario, del más nuevo al más
 * antiguo: los últimos 50 y, aparte y sin límite, todos los activos
 * (autorizado/pendiente), para que siempre se puedan revocar.
 * Índice compuesto: consents (ownerUid ASC, tipo ASC, creadoEn DESC).
 */
export async function listarConsentimientos(uid: string): Promise<ConsentimientoPanel[]> {
  await exigirDueno(uid);
  const base = coleccion().where("ownerUid", "==", uid).where("tipo", "==", "open_finance");
  const [recientes, activos] = await Promise.all([
    base.orderBy("creadoEn", "desc").limit(LIMITE_HISTORIAL).get(),
    base.where("estado", "in", ["autorizado", "pendiente"]).get(),
  ]);
  const porId = new Map<string, Consent>();
  const agregar = (snap: QuerySnapshot) => {
    for (const d of snap.docs) {
      const r = ConsentSchema.safeParse(d.data());
      if (r.success && r.data.ownerUid === uid) porId.set(r.data.id, r.data);
    }
  };
  agregar(recientes);
  agregar(activos);
  const hoy = hoySantiago();
  return [...porId.values()]
    .map((c) => ({ ...c, estadoVisible: estadoEfectivo(c, hoy) }))
    .sort((a, b) => b.creadoEn - a.creadoEn);
}

export type ResumenCuentas =
  | {
      ok: true;
      saldos: SaldoCuenta[] | null;
      movimientos: MovimientoCuenta[] | null;
      titular: TitularCuenta | null;
      desde: string;
      hasta: string;
      /** El consentimiento era de un solo uso y quedó consumido con esta lectura. */
      consumido: boolean;
    }
  | { ok: false; motivo: "inexistente" | "expirado" | "revocado" | "alcance" };

/**
 * Pasa un consentimiento de un solo uso a `expirado` tras su primer acceso
 * exitoso, en transacción con su evento de auditoría. Idempotente: si otro
 * acceso ya lo consumió, no hace nada.
 */
async function consumirUnUso(uid: string, consentId: string): Promise<void> {
  await firestoreAdmin().runTransaction(async (tx) => {
    const cabeza = await leerCabeza(tx, uid);
    const snap = await tx.get(coleccion().doc(consentId));
    const c = ConsentSchema.safeParse(snap.data());
    if (!snap.exists || !c.success || c.data.ownerUid !== uid || c.data.estado !== "autorizado" || !esUnUso(c.data)) return;
    const ahora = Date.now();
    tx.update(snap.ref, { estado: "expirado", actualizadoEn: ahora });
    registrarEnTransaccion(
      tx,
      {
        ownerUid: uid,
        actor: { tipo: "usuario", id: uid },
        accion: "consentimiento.usar",
        recurso: { coleccion: COLLECTIONS.consents, id: consentId },
        resultado: "ok",
        motivo: "vigencia=un_uso;estado=expirado",
      },
      cabeza,
    );
  });
}

/**
 * Saldos y últimos movimientos (mock) de un consentimiento vigente. Verifica
 * en Firestore que el consentimiento es del dueño y está vigente, y solo pide
 * lo que cubren sus alcances. Un consentimiento de un solo uso queda expirado
 * después de la primera lectura exitosa.
 */
export async function obtenerResumenCuentas(uid: string, consentId: string): Promise<ResumenCuentas> {
  await exigirDueno(uid);
  const id = ConsentIdSchema.safeParse(consentId);
  if (!id.success) return { ok: false, motivo: "inexistente" };
  const snap = await coleccion().doc(id.data).get();
  const parsed = ConsentSchema.safeParse(snap.data());
  // Mismo resultado si no existe o es de otra persona: no se revela su existencia.
  if (!snap.exists || !parsed.success || parsed.data.ownerUid !== uid || parsed.data.tipo !== "open_finance") {
    return { ok: false, motivo: "inexistente" };
  }
  const hoy = hoySantiago();
  const estado = estadoEfectivo(parsed.data, hoy);
  if (estado === "revocado") return { ok: false, motivo: "revocado" };
  if (estado === "expirado") return { ok: false, motivo: "expirado" };
  if (estado !== "autorizado") return { ok: false, motivo: "inexistente" };

  const alcances = new Set(parsed.data.datos);
  const desde = sumarDias(hoy, -DIAS_MOVIMIENTOS);
  const proveedor = proveedorFinanzasAbiertas(uid);
  try {
    const [saldos, movimientos, titular] = await Promise.all([
      alcances.has("saldos") ? proveedor.obtenerSaldos(id.data) : null,
      alcances.has("transacciones") ? proveedor.obtenerMovimientos(id.data, desde, hoy) : null,
      alcances.has("titular") ? proveedor.obtenerTitular(id.data) : null,
    ]);
    if (!saldos && !movimientos && !titular) return { ok: false, motivo: "alcance" };
    const consumido = esUnUso(parsed.data);
    if (consumido) await consumirUnUso(uid, id.data);
    return {
      ok: true,
      saldos,
      movimientos: movimientos ? [...movimientos].sort((a, b) => b.fecha.localeCompare(a.fecha)) : null,
      titular,
      desde,
      hasta: hoy,
      consumido,
    };
  } catch (e) {
    if (e instanceof ConsentimientoInvalidoError) return { ok: false, motivo: e.codigo };
    throw e;
  }
}
