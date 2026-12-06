import "server-only";
import {
  AlcanceOpenFinanceSchema,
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
import { proveedorAccesoConsumido, proveedorFinanzasAbiertas } from "./proveedor";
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
    base.where("estado", "in", ["autorizado", "pendiente"]).limit(LIMITE_HISTORIAL).get(),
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

/** Alcances que el proveedor sabe entregar. */
const ALCANCES_PROVEEDOR = new Set<string>(AlcanceOpenFinanceSchema.options);

type Acceso =
  | { ok: true; consent: Consent; alcances: string[]; consumido: boolean }
  | { ok: false; motivo: "inexistente" | "expirado" | "revocado" | "alcance" };

/**
 * Autoriza UN acceso a datos bancarios en una transacción: relee y valida el
 * consentimiento (dueño, tipo, vigencia, alcance) y registra
 * `consentimiento.usar`. Si es de un solo uso, lo pasa a `expirado` en la misma
 * transacción: Firestore serializa las transacciones que tocan el documento,
 * así que de dos solicitudes simultáneas solo una lo consume; la otra relee
 * `expirado` al reintentar.
 */
async function autorizarAcceso(uid: string, consentId: string): Promise<Acceso> {
  const ref = coleccion().doc(consentId);
  return firestoreAdmin().runTransaction(async (tx): Promise<Acceso> => {
    const cabeza = await leerCabeza(tx, uid);
    const snap = await tx.get(ref);
    const parsed = ConsentSchema.safeParse(snap.data());
    // Mismo resultado si no existe o es de otra persona: no se revela su existencia.
    if (!snap.exists || !parsed.success || parsed.data.ownerUid !== uid || parsed.data.tipo !== "open_finance") {
      return { ok: false, motivo: "inexistente" };
    }
    const c = parsed.data;
    const estado = estadoEfectivo(c, hoySantiago());
    if (estado === "revocado") return { ok: false, motivo: "revocado" };
    if (estado === "expirado") return { ok: false, motivo: "expirado" };
    if (estado !== "autorizado") return { ok: false, motivo: "inexistente" };
    const alcances = c.datos.filter((a) => ALCANCES_PROVEEDOR.has(a));
    if (alcances.length === 0) return { ok: false, motivo: "alcance" };

    const consumido = esUnUso(c);
    const ahora = Date.now();
    if (consumido) tx.update(ref, { estado: "expirado", actualizadoEn: ahora });
    registrarEnTransaccion(
      tx,
      {
        ownerUid: uid,
        actor: { tipo: "usuario", id: uid },
        accion: "consentimiento.usar",
        recurso: { coleccion: COLLECTIONS.consents, id: consentId },
        resultado: "ok",
        // Solo códigos: qué categorías se leyeron y con qué vigencia.
        motivo: `alcances=${alcances.join(",")};vigencia=${consumido ? "un_uso" : "plazo"}`,
      },
      cabeza,
    );
    return { ok: true, consent: c, alcances, consumido };
  });
}

/**
 * Saldos, últimos movimientos y titular (mock) de un consentimiento vigente.
 * Cada llamada es UN acceso auditado (`consentimiento.usar`), así que solo se
 * invoca desde la Server Action "Ver mis datos", nunca durante el render.
 * Un consentimiento de un solo uso se consume ANTES de pedir datos y solo
 * quien lo consumió los recibe.
 */
export async function obtenerResumenCuentas(uid: string, consentId: string): Promise<ResumenCuentas> {
  await exigirDueno(uid);
  const id = ConsentIdSchema.safeParse(consentId);
  if (!id.success) return { ok: false, motivo: "inexistente" };

  const acceso = await autorizarAcceso(uid, id.data);
  if (!acceso.ok) return acceso;

  const hoy = hoySantiago();
  const desde = sumarDias(hoy, -DIAS_MOVIMIENTOS);
  const alcances = new Set(acceso.alcances);
  // Un solo uso: en Firestore ya está expirado; se usa lo validado en la transacción.
  // Con plazo: el proveedor relee Firestore y corta si lo revocaron entre medio.
  const proveedor = acceso.consumido
    ? proveedorAccesoConsumido(id.data, { estado: "autorizado", vigenteHasta: acceso.consent.vigenteHasta, alcances: acceso.alcances })
    : proveedorFinanzasAbiertas(uid);
  try {
    const [saldos, movimientos, titular] = await Promise.all([
      alcances.has("saldos") ? proveedor.obtenerSaldos(id.data) : null,
      alcances.has("transacciones") ? proveedor.obtenerMovimientos(id.data, desde, hoy) : null,
      alcances.has("titular") ? proveedor.obtenerTitular(id.data) : null,
    ]);
    return {
      ok: true,
      saldos,
      movimientos: movimientos ? [...movimientos].sort((a, b) => b.fecha.localeCompare(a.fecha)) : null,
      titular,
      desde,
      hasta: hoy,
      consumido: acceso.consumido,
    };
  } catch (e) {
    if (e instanceof ConsentimientoInvalidoError) return { ok: false, motivo: e.codigo };
    throw e;
  }
}
