"use server";

/**
 * Server Actions de mandatos (§6.0, T-10c). La pyme firma qué puede PREPARAR
 * kuadrAI (nunca ejecutar): aceptar cobros de un freelancer con quien tiene un
 * acuerdo, con máximo por pago, total, vigencia y propósito.
 *
 * Cada acción:
 * 1. llama `requerirSesion()` y valida la entrada con Zod;
 * 2. escribe con el Admin SDK en UNA transacción junto a su evento de
 *    auditoría (`mandato.crear`, `mandato.revocar`), con motivo sin PII
 *    (solo códigos y conteos: ni nombres, ni montos, ni propósito);
 * 3. respeta la retención interna (contrato de alertas/consultas.ts): con una
 *    retención activa, el mandato nuevo nace `suspendido` y su id se agrega a
 *    TODAS las alertas con retención activa (tope 100; si no cabe, se rechaza).
 */
import "server-only";
import type { Transaction } from "firebase-admin/firestore";
import { refresh } from "next/cache";
import { AgreementSchema, AlertSchema, COLLECTIONS, EstadoPayoutSchema, MandateSchema, PreparedPaymentSchema, type Alert, type Mandate, type PreparedPayment } from "@kuadrai/shared";
import { requerirSesion } from "@/lib/auth/session";
import { leerCabeza, registrarEnTransaccion, type EntradaAuditoria } from "@/lib/audit/registrar";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { consultaRetencionesActivas, hayRetencionActivaEnTransaccion } from "@/lib/data/alertas/consultas";
import { evaluarLimite, mensajeEspera, type ReglaLimite } from "@/lib/data/documentos/limite";
import { hoySantiago, sumarDias } from "@/lib/data/finanzas-abiertas/vigencia";
import { firmarMandatoDeSesion } from "./firma";
import {
  EntradaCrearMandatoSchema,
  EntradaRevocarMandatoSchema,
  MAX_MANDATOS_ACTIVOS,
  MAX_MANDATOS_POR_ALERTA,
  nombreCorto,
  RUTA_MANDATOS,
  textoLegibleMandato,
  VIGENCIA_MAXIMA_DIAS,
  type EstadoAccionMandato,
} from "./esquemas";

/** 10 mandatos nuevos por hora (`rateLimits/{uid}.crearMandato`). */
const LIMITE_CREAR: ReglaLimite = { max: 10, ventanaMs: 3_600_000 };
/** 30 revocaciones por hora (`rateLimits/{uid}.revocarMandato`). */
const LIMITE_REVOCAR: ReglaLimite = { max: 30, ventanaMs: 3_600_000 };
const LIMITE_LECTURA = 200;
const MOTIVO_REVOCADO = "Revocaste el mandato que cubría este pago.";

const mandatos = () => firestoreAdmin().collection(COLLECTIONS.mandates);
const alertas = () => firestoreAdmin().collection(COLLECTIONS.alerts);

class Rechazo extends Error {
  constructor(
    readonly mensaje: string,
    readonly porCampo?: Record<string, string>,
  ) {
    super("rechazo");
  }
}

function auditar(tx: Transaction, cabeza: { hash: string; n: number }, entradas: EntradaAuditoria[]): void {
  let actual = cabeza;
  for (const e of entradas) {
    const ev = registrarEnTransaccion(tx, e, actual);
    actual = { hash: ev.hash, n: actual.n + 1 };
  }
}

function erroresPorCampo(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) {
    const campo = String(i.path[0] ?? "general");
    if (!out[campo]) out[campo] = i.message;
  }
  return out;
}

// ---------------------------------------------------------------- Crear

