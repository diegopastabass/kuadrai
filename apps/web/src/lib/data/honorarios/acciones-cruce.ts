"use server";

/**
 * "Cruzar boleta" (freelancer, §6.3, T-19): cruza una BHE/BTE con lo que el
 * cliente confirmó y guarda `receipts.cruce` con las diferencias exactas.
 *
 * - `requerirSesion()` y rol freelancer; entrada con Zod estricto.
 * - UNA transacción: lee la boleta (propia), su acuerdo o, si no tiene, los
 *   acuerdos del usuario para vincularla SOLO si es inequívoco; lee los
 *   registros del acuerdo, corre el cruce puro y escribe `cruce` (y
 *   `agreementId` si se vinculó) junto al evento `boleta.cruzar`.
 * - Boleta sin período: cubre lo confirmado después de la boleta previa del mismo
 *   acuerdo (`ultimaEmisionPrevia`); si hay otra el mismo día, queda "por revisar".
 * - Límite de 60 cruces por hora en `rateLimits/{uid}.cruzarBoleta` (merge).
 * - Motivo de auditoría sin PII: estado, número de diferencias y si se vinculó.
 *
 * La vista de la pyme todavía no existe: cuando exista, reutiliza este cruce.
 */
import "server-only";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AgreementSchema, COLLECTIONS, ReceiptSchema, ServiceEntrySchema, type Agreement, type Receipt } from "@kuadrai/shared";
import { leerCabeza, registrarAuditoria, registrarEnTransaccion } from "../../audit/registrar";
import { requerirSesion } from "../../auth/session";
import { firestoreAdmin } from "../../firebase/admin";
import { evaluarLimite, mensajeEspera } from "../documentos/limite";
import { acuerdoInequivoco, cruzarBoleta, LIMITE_CRUZAR, paraGuardar, ultimaEmisionPrevia } from "./cruce";
import type { EstadoAccion } from "./esquemas";
import { calcularMontoRegistro } from "./reglas";

const ACCION = "boleta.cruzar";
const CAMPO_LIMITE = "cruzarBoleta";
const EntradaCruzarSchema = z.object({ receiptId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/, "Identificador inválido.") }).strict();
export type EntradaCruzar = z.input<typeof EntradaCruzarSchema>;

class ErrorNegocio extends Error {
  constructor(
    readonly mensajes: string[],
    readonly codigoRechazo?: string,
  ) {
    super("negocio");
  }
}

async function auditarRechazo(uid: string, receiptId: string, codigo: string): Promise<void> {
  try {
    await registrarAuditoria({
      ownerUid: uid,
      actor: { tipo: "usuario", id: uid },
      accion: ACCION,
      recurso: { coleccion: COLLECTIONS.receipts, id: receiptId },
      resultado: "rechazado",
      motivo: `codigo=${codigo}`,
    });
  } catch (e) {
    console.error("[honorarios] auditoría de rechazo falló", e instanceof Error ? e.name : "desconocido");
  }
}

