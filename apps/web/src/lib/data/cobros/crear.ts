import "server-only";
/**
 * Núcleo de creación de cobros (PayIn), compartido por el formulario de
 * `/cobros` y por otros flujos del servidor (venta por chat, fiado, prefacturas).
 * NO es una Server Action: quien lo llama ya verificó la sesión (DAL) y validó
 * la entrada. Hace, en orden: proveedor, sellado del email y firma de
 * `urlnotify` (sin consumir cupo), cupo de 20 por hora, referencia única,
 * `crearCobro` en el proveedor y `charges/{id}` + auditoría `cobro.crear` en una
 * transacción. kuadrAI solo crea cobros: no hay pagos, transferencias ni anulaciones.
 */
import { aadPara } from "@kuadrai/crypto";
import { COLLECTIONS, ChargeSchema, type Charge, type SealedBox } from "@kuadrai/shared";
import { leerCabeza, registrarAuditoria, registrarEnTransaccion } from "@/lib/audit/registrar";
import { obtenerSealer, pepperTokens } from "@/lib/crypto/sealer";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { enPlataforma } from "@/lib/firebase/entorno";
import { generarReferencia, urlsDeCobro } from "./esquemas";
import { firmaNotificacion, MAX_COBROS_POR_HORA, MONTO_MAXIMO_COBRO_CLP } from "./politica";
import { obtenerProveedor } from "./proveedor";
import { reservarCupoCobro } from "./repositorio";

export const MENSAJE_ERROR_PROVEEDOR = "No pudimos crear el link de cobro. Inténtalo de nuevo en unos minutos.";
export const MENSAJE_CONFIGURACION = "Los cobros no están disponibles por ahora (configuración pendiente). Inténtalo más tarde.";
export const MENSAJE_LIMITE = `Llegaste al máximo de ${MAX_COBROS_POR_HORA} cobros por hora. Inténtalo más tarde.`;
const INTENTOS_REFERENCIA = 3;

class ReferenciaOcupada extends Error {}

export interface EntradaCobroInterno {
  /** CLP enteros, 1..MONTO_MAXIMO_COBRO_CLP (se revalida aquí). */
  monto: number;
  asunto: string;
  /** Payku exige un email del pagador; se guarda sellado. */
  emailPagador: string;
  /** De dónde nace el cobro. Para "manual" el id se completa con el del propio cobro. */
  origen: { tipo: Charge["origen"]["tipo"]; id?: string };
  /** Nombre visible del pagador (opcional, sin RUT ni datos sensibles). */
  pagadorNombre?: string;
  /**
   * `emailPagador` es el correo de la PROPIA cuenta (no el del comprador), p. ej.
   * desde WhatsApp, donde no se piden datos de terceros. Queda en el cobro como
   * `pagadorEmailEsPropio: true` para que la interfaz pida el correo real o comparta el link.
   */
  pagadorEmailEsPropio?: boolean;
  /** Canal por el que se pidió el cobro, si no es la app. Se agrega a la auditoría (`canal=whatsapp`). */
  canal?: "whatsapp";
}

export type ResultadoCobroInterno =
  | { ok: true; cobro: { id: string; referencia: string; url: string } }
  | { ok: false; motivo: "entrada" | "proveedor" | "configuracion" | "limite"; mensaje: string };

/**
 * Crea un cobro para `uid`. Precondición: `uid` viene de `requerirSesion()` o de un
 * vínculo verificado con confirmación por token (WhatsApp: `waVinculos` creado con
 * código de un solo uso + botón con token de un solo uso de `waPropuestas`).
 * Nunca de un dato que mande el cliente o el texto de un mensaje.
 * No llama `refresh()`: lo decide la Server Action que lo usa.
 */
export async function crearCobroInterno(uid: string, e: EntradaCobroInterno): Promise<ResultadoCobroInterno> {
  if (!Number.isSafeInteger(e.monto) || e.monto <= 0 || e.monto > MONTO_MAXIMO_COBRO_CLP || !e.asunto.trim()) {
    return { ok: false, motivo: "entrada", mensaje: "Revisa los datos del cobro." };
  }

  // Proveedor primero: sin token y fuera de demo falla cerrado.
  let proveedor;
  try {
    proveedor = obtenerProveedor();
  } catch {
    return { ok: false, motivo: "proveedor", mensaje: MENSAJE_ERROR_PROVEEDOR };
  }

  const db = firestoreAdmin();
  const cobros = db.collection(COLLECTIONS.charges);
  const ref = cobros.doc();
  const id = ref.id;

  // Configuración ANTES de consumir cupo o llamar a Payku.
  let pagadorEmailSealed: SealedBox;
  let urls: ReturnType<typeof urlsDeCobro>;
  try {
    pagadorEmailSealed = await obtenerSealer().seal(e.emailPagador, aadPara(uid, `${COLLECTIONS.charges}/${id}`));
    urls = urlsDeCobro(process.env.KUADRAI_ORIGEN_APP, { cobroId: id, firma: firmaNotificacion(pepperTokens(), id) });
  } catch {
    return { ok: false, motivo: "configuracion", mensaje: MENSAJE_CONFIGURACION };
  }
  if (enPlataforma(process.env) && !urls.urlNotificacion) return { ok: false, motivo: "configuracion", mensaje: MENSAJE_CONFIGURACION };

  if (!(await reservarCupoCobro(uid))) return { ok: false, motivo: "limite", mensaje: MENSAJE_LIMITE };

  let referencia = "";
  for (let i = 0; i < INTENTOS_REFERENCIA && !referencia; i++) {
    const candidata = generarReferencia();
    const ocupada = await cobros.where("referencia", "==", candidata).limit(1).get();
    if (ocupada.empty) referencia = candidata;
  }
  if (!referencia) return { ok: false, motivo: "proveedor", mensaje: MENSAJE_ERROR_PROVEEDOR };

  let creado: { providerId: string; url: string };
  try {
    creado = await proveedor.crearCobro({ referencia, monto: e.monto, asunto: e.asunto, emailPagador: e.emailPagador, ...urls });
  } catch {
    return { ok: false, motivo: "proveedor", mensaje: MENSAJE_ERROR_PROVEEDOR };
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
    monto: e.monto,
    asunto: e.asunto,
    estado: "enviado",
    origen: { tipo: e.origen.tipo, id: e.origen.id ?? id },
    ...(e.pagadorNombre ? { pagadorNombre: e.pagadorNombre } : {}),
    pagadorEmailSealed,
    ...(e.pagadorEmailEsPropio ? { pagadorEmailEsPropio: true } : {}),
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
          motivo: `origen_${e.origen.tipo}_proveedor_${proveedor.nombre}${e.canal ? `;canal=${e.canal}` : ""}`,
        },
        cabeza,
      );
    });
  } catch {
    // El cobro existe en el proveedor pero no quedó guardado: se deja rastro (sin PII).
    await registrarAuditoria({
      ownerUid: uid,
      actor: { tipo: "usuario", id: uid },
      accion: "cobro.crear",
      recurso: { coleccion: COLLECTIONS.charges, id },
      resultado: "error",
      motivo: `cobro_huerfano_proveedor:${creado.providerId}`,
    }).catch(() => undefined);
    return { ok: false, motivo: "proveedor", mensaje: MENSAJE_ERROR_PROVEEDOR };
  }

  return { ok: true, cobro: { id, referencia, url: creado.url } };
}