export async function crearMandato(_previo: EstadoAccionMandato, entrada: unknown): Promise<EstadoAccionMandato> {
  const { uid } = await requerirSesion(RUTA_MANDATOS);
  const r = EntradaCrearMandatoSchema.safeParse(entrada);
  if (!r.success) {
    const porCampo = erroresPorCampo(r.error.issues);
    return { estado: "error", mensaje: Object.values(porCampo)[0] ?? "Revisa los campos.", porCampo };
  }
  const e = r.data;
  const ahora = Date.now();
  const hoy = hoySantiago(new Date(ahora));
  if (e.vigenteHasta < hoy) return { estado: "error", mensaje: "La fecha de término no puede ser anterior a hoy.", porCampo: { vigenteHasta: "Elige hoy o una fecha futura." } };
  if (e.vigenteHasta > sumarDias(hoy, VIGENCIA_MAXIMA_DIAS)) {
    return { estado: "error", mensaje: "Un mandato puede durar como máximo un año.", porCampo: { vigenteHasta: "Elige una fecha dentro de un año." } };
  }

  const db = firestoreAdmin();
  try {
    const mensaje = await db.runTransaction(async (tx): Promise<string> => {
      // ---- Lecturas (todas antes de escribir).
      const limiteRef = db.collection(COLLECTIONS.rateLimits).doc(uid);
      const limite = evaluarLimite((await tx.get(limiteRef)).get("crearMandato"), ahora, LIMITE_CREAR);
      if (!limite.permitido) throw new Rechazo(mensajeEspera(limite.reintentarEnMs));

      // La contraparte debe ser freelancer de un acuerdo activo donde la sesión es el cliente.
      const acuerdos = await tx.get(db.collection(COLLECTIONS.agreements).where("clienteUid", "==", uid).limit(LIMITE_LECTURA));
      const tieneAcuerdo = acuerdos.docs.some((d) => {
        const a = AgreementSchema.safeParse({ ...d.data(), id: d.id });
        return a.success && a.data.clienteUid === uid && a.data.freelancerUid === e.contraparteUid && a.data.estado === "activo";
      });
      if (!tieneAcuerdo || e.contraparteUid === uid) {
        throw new Rechazo("Solo puedes autorizar pagos a personas con un acuerdo activo contigo.", { contraparteUid: "Elige a una persona de la lista." });
      }
      const perfil = await tx.get(db.collection(COLLECTIONS.users).doc(e.contraparteUid));
      const nombre = nombreCorto(typeof perfil.get("nombreVisible") === "string" ? (perfil.get("nombreVisible") as string) : undefined);

      const propios = await tx.get(mandatos().where("ownerUid", "==", uid).limit(LIMITE_LECTURA));
      const activos = propios.docs.filter((d) => d.get("estado") === "vigente" || d.get("estado") === "suspendido").length;
      if (activos >= MAX_MANDATOS_ACTIVOS) throw new Rechazo("Tienes demasiados mandatos activos. Revoca los que ya no uses.");

      // Contrato de retención interna: consultar dentro de la transacción.
      const retencion = await hayRetencionActivaEnTransaccion(tx, uid);
      const alertasActivas: Alert[] = [];
      if (retencion) {
        const snap = await tx.get(consultaRetencionesActivas(uid));
        for (const d of snap.docs) {
          if (d.get("ownerUid") !== uid) continue;
          const a = AlertSchema.safeParse({ ...d.data(), id: d.id });
          // Una alerta activa ilegible: falla cerrado.
          if (!a.success) throw new Rechazo("No pudimos crear el mandato porque tienes una alerta pendiente. Respóndela en Alertas.");
          if (a.data.retencion.mandatosSuspendidos.length >= MAX_MANDATOS_POR_ALERTA) {
            throw new Rechazo("No pudimos crear el mandato porque tienes una alerta pendiente con muchos mandatos en pausa. Respóndela en Alertas.");
          }
          alertasActivas.push(a.data);
        }
        if (alertasActivas.length === 0) throw new Rechazo("No pudimos crear el mandato porque tienes una alerta pendiente. Respóndela en Alertas.");
      }
      const cabeza = await leerCabeza(tx, uid);

      // ---- Construcción y firma.
      const ref = mandatos().doc();
      const estado: Mandate["estado"] = retencion ? "suspendido" : "vigente";
      const sinFirma = {
        id: ref.id,
        ownerUid: uid,
        creadoEn: ahora,
        actualizadoEn: ahora,
        operaciones: ["aceptar_cobro"] as Mandate["operaciones"],
        contraparteIds: [e.contraparteUid],
        maxPorOperacion: e.maxPorOperacion,
        maxTotal: e.maxTotal,
        usadoTotal: 0,
        vigenteHasta: e.vigenteHasta,
        proposito: e.proposito,
        estado,
        textoLegible: textoLegibleMandato({ nombre, maxPorOperacion: e.maxPorOperacion, maxTotal: e.maxTotal, proposito: e.proposito, vigenteHasta: e.vigenteHasta }),
      };
      const mandato: Mandate = MandateSchema.parse({ ...sinFirma, firma: firmarMandatoDeSesion(uid, sinFirma, ahora) });

      // ---- Escrituras.
      tx.set(limiteRef, { crearMandato: limite.siguiente }, { merge: true });
      tx.create(ref, mandato);
      for (const a of alertasActivas) {
        tx.set(
          alertas().doc(a.id),
          AlertSchema.parse({ ...a, actualizadoEn: ahora, retencion: { ...a.retencion, mandatosSuspendidos: [...a.retencion.mandatosSuspendidos, ref.id] } } satisfies Alert),
        );
      }
      auditar(tx, cabeza, [
        {
          ownerUid: uid,
          actor: { tipo: "usuario", id: uid },
          accion: "mandato.crear",
          recurso: { coleccion: COLLECTIONS.mandates, id: ref.id },
          resultado: "ok",
          motivo: `operaciones=aceptar_cobro;contrapartes=1;estado=${estado}` + (retencion ? `;retencion_activa=1;alertas=${alertasActivas.length}` : ""),
          mandateId: ref.id,
        },
      ]);
      return retencion
        ? "Firmamos tu mandato, pero queda en pausa hasta que respondas tu alerta de riesgo en Alertas."
        : "Listo, firmamos tu mandato. kuadrAI solo preparará pagos dentro de lo que autorizaste; tú pagas cada uno.";
    });
    refresh();
    return { estado: "ok", mensaje };
  } catch (err) {
    if (err instanceof Rechazo) return { estado: "error", mensaje: err.mensaje, ...(err.porCampo ? { porCampo: err.porCampo } : {}) };
    throw err;
  }
}