export async function cruzarBoletaAccion(_previo: EstadoAccion, entrada: EntradaCruzar): Promise<EstadoAccion> {
  const sesion = await requerirSesion();
  const uid = sesion.uid;
  const parsed = EntradaCruzarSchema.safeParse(entrada);
  if (!parsed.success) return { estado: "error", errores: ["El formulario trae datos que no corresponden."] };
  const { receiptId } = parsed.data;
  if (!sesion.roles.includes("freelancer")) {
    await auditarRechazo(uid, receiptId, "rol_no_freelancer");
    return { estado: "error", errores: ["Esta acción es para quien presta servicios a honorarios (rol freelancer)."] };
  }
  const db = firestoreAdmin();

  try {
    const refLimite = db.collection(COLLECTIONS.rateLimits).doc(uid);
    const limite = await db.runTransaction(async (tx) => {
      const snap = await tx.get(refLimite);
      const r = evaluarLimite(snap.exists ? snap.get(CAMPO_LIMITE) : undefined, Date.now(), LIMITE_CRUZAR);
      if (r.permitido) tx.set(refLimite, { [CAMPO_LIMITE]: r.siguiente }, { merge: true });
      return r;
    });
    if (!limite.permitido) return { estado: "error", errores: [mensajeEspera(limite.reintentarEnMs)] };
  } catch (err) {
    console.error(`[honorarios] ${ACCION} límite falló`, err instanceof Error ? err.name : "desconocido");
    return { estado: "error", errores: ["No pudimos cruzar la boleta. Inténtalo de nuevo en un momento."] };
  }

  let resumen: { estado: "calza" | "no_calza" | "revisar" | "sin_acuerdo"; n: number; agreementId?: string };
  try {
    resumen = await db.runTransaction(async (tx) => {
      const ref = db.collection(COLLECTIONS.receipts).doc(receiptId);
      const snap = await tx.get(ref);
      const r = snap.exists ? ReceiptSchema.safeParse(snap.data()) : null;
      if (!r?.success || r.data.ownerUid !== uid) throw new ErrorNegocio(["No encontramos esa boleta."], "boleta_no_encontrada");
      const boleta = r.data;

      let acuerdo: Agreement | null = null;
      let vinculada = false;
      let mensajeVinculo: string | null = null;
      if (boleta.agreementId) {
        const agSnap = await tx.get(db.collection(COLLECTIONS.agreements).doc(boleta.agreementId));
        const ag = agSnap.exists ? AgreementSchema.safeParse(agSnap.data()) : null;
        acuerdo = ag?.success && ag.data.ownerUid === uid && ag.data.freelancerUid === uid ? ag.data : null;
      } else {
        const acuerdosSnap = await tx.get(db.collection(COLLECTIONS.agreements).where("ownerUid", "==", uid));
        const acuerdos = acuerdosSnap.docs
          .map((d) => AgreementSchema.safeParse(d.data()))
          .filter((x) => x.success)
          .map((x) => x.data)
          .filter((a) => a.ownerUid === uid && a.freelancerUid === uid);
        const vinculo = acuerdoInequivoco(boleta, acuerdos);
        if (vinculo.tipo === "unico") {
          acuerdo = acuerdos.find((a) => a.id === vinculo.agreementId) ?? null;
          vinculada = acuerdo !== null;
        } else if (vinculo.tipo === "varios") {
          mensajeVinculo = `La boleta podría ser de ${vinculo.n} acuerdos: no la vinculamos sola para no equivocarnos.`;
        }
      }

      const registros = acuerdo
        ? (await tx.get(db.collection(COLLECTIONS.services).where("ownerUid", "==", uid).where("agreementId", "==", acuerdo.id))).docs
            .map((d) => ServiceEntrySchema.safeParse(d.data()))
            .filter((x) => x.success)
            .map((x) => x.data)
            .filter((s) => s.ownerUid === uid)
        : [];
      const otrasBoletas = acuerdo
        ? (await tx.get(db.collection(COLLECTIONS.receipts).where("ownerUid", "==", uid).where("agreementId", "==", acuerdo.id))).docs
            .map((d) => ReceiptSchema.safeParse(d.data()))
            .filter((x) => x.success)
            .map((x) => x.data)
            .filter((x) => x.ownerUid === uid)
        : [];
      const cabeza = await leerCabeza(tx, uid);

      const a = acuerdo;
      const resultado = cruzarBoleta(boleta, a, registros, {
        montoDe: (c) => (a ? calcularMontoRegistro(a, c) : 0),
        ultimaEmisionPrevia: ultimaEmisionPrevia(boleta, otrasBoletas),
      });
      const guardable = paraGuardar(resultado);
      const diferencias = mensajeVinculo && resultado.estado === "sin_acuerdo" ? [mensajeVinculo] : guardable.diferencias;
      const cruce: NonNullable<Receipt["cruce"]> = { estado: guardable.estado, diferencias };
      const ahora = Date.now();
      tx.update(ref, { cruce, ...(vinculada && a ? { agreementId: a.id } : {}), actualizadoEn: ahora });
      registrarEnTransaccion(
        tx,
        {
          ownerUid: uid,
          actor: { tipo: "usuario", id: uid },
          accion: ACCION,
          recurso: { coleccion: COLLECTIONS.receipts, id: receiptId },
          resultado: "ok",
          motivo: `estado=${resultado.estado};diferencias=${diferencias.length};vinculada=${vinculada ? "si" : "no"}${a ? `;agreementId=${a.id}` : ""}`,
        },
        cabeza,
      );
      return { estado: resultado.estado, n: diferencias.length, ...(a ? { agreementId: a.id } : {}) };
    });
  } catch (err) {
    if (err instanceof ErrorNegocio) {
      if (err.codigoRechazo) await auditarRechazo(uid, receiptId, err.codigoRechazo);
      return { estado: "error", errores: err.mensajes };
    }
    console.error(`[honorarios] ${ACCION} falló`, err instanceof Error ? err.name : "desconocido");
    return { estado: "error", errores: ["No pudimos cruzar la boleta. Inténtalo de nuevo en un momento."] };
  }

  if (resumen.agreementId) revalidatePath(`/honorarios/${resumen.agreementId}`);
  revalidatePath("/honorarios");
  const mensaje =
    resumen.estado === "calza"
      ? "La boleta calza con lo confirmado."
      : resumen.estado === "no_calza"
        ? `La boleta no calza: ${resumen.n === 1 ? "hay 1 diferencia" : `hay ${resumen.n} diferencias`}.`
        : resumen.estado === "revisar"
          ? "No podemos afirmar que la boleta calza: revisa los avisos antes de pagar."
          : "La boleta no tiene un acuerdo con qué cruzarla.";
  return { estado: "ok", mensaje, id: receiptId };
}
