"use server";
/**
 * Server Actions de cobros. kuadrAI SOLO crea cobros (PayIn) y consulta su
 * estado: no hay acciones para pagar, transferir ni anular. Cada acción llama
 * `requerirSesion()` (DAL) y escribe con Admin SDK en una transacción junto a su
 * evento de auditoría. El email del pagador se guarda sellado.
 */
import { refresh } from "next/cache";
import { z } from "zod";
import { esProveedorMock } from "@kuadrai/integrations/payku";
import { requerirSesion } from "@/lib/auth/session";
import { registrarAbonoDemo } from "./abono-demo";
import { procesarNotificacionPayku } from "./conciliacion";
import { crearCobroInterno } from "./crear";
import { erroresPorCampo, FormularioCobroSchema, leerFormularioCobro, type CampoFormularioCobro } from "./esquemas";
import { ENFRIAMIENTO_ACTUALIZAR_MS, ID_COBRO } from "./politica";
import { ESTADOS_COBRO_SIMULABLES, obtenerProveedor, proveedorMock } from "./proveedor";
import { cobroEnPagoWallet, depsConciliacionFirestore, leerCobroPropio } from "./repositorio";

export interface ResultadoCrearCobro {
  ok: boolean;
  mensaje?: string;
  errores?: Partial<Record<CampoFormularioCobro, string>>;
  cobro?: { id: string; referencia: string; url: string };
}

/** Estados en los que la demo puede simular el pago (también los usa la página). */
const ESTADOS_SIMULABLES: ReadonlySet<string> = new Set(ESTADOS_COBRO_SIMULABLES);

/** Crea un cobro manual (PayIn) desde el formulario de `/cobros`. El núcleo vive en `crear.ts`. */
export async function crearCobro(formData: FormData): Promise<ResultadoCrearCobro> {
  const { uid } = await requerirSesion("/cobros");
  const datos = FormularioCobroSchema.safeParse(leerFormularioCobro(formData));
  if (!datos.success) {
    return { ok: false, mensaje: "Revisa los datos del cobro.", errores: erroresPorCampo(datos.error) };
  }
  const { monto, asunto, emailPagador } = datos.data;
  const r = await crearCobroInterno(uid, { monto, asunto, emailPagador, origen: { tipo: "manual" } });
  if (!r.ok) return { ok: false, mensaje: r.mensaje };
  refresh();
  return { ok: true, cobro: r.cobro };
}

/** Adaptador para `useActionState` (recibe el estado previo). */
export async function crearCobroDesdeFormulario(_previo: ResultadoCrearCobro | null, formData: FormData): Promise<ResultadoCrearCobro> {
  return crearCobro(formData);
}

/** Entrada de las acciones sobre un cobro existente. */
const AccionCobroSchema = z.strictObject({ cobroId: z.string().regex(ID_COBRO) });

/** Campos del FormData sin los internos de Next (`$ACTION_…`, presentes sin JavaScript). */
function camposDeFormulario(formData: FormData): Record<string, FormDataEntryValue> {
  return Object.fromEntries([...formData.entries()].filter(([k]) => !k.startsWith("$ACTION")));
}

/**
 * SOLO con el proveedor mock y la demo permitida (`mockDePagosPermitido`: emulador,
 * o demo en la nube con `KUADRAI_DEMO=1` y sin `PAYKU_PUBLIC_TOKEN`): simula que el cliente pagó en
 * el checkout y pasa por el MISMO camino de conciliación que el webhook
 * (`procesarNotificacionPayku`: reconsulta + `verificarPago` + transacción),
 * que audita con el motivo `pago_simulado_demo`.
 */
export async function simularPagoDemo(formData: FormData): Promise<void> {
  const { uid } = await requerirSesion("/cobros");
  const mock = proveedorMock();
  if (!mock) return; // Fuera de demo o con Payku real, esta acción no existe.
  const entrada = AccionCobroSchema.safeParse(camposDeFormulario(formData));
  if (!entrada.success) return;
  const cobro = await leerCobroPropio(uid, entrada.data.cobroId);
  // Solo cobros del mock que siguen esperando el pago.
  if (!cobro?.providerId || cobro.provider !== "mock" || !ESTADOS_SIMULABLES.has(cobro.estado)) return;
  // Con un PayOut en curso o hecho, simular el PayIn sería un pago doble (T-44d).
  if (await cobroEnPagoWallet(cobro)) return;

  // El almacén del mock es en memoria: rehidrata cobros del seed o de antes de reiniciar.
  mock.registrarExistente({ providerId: cobro.providerId, referencia: cobro.referencia, monto: cobro.monto });
  try {
    mock.simularPago(cobro.providerId, "success");
  } catch {
    return;
  }
  await procesarNotificacionPayku({ cobroId: cobro.id }, depsConciliacionFirestore(mock, { tipo: "usuario", id: uid }), {
    enfriamientoMs: ENFRIAMIENTO_ACTUALIZAR_MS,
  });
  // Demo: si quedó pagado (verificado por el mismo camino del webhook), el abono
  // aparece en la cartola para que la conciliación lo pueda cuadrar.
  const despues = await leerCobroPropio(uid, cobro.id);
  if (despues?.estado === "pagado") {
    try {
      await registrarAbonoDemo(uid, despues);
    } catch (e) {
      console.error("[cobros] abono demo falló", e instanceof Error ? e.name : "desconocido");
    }
  }
  refresh();
}

/**
 * "Actualizar estado": el dueño pide reconsultar un cobro en curso. Pasa por el
 * MISMO camino de conciliación (reconsulta + `verificarPago` + transacción con
 * auditoría), con enfriamiento propio de 10 s, y limpia `reconsultaPendiente`
 * si la consulta resulta. No paga ni anula nada.
 */
export async function actualizarEstadoCobro(formData: FormData): Promise<void> {
  const { uid } = await requerirSesion("/cobros");
  const entrada = AccionCobroSchema.safeParse(camposDeFormulario(formData));
  if (!entrada.success) return;
  const cobro = await leerCobroPropio(uid, entrada.data.cobroId);
  if (!cobro?.providerId) return;
  let proveedor;
  try {
    proveedor = obtenerProveedor();
  } catch {
    return;
  }
  // Un cobro de otro proveedor que el activo lo descarta evaluarReserva ("sin_cobro").
  // Demo: el almacén del mock es en memoria; rehidrata cobros del seed o de antes de reiniciar
  // (si no, la reconsulta fallaría y auditaría consulta_proveedor_fallida).
  if (esProveedorMock(proveedor) && cobro.provider === "mock") {
    proveedor.registrarExistente({ providerId: cobro.providerId, referencia: cobro.referencia, monto: cobro.monto });
  }
  await procesarNotificacionPayku({ cobroId: cobro.id }, depsConciliacionFirestore(proveedor, { tipo: "usuario", id: uid }), {
    enfriamientoMs: ENFRIAMIENTO_ACTUALIZAR_MS,
  });
  refresh();
}
