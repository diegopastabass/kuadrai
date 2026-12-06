"use server";

/**
 * Server Actions de pagos preparados (T-10c). kuadrAI prepara y verifica; la
 * pyme paga en el checkout de Payku del freelancer. No hay acción que pague,
 * transfiera ni marque "pagado por mí".
 */
import "server-only";
import { refresh } from "next/cache";
import { z } from "zod";
import { COLLECTIONS } from "@kuadrai/shared";
import { requerirSesion } from "@/lib/auth/session";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { evaluarLimite, mensajeEspera, type ReglaLimite } from "@/lib/data/documentos/limite";
import { ID_COBRO_PAGO, listarCobrosDePagosListos, listarCobrosRecibidos, prepararPagoDeCobro, RUTA_PAGOS } from "./preparar";

export type ResultadoPagos = { ok: true; mensaje: string } | { ok: false; mensaje: string };

/** "Revisar cobros recibidos": 1 cada 10 s por persona. */
const LIMITE_REVISAR: ReglaLimite = { max: 1, ventanaMs: 10_000 };
/** "Revisar de nuevo" de un pago: 20 por minuto. */
const LIMITE_REVISAR_UNO: ReglaLimite = { max: 20, ventanaMs: 60_000 };

/** Entrada de "Revisar de nuevo": solo `chargeId` (strict). */
const EntradaRevisarPagoSchema = z.object({ chargeId: z.string().regex(ID_COBRO_PAGO) }).strict();

async function consumirCupo(uid: string, campo: "prepararPagos" | "prepararPago", regla: ReglaLimite): Promise<number> {
  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.rateLimits).doc(uid);
  return db.runTransaction(async (tx) => {
    const r = evaluarLimite((await tx.get(ref)).get(campo), Date.now(), regla);
    if (!r.permitido) return r.reintentarEnMs;
    tx.set(ref, { [campo]: r.siguiente }, { merge: true });
    return 0;
  });
}

/** Prepara o actualiza los cobros recibidos por la pyme de la sesión (y cancela los listos cuyo cobro se anuló). */
export async function prepararPagos(): Promise<ResultadoPagos> {
  const sesion = await requerirSesion(RUTA_PAGOS);
  const espera = await consumirCupo(sesion.uid, "prepararPagos", LIMITE_REVISAR);
  if (espera > 0) return { ok: false, mensaje: mensajeEspera(espera) };

  const cobros = await listarCobrosRecibidos(sesion);
  const recibidos = new Set(cobros.map((c) => c.chargeId));
  const listosSinCobro = (await listarCobrosDePagosListos(sesion)).filter((id) => !recibidos.has(id));
  let listos = 0;
  let bloqueados = 0;
  let cambios = 0;
  for (const c of cobros) {
    const r = await prepararPagoDeCobro(sesion, c.chargeId);
    if (r.resultado === "preparado" || r.resultado === "sin_cambios") {
      if (r.estado === "listo") listos++;
      else bloqueados++;
      if (r.resultado === "preparado") cambios++;
    }
  }
  for (const id of listosSinCobro) {
    const r = await prepararPagoDeCobro(sesion, id);
    if (r.resultado === "cancelado" || r.resultado === "pagado") cambios++;
  }
  if (cambios > 0) refresh();
  if (cobros.length === 0) return { ok: true, mensaje: "No tienes cobros de tus prestadores esperando pago." };
  const partes = [listos === 1 ? "1 listo para pagar" : `${listos} listos para pagar`, bloqueados === 1 ? "1 bloqueado" : `${bloqueados} bloqueados`];
  return { ok: true, mensaje: `Revisamos ${cobros.length === 1 ? "1 cobro" : `${cobros.length} cobros`}: ${partes.join(" y ")}.` };
}

/** "Revisar de nuevo" un cobro (form action con `chargeId`). */
export async function revisarPago(formData: FormData): Promise<void> {
  const sesion = await requerirSesion(RUTA_PAGOS);
  // React agrega campos `$ACTION_*` en formularios sin JS: no son entrada del usuario.
  const campos = Object.fromEntries([...formData.entries()].filter(([k]) => !k.startsWith("$ACTION")));
  const r = EntradaRevisarPagoSchema.safeParse(campos);
  if (!r.success) return;
  if ((await consumirCupo(sesion.uid, "prepararPago", LIMITE_REVISAR_UNO)) > 0) return;
  const resultado = await prepararPagoDeCobro(sesion, r.data.chargeId);
  if (resultado.resultado === "preparado" || resultado.resultado === "cancelado" || resultado.resultado === "pagado") refresh();
}
