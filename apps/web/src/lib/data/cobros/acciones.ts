"use server";
/**
 * Server Actions de cobros. kuadrAI SOLO crea cobros (PayIn) y consulta su
 * estado: no hay acciones para pagar, transferir ni anular. Cada acción llama
 * `requerirSesion()` (DAL) y escribe con Admin SDK en una transacción junto a su
 * evento de auditoría. El email del pagador se guarda sellado.
 */
import { refresh } from "next/cache";
import { z } from "zod";
import { aadPara } from "@kuadrai/crypto";
import { COLLECTIONS, ChargeSchema } from "@kuadrai/shared";
import { leerCabeza, registrarAuditoria, registrarEnTransaccion } from "@/lib/audit/registrar";
import { requerirSesion } from "@/lib/auth/session";
import { obtenerSealer, pepperTokens } from "@/lib/crypto/sealer";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { procesarNotificacionPayku } from "./conciliacion";
import { erroresPorCampo, FormularioCobroSchema, generarReferencia, leerFormularioCobro, urlsDeCobro, type CampoFormularioCobro } from "./esquemas";
import { ENFRIAMIENTO_ACTUALIZAR_MS, firmaNotificacion, ID_COBRO, MAX_COBROS_POR_HORA } from "./politica";
import { ESTADOS_COBRO_SIMULABLES, obtenerProveedor, proveedorMock } from "./proveedor";
import { depsConciliacionFirestore, leerCobroPropio, reservarCupoCobro } from "./repositorio";

export interface ResultadoCrearCobro {
  ok: boolean;
  mensaje?: string;
  errores?: Partial<Record<CampoFormularioCobro, string>>;
  cobro?: { id: string; referencia: string; url: string };
}

const MENSAJE_ERROR_PROVEEDOR = "No pudimos crear el link de cobro. Inténtalo de nuevo en unos minutos.";
const MENSAJE_LIMITE = `Llegaste al máximo de ${MAX_COBROS_POR_HORA} cobros por hora. Inténtalo más tarde.`;
const INTENTOS_REFERENCIA = 3;

class ReferenciaOcupada extends Error {}

/** Estados en los que la demo puede simular el pago (también los usa la página). */
const ESTADOS_SIMULABLES: ReadonlySet<string> = new Set(ESTADOS_COBRO_SIMULABLES);

/** Crea un cobro manual (PayIn) y guarda `charges/{id}` + auditoría `cobro.crear` en una transacción. */
export async function crearCobro(formData: FormData): Promise<ResultadoCrearCobro> {
  const { uid } = await requerirSesion("/cobros");
  const datos = FormularioCobroSchema.safeParse(leerFormularioCobro(formData));
  if (!datos.success) {
    return { ok: false, mensaje: "Revisa los datos del cobro.", errores: erroresPorCampo(datos.error) };
  }
  const { monto, asunto, emailPagador } = datos.data;

  // Proveedor primero: sin token y fuera de demo falla cerrado (configuración).
  let proveedor;
  try {
    proveedor = obtenerProveedor();
  } catch {
    return { ok: false, mensaje: MENSAJE_ERROR_PROVEEDOR };
  }

  // Límite de 20 cobros por hora, reservado ANTES de crear nada en el proveedor.
  if (!(await reservarCupoCobro(uid))) return { ok: false, mensaje: MENSAJE_LIMITE };

  const db = firestoreAdmin();
  const cobros = db.collection(COLLECTIONS.charges);
  const ref = cobros.doc();
  const id = ref.id;

  // Referencia única: se descarta si ya existe antes de crear nada en el proveedor.
  let referencia = "";
  for (let i = 0; i < INTENTOS_REFERENCIA && !referencia; i++) {
    const candidata = generarReferencia();
    const ocupada = await cobros.where("referencia", "==", candidata).limit(1).get();
    if (ocupada.empty) referencia = candidata;
  }
  if (!referencia) return { ok: false, mensaje: MENSAJE_ERROR_PROVEEDOR };

  // Sellar y firmar ANTES de llamar al proveedor: si falta configuración, no queda un cobro huérfano en Payku.
  const pagadorEmailSealed = await obtenerSealer().seal(emailPagador, aadPara(uid, `${COLLECTIONS.charges}/${id}`));
  const urls = urlsDeCobro(process.env.KUADRAI_ORIGEN_APP, { cobroId: id, firma: firmaNotificacion(pepperTokens(), id) });

  let creado: { providerId: string; url: string };
  try {
    creado = await proveedor.crearCobro({ referencia, monto, asunto, emailPagador, ...urls });
  } catch {
    return { ok: false, mensaje: MENSAJE_ERROR_PROVEEDOR };
  }

  const ahora = Date.now();
  const cobro = ChargeSchema.parse({
    id,
    ownerUid: uid,
    creadoEn: ahora,
    actualizadoEn: ahora,
    referencia,
    provider: proveedor.nombre,
    providerId: creado.providerId,
    url: creado.url,
    monto,
    asunto,
    estado: "enviado",
    // El esquema exige `origen.id`: en un cobro manual es el propio cobro.
    origen: { tipo: "manual", id },
    pagadorEmailSealed,
  });

  try {
    await db.runTransaction(async (tx) => {
      const duplicada = await tx.get(cobros.where("referencia", "==", referencia).limit(1));
      if (!duplicada.empty) throw new ReferenciaOcupada();
      const cabeza = await leerCabeza(tx, uid);
      tx.create(ref, cobro);
      registrarEnTransaccion(
        tx,
        {
          ownerUid: uid,
          actor: { tipo: "usuario", id: uid },
          accion: "cobro.crear",
          recurso: { coleccion: COLLECTIONS.charges, id },
          resultado: "ok",
          motivo: `origen_manual_proveedor_${proveedor.nombre}`,
        },
        cabeza,
      );
    });
  } catch {
    // El cobro existe en el proveedor pero no quedó guardado: se deja rastro (sin PII) para revisarlo.
    await registrarAuditoria({
      ownerUid: uid,
      actor: { tipo: "usuario", id: uid },
      accion: "cobro.crear",
      recurso: { coleccion: COLLECTIONS.charges, id },
      resultado: "error",
      motivo: `cobro_huerfano_proveedor:${creado.providerId}`,
    }).catch(() => undefined);
    return { ok: false, mensaje: MENSAJE_ERROR_PROVEEDOR };
  }

  refresh();
  return { ok: true, cobro: { id, referencia, url: creado.url } };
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
 * SOLO con el proveedor mock y la demo permitida (emuladores, o
 * `KUADRAI_PAGOS_DEMO=true` fuera de producción): simula que el cliente pagó en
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
  await procesarNotificacionPayku({ cobroId: cobro.id }, depsConciliacionFirestore(proveedor, { tipo: "usuario", id: uid }), {
    enfriamientoMs: ENFRIAMIENTO_ACTUALIZAR_MS,
  });
  refresh();
}