// ---------------------------------------------------------------- Revocar

/**
 * ¿El pago preparado tiene un pago con wallet en curso o hecho? Solo cuenta un
 * `payouts/{ppId}` LEGIBLE, del MISMO dueño y en un estado distinto de `fallido`.
 * T-44e: un payout ilegible o de otro `ownerUid` no excluye el pago del bloqueo
 * (al revocar, lo seguro es bloquear).
 */
function payoutActivo(snap: { exists: boolean; get(campo: string): unknown }, uid: string): boolean {
  if (!snap.exists || snap.get("ownerUid") !== uid) return false;
  const estado = EstadoPayoutSchema.safeParse(snap.get("estado"));
  return estado.success && estado.data !== "fallido";
}

export async function revocarMandato(entrada: unknown): Promise<EstadoAccionMandato> {
  const { uid } = await requerirSesion(RUTA_MANDATOS);
  const r = EntradaRevocarMandatoSchema.safeParse(entrada);
  const NO_ENCONTRADO: EstadoAccionMandato = { estado: "error", mensaje: "No encontramos ese mandato." };
  if (!r.success) return NO_ENCONTRADO;
  const { mandatoId } = r.data;
  const db = firestoreAdmin();

  const resultado = await db.runTransaction(async (tx): Promise<EstadoAccionMandato> => {
    const limiteRef = db.collection(COLLECTIONS.rateLimits).doc(uid);
    const limite = evaluarLimite((await tx.get(limiteRef)).get("revocarMandato"), Date.now(), LIMITE_REVOCAR);
    if (!limite.permitido) return { estado: "error", mensaje: mensajeEspera(limite.reintentarEnMs) };
    const snap = await tx.get(mandatos().doc(mandatoId));
    // Mismo resultado si no existe o es de otra persona (el intento igual consume cupo).
    if (!snap.exists || snap.get("ownerUid") !== uid) {
      tx.set(limiteRef, { revocarMandato: limite.siguiente }, { merge: true });
      return NO_ENCONTRADO;
    }
    const estadoPrevio = String(snap.get("estado"));
    if (estadoPrevio === "revocado") {
      tx.set(limiteRef, { revocarMandato: limite.siguiente }, { merge: true });
      return { estado: "error", mensaje: "Este mandato ya estaba revocado." };
    }

    // Pagos que quedaron "listos" bajo este mandato: se bloquean en la misma transacción.
    const pagosSnap = await tx.get(
      db.collection(COLLECTIONS.preparedPayments).where("ownerUid", "==", uid).where("mandateId", "==", mandatoId).limit(LIMITE_LECTURA),
    );
    const candidatos: PreparedPayment[] = [];
    for (const d of pagosSnap.docs) {
      const p = PreparedPaymentSchema.safeParse({ ...d.data(), id: d.id });
      if (p.success && p.data.ownerUid === uid && p.data.estado === "listo") candidatos.push(p.data);
    }
    // T-44d: un pago "listo" con un pago con wallet en curso NO se bloquea. La plata
    // pudo salir ya y kuadrAI no puede detener un PayOut; bloquearlo haría que su
    // `success` posterior se leyera como pago doble. Ese pago ya no muestra el link
    // ni la wallet (`pagos/consultas.ts`), y si Payku lo rechaza `payouts/estados.ts`
    // lo bloquea. Se audita (`pagosEnPagoWallet=N`) y se avisa en el mensaje.
    const payoutsSnap = candidatos.length > 0 ? await tx.getAll(...candidatos.map((p) => db.collection(COLLECTIONS.payouts).doc(p.id))) : [];
    const enWallet = new Set(payoutsSnap.filter((s) => payoutActivo(s, uid)).map((s) => s.id));
    const listos = candidatos.filter((p) => !enWallet.has(p.id));
    const cabeza = await leerCabeza(tx, uid);

    const ahora = Date.now();
    tx.set(limiteRef, { revocarMandato: limite.siguiente }, { merge: true });
    tx.update(mandatos().doc(mandatoId), { estado: "revocado", actualizadoEn: ahora });
    for (const p of listos) {
      tx.set(
        db.collection(COLLECTIONS.preparedPayments).doc(p.id),
        PreparedPaymentSchema.parse({
          ...p,
          actualizadoEn: ahora,
          estado: "bloqueado",
          verificaciones: { ...p.verificaciones, dentroDeMandato: false },
          motivosBloqueo: [MOTIVO_REVOCADO, ...p.motivosBloqueo.filter((m) => m !== MOTIVO_REVOCADO)],
        } satisfies PreparedPayment),
      );
    }
    auditar(tx, cabeza, [
      {
        ownerUid: uid,
        actor: { tipo: "usuario", id: uid },
        accion: "mandato.revocar",
        recurso: { coleccion: COLLECTIONS.mandates, id: mandatoId },
        resultado: "ok",
        motivo:
          `estadoPrevio=${/^[a-z_]{1,20}$/.test(estadoPrevio) ? estadoPrevio : "desconocido"};pagosBloqueados=${listos.length}` +
          (enWallet.size > 0 ? `;pagosEnPagoWallet=${enWallet.size}` : ""),
        mandateId: mandatoId,
      },
    ]);
    const base =
      listos.length > 0
        ? `Mandato revocado. Bloqueamos ${listos.length === 1 ? "1 pago preparado" : `${listos.length} pagos preparados`} bajo este mandato.`
        : "Mandato revocado. kuadrAI ya no puede preparar pagos con él.";
    const aviso =
      enWallet.size === 0
        ? ""
        : enWallet.size === 1
          ? " Ojo: 1 pago ya se está pagando con wallet y revocar no lo detiene. Revisa su estado en Pagos."
          : ` Ojo: ${enWallet.size} pagos ya se están pagando con wallet y revocar no los detiene. Revisa su estado en Pagos.`;
    return { estado: "ok", mensaje: base + aviso };
  });

  if (resultado.estado === "ok") refresh();
  return resultado;
}
