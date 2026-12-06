import "server-only";
/**
 * Acceso a la cartola para "Entender mi plata" (T-47). Sin consentimiento
 * vigente de finanzas abiertas NO hay datos (NCG 569, Ley 21.719):
 * - dueño = sesión, tipo `open_finance`, estado efectivo `autorizado`
 *   (vigencia hasta el último día inclusive, hora de Santiago);
 * - alcance `transacciones`;
 * - finalidad "explicar" (limitación de finalidad: un permiso para conciliar
 *   no sirve para explicar gastos).
 *
 * Cada lectura es UN uso auditado (`consentimiento.usar`, solo códigos), en
 * una transacción que relee el consentimiento; uno de un solo uso se consume
 * ahí mismo. Sin `consentId`, se elige el permiso con plazo más vigente (nunca
 * se consume uno de un solo uso sin que la persona lo pida).
 */
import { COLLECTIONS, ConsentSchema, type Consent } from "@kuadrai/shared";
import type { MockOpenFinanceAdapter } from "@kuadrai/integrations/open-finance";
import { leerCabeza, registrarEnTransaccion } from "@/lib/audit/registrar";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { ConsentIdSchema, FINALIDADES } from "@/lib/data/finanzas-abiertas/catalogo";
import { proveedorAccesoConsumido, proveedorFinanzasAbiertas } from "@/lib/data/finanzas-abiertas/proveedor";
import { esUnUso, estadoEfectivo, hoySantiago } from "@/lib/data/finanzas-abiertas/vigencia";
import type { MotivoSinConsentimiento } from "./tipos";

export type UsoEntender = "gastos" | "cartola";

export type AccesoCartola =
  | {
      ok: true;
      consentId: string;
      institucion: string;
      vigenteHasta: string;
      consumido: boolean;
      /** Incluye "saldos": se pueden calcular saldo inicial y final. */
      conSaldos: boolean;
      proveedor: MockOpenFinanceAdapter;
    }
  | { ok: false; motivo: MotivoSinConsentimiento };

/** Historial de consentimientos que se revisa para elegir uno. */
const LIMITE_CONSENTIMIENTOS = 50;

type Evaluacion = { ok: true } | { ok: false; motivo: MotivoSinConsentimiento };

/** ¿Este consentimiento permite leer movimientos para explicar? Puro (salvo `hoy`). */
export function evaluarConsentimiento(c: Consent, uid: string, hoy: string): Evaluacion {
  if (c.ownerUid !== uid || c.tipo !== "open_finance") return { ok: false, motivo: "inexistente" };
  const estado = estadoEfectivo(c, hoy);
  if (estado === "revocado") return { ok: false, motivo: "revocado" };
  if (estado === "expirado") return { ok: false, motivo: "expirado" };
  if (estado !== "autorizado") return { ok: false, motivo: "inexistente" };
  if (!c.datos.includes("transacciones")) return { ok: false, motivo: "alcance" };
  if (c.finalidad !== FINALIDADES.explicar) return { ok: false, motivo: "finalidad" };
  return { ok: true };
}

/** Orden de "qué tan cerca estuvo" un consentimiento: sirve para dar el motivo más útil. */
const PRIORIDAD_MOTIVO: Record<MotivoSinConsentimiento, number> = { finalidad: 5, alcance: 4, expirado: 3, revocado: 2, inexistente: 1 };

/** Elige el consentimiento con plazo más vigente; si no hay, el motivo más útil. */
async function elegirConsentimiento(uid: string, hoy: string): Promise<{ ok: true; id: string } | { ok: false; motivo: MotivoSinConsentimiento }> {
  const snap = await firestoreAdmin()
    .collection(COLLECTIONS.consents)
    .where("ownerUid", "==", uid)
    .where("tipo", "==", "open_finance")
    .orderBy("creadoEn", "desc")
    .limit(LIMITE_CONSENTIMIENTOS)
    .get();
  let mejor: Consent | null = null;
  let motivo: MotivoSinConsentimiento = "inexistente";
  for (const d of snap.docs) {
    const r = ConsentSchema.safeParse(d.data());
    if (!r.success || r.data.ownerUid !== uid) continue;
    const ev = evaluarConsentimiento(r.data, uid, hoy);
    if (ev.ok) {
      // Uno de un solo uso solo se usa si la persona lo pide con su id: nunca se consume solo.
      if (!esUnUso(r.data) && (!mejor || r.data.vigenteHasta > mejor.vigenteHasta)) mejor = r.data;
    } else if (PRIORIDAD_MOTIVO[ev.motivo] > PRIORIDAD_MOTIVO[motivo]) {
      motivo = ev.motivo;
    }
  }
  return mejor ? { ok: true, id: mejor.id } : { ok: false, motivo };
}

/**
 * Autoriza UNA lectura de la cartola y devuelve el proveedor listo para usar.
 * @param consentId opcional: si viene, se usa ese (y si es de un solo uso, se consume).
 */
export async function autorizarLecturaCartola(uid: string, uso: UsoEntender, consentId?: string): Promise<AccesoCartola> {
  const hoy = hoySantiago();
  let id: string;
  if (consentId !== undefined) {
    const r = ConsentIdSchema.safeParse(consentId);
    if (!r.success) return { ok: false, motivo: "inexistente" };
    id = r.data;
  } else {
    const elegido = await elegirConsentimiento(uid, hoy);
    if (!elegido.ok) return elegido;
    id = elegido.id;
  }

  const ref = firestoreAdmin().collection(COLLECTIONS.consents).doc(id);
  type Tx = { ok: true; c: Consent; consumido: boolean } | { ok: false; motivo: MotivoSinConsentimiento };
  const r = await firestoreAdmin().runTransaction(async (tx): Promise<Tx> => {
    const cabeza = await leerCabeza(tx, uid);
    const snap = await tx.get(ref);
    const parsed = ConsentSchema.safeParse(snap.data());
    // Igual si no existe o es de otra persona: no se revela su existencia.
    if (!snap.exists || !parsed.success) return { ok: false, motivo: "inexistente" };
    const c = parsed.data;
    const ev = evaluarConsentimiento(c, uid, hoySantiago());
    if (!ev.ok) return ev;
    const consumido = esUnUso(c);
    const ahora = Date.now();
    if (consumido) tx.update(ref, { estado: "expirado", actualizadoEn: ahora });
    const alcances = c.datos.filter((a) => a === "transacciones" || a === "saldos").sort();
    registrarEnTransaccion(
      tx,
      {
        ownerUid: uid,
        actor: { tipo: "usuario", id: uid },
        accion: "consentimiento.usar",
        recurso: { coleccion: COLLECTIONS.consents, id },
        resultado: "ok",
        // Solo códigos: qué se leyó, con qué vigencia y para qué.
        motivo: `alcances=${alcances.join(",")};vigencia=${consumido ? "un_uso" : "plazo"};uso=entender_${uso}`,
      },
      cabeza,
    );
    return { ok: true, c, consumido };
  });
  if (!r.ok) return r;

  const conSaldos = r.c.datos.includes("saldos");
  const proveedor = r.consumido
    ? proveedorAccesoConsumido(id, { estado: "autorizado", vigenteHasta: r.c.vigenteHasta, alcances: r.c.datos.filter((a) => a === "transacciones" || a === "saldos") })
    : proveedorFinanzasAbiertas(uid);
  return { ok: true, consentId: id, institucion: r.c.institucion, vigenteHasta: r.c.vigenteHasta, consumido: r.consumido, conSaldos, proveedor };
}
