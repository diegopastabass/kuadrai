"use server";
/**
 * Server Actions de la libreta de fiado (T-40a). Cada acción llama
 * `requerirSesion()` (DAL), valida con Zod y escribe con Admin SDK en una
 * transacción junto a su evento de auditoría (`fiado.cliente`, `fiado.cargo`,
 * `fiado.abono`), con motivos sin datos personales ni montos.
 *
 * Idempotencia: cargos y abonos llevan un `idempotencyKey` (UUID que genera el
 * servidor al renderizar el formulario). El movimiento se guarda como
 * `mov-{key}`: un doble envío devuelve ok sin escribir ni auditar de nuevo.
 *
 * "Cobrar con link" no toca la libreta: reserva la libreta en
 * `idempotency/{uid}_lock-fiado-{id}` (60 s, en transacción, recalculando el
 * saldo), crea el cobro con `crearCobroInterno` (`origen = { tipo: "fiado", id }`)
 * y libera la reserva, también si falla. Un abono en efectivo anotado mientras
 * hay una reserva vigente descuenta su monto (como un link abierto), para que el
 * cliente no termine pagando de más. El saldo que se muestra descuenta el
 * cobro cuando queda pagado (no depende del webhook).
 * kuadrAI no envía mensajes: el recordatorio lo copia y lo manda la persona.
 */
import { refresh } from "next/cache";
import { COLLECTIONS, LedgerSchema, clp, formatearClp, type Ledger } from "@kuadrai/shared";
import { leerCabeza, registrarEnTransaccion } from "@/lib/audit/registrar";
import { requerirSesion } from "@/lib/auth/session";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { crearCobroInterno } from "../cobros/crear";
import {
  COLECCION_IDEMPOTENCIA,
  DURACION_RESERVA_MS,
  idDocOperacion,
  idDocReservaLibreta,
  leerOperacion,
  leerReserva,
  type CobroCreado,
  type OperacionIdempotente,
  type ReservaLibreta,
} from "../ventas/idempotencia";
import {
  CobrarLinkSchema,
  erroresPorCampo,
  leerCampos,
  MAX_LIBRETAS,
  MAX_MOVIMIENTOS,
  MovimientoSchema,
  NuevoClienteSchema,
  RUTA_FIADO,
  type CampoFiado,
} from "./esquemas";
import { cobrosValidos, consultaCobrosLibreta, libretaPropia, llegoAlLimite } from "./repositorio";
import { calcularSaldo, evaluarCargo } from "./saldo";

export interface ResultadoFiado {
  ok: boolean;
  mensaje?: string;
  errores?: Partial<Record<CampoFiado, string>>;
  /** Solo "Cobrar con link". */
  cobro?: CobroCreado;
}

const NO_ENCONTRADO = "No encontramos a ese cliente en tu libreta.";
const ERROR_GUARDAR = "No pudimos guardar el movimiento. Inténtalo de nuevo.";
const SALDO_NO_CONFIABLE = "Este cliente tiene demasiados cobros para calcular su saldo con seguridad. Revisa sus cobros antes de seguir.";
const $ = (n: number) => formatearClp(clp(n));

const auditar = (uid: string, accion: string, ledgerId: string, resultado: "ok" | "rechazado", motivo: string) => ({
  ownerUid: uid,
  actor: { tipo: "usuario" as const, id: uid },
  accion,
  recurso: { coleccion: COLLECTIONS.ledgers, id: ledgerId },
  resultado,
  motivo,
});

/** Crea la libreta de un cliente nuevo, con tope opcional. */
export async function crearClienteFiado(_previo: ResultadoFiado | null, formData: FormData): Promise<ResultadoFiado> {
  const { uid } = await requerirSesion(RUTA_FIADO);
  const datos = NuevoClienteSchema.safeParse(leerCampos(formData, ["nombre", "tope"] as const));
  if (!datos.success) return { ok: false, mensaje: "Revisa los datos del cliente.", errores: erroresPorCampo(datos.error) };
  const { nombre, tope } = datos.data;

  const db = firestoreAdmin();
  const libretas = db.collection(COLLECTIONS.ledgers);
  const existentes = await libretas.where("ownerUid", "==", uid).limit(MAX_LIBRETAS).get();
  if (existentes.size >= MAX_LIBRETAS) return { ok: false, mensaje: `Llegaste al máximo de ${MAX_LIBRETAS} clientes en la libreta.` };

  const ref = libretas.doc();
  const ahora = Date.now();
  const libreta: Ledger = LedgerSchema.parse({
    id: ref.id,
    ownerUid: uid,
    creadoEn: ahora,
    actualizadoEn: ahora,
    clienteId: `cli-${ref.id}`,
    clienteNombre: nombre,
    saldo: 0,
    ...(tope !== undefined ? { tope } : {}),
    movimientos: [],
  });
  try {
    await db.runTransaction(async (tx) => {
      const cabeza = await leerCabeza(tx, uid);
      tx.create(ref, libreta);
      registrarEnTransaccion(tx, auditar(uid, "fiado.cliente", ref.id, "ok", tope !== undefined ? "cliente_nuevo_con_tope" : "cliente_nuevo"), cabeza);
    });
  } catch {
    return { ok: false, mensaje: "No pudimos crear el cliente. Inténtalo de nuevo." };
  }
  refresh();
  return { ok: true, mensaje: `Listo, ${nombre} ya tiene su libreta.` };
}

type Movimiento = "cargo" | "abono";

/**
 * Anota un cargo (fiado) o un abono manual en efectivo. Todo en una transacción:
 * lee la libreta y sus cobros por link, revisa tope o saldo y escribe el
 * movimiento con su auditoría. Un cargo sobre el tope se rechaza (y se audita).
 * El abono en efectivo no puede superar lo que debe MENOS los links abiertos
 * (que el cliente aún puede pagar).
 */
async function anotarMovimiento(tipo: Movimiento, formData: FormData): Promise<ResultadoFiado> {
  const { uid } = await requerirSesion(RUTA_FIADO);
  const datos = MovimientoSchema.safeParse(leerCampos(formData, ["ledgerId", "idempotencyKey", "monto", "detalle"] as const));
  if (!datos.success) return { ok: false, mensaje: "Revisa el monto.", errores: erroresPorCampo(datos.error) };
  const { ledgerId, monto, idempotencyKey } = datos.data;
  const detalle = datos.data.detalle || (tipo === "cargo" ? "Fiado" : "Abono en efectivo");
  const accion = tipo === "cargo" ? "fiado.cargo" : "fiado.abono";
  const idMovimiento = `mov-${idempotencyKey}`;

  const db = firestoreAdmin();
  const ref = db.collection(COLLECTIONS.ledgers).doc(ledgerId);
  type Resultado = { tipo: "ok" | "repetido"; nombre: string } | { tipo: "no_encontrado" } | { tipo: "rechazo"; mensaje: string };
  let resultado: Resultado;
  try {
    resultado = await db.runTransaction(async (tx): Promise<Resultado> => {
      const snap = await tx.get(ref);
      const libreta = snap.exists ? libretaPropia(snap.data(), uid) : null;
      if (!libreta) return { tipo: "no_encontrado" };
      // Doble envío: el movimiento ya existe → ok sin escribir ni auditar.
      if (libreta.movimientos.some((m) => m.id === idMovimiento)) return { tipo: "repetido", nombre: libreta.clienteNombre };
      const snapCobros = await tx.get(consultaCobrosLibreta(uid, ledgerId));
      const cobros = cobrosValidos(snapCobros.docs, uid);
      // Link en creación ("Cobrar con link" reservó la libreta): cuenta como un link abierto.
      const snapReserva = tipo === "abono" ? await tx.get(db.collection(COLECCION_IDEMPOTENCIA).doc(idDocReservaLibreta(uid, ledgerId))) : null;
      const reservaLink = snapReserva?.exists ? leerReserva(snapReserva.data()) : null;
      const enCreacion = reservaLink && reservaLink.ownerUid === uid && reservaLink.hasta > Date.now() ? Math.max(0, reservaLink.monto) : 0;
      const cabeza = await leerCabeza(tx, uid);
      const saldo = calcularSaldo(libreta, cobros);

      let rechazo: { motivo: string; mensaje: string } | null = null;
      if (libreta.movimientos.length >= MAX_MOVIMIENTOS) {
        rechazo = { motivo: "libreta_llena", mensaje: `Esta libreta llegó a ${MAX_MOVIMIENTOS} movimientos.` };
      } else if (tipo === "cargo") {
        const ev = evaluarCargo(saldo.saldo, libreta.tope, monto);
        if (!ev.ok) {
          rechazo = {
            motivo: "supera_tope",
            mensaje: `No se anotó: con este fiado ${libreta.clienteNombre} debería ${$(saldo.saldo + monto)} y su tope es ${$(libreta.tope ?? 0)}. Puedes fiarle hasta ${$(ev.maximo)}.`,
          };
        }
      } else if (llegoAlLimite(snapCobros.docs)) {
        rechazo = { motivo: "saldo_no_confiable", mensaje: SALDO_NO_CONFIABLE };
      } else {
        const enLinks = saldo.enCurso + enCreacion;
        const maximo = Math.max(0, saldo.saldo - enLinks);
        if (monto > maximo) {
          rechazo = {
            motivo: enCreacion > 0 ? "abono_con_link_en_creacion" : saldo.enCurso > 0 ? "abono_mayor_que_saldo_con_links" : "abono_mayor_que_saldo",
            mensaje:
              enCreacion > 0
                ? `Se está creando un link por ${$(enCreacion)} para este cliente. Puedes registrar hasta ${$(maximo)} en efectivo, o espera un minuto e inténtalo de nuevo.`
                : saldo.enCurso > 0
                ? `Hay links por ${$(saldo.enCurso)} sin pagar que tu cliente todavía puede pagar. Puedes registrar hasta ${$(maximo)} en efectivo.`
                : saldo.saldo > 0
                  ? `El abono no puede ser mayor que lo que debe (${$(saldo.saldo)}).`
                  : "Este cliente no tiene saldo por pagar.",
          };
        }
      }
      if (rechazo) {
        registrarEnTransaccion(tx, auditar(uid, accion, ledgerId, "rechazado", rechazo.motivo), cabeza);
        return { tipo: "rechazo", mensaje: rechazo.mensaje };
      }

      const ahora = Date.now();
      const actualizada = LedgerSchema.parse({
        ...libreta,
        saldo: libreta.saldo + (tipo === "cargo" ? monto : -monto),
        movimientos: [...libreta.movimientos, { id: idMovimiento, tipo, monto, detalle, creadoEn: ahora }],
        actualizadoEn: ahora,
      });
      tx.update(ref, { saldo: actualizada.saldo, movimientos: actualizada.movimientos, actualizadoEn: ahora });
      registrarEnTransaccion(tx, auditar(uid, accion, ledgerId, "ok", tipo === "cargo" ? "cargo_anotado" : "abono_efectivo"), cabeza);
      return { tipo: "ok", nombre: libreta.clienteNombre };
    });
  } catch {
    return { ok: false, mensaje: ERROR_GUARDAR };
  }

  if (resultado.tipo === "no_encontrado") return { ok: false, mensaje: NO_ENCONTRADO };
  if (resultado.tipo === "rechazo") {
    refresh();
    return { ok: false, mensaje: resultado.mensaje, errores: { monto: resultado.mensaje } };
  }
  refresh();
  if (resultado.tipo === "repetido") return { ok: true, mensaje: "Ese movimiento ya estaba anotado." };
  return { ok: true, mensaje: tipo === "cargo" ? `Anotado: ${$(monto)} fiado a ${resultado.nombre}.` : `Abono de ${$(monto)} registrado.` };
}

export async function anotarFiado(_previo: ResultadoFiado | null, formData: FormData): Promise<ResultadoFiado> {
  return anotarMovimiento("cargo", formData);
}

export async function registrarAbono(_previo: ResultadoFiado | null, formData: FormData): Promise<ResultadoFiado> {
  return anotarMovimiento("abono", formData);
}

type ReservaLink =
  | { tipo: "reservado"; clienteNombre: string }
  | { tipo: "existente"; cobro: CobroCreado }
  | { tipo: "rechazo"; mensaje: string; campoMonto?: boolean };

/**
 * Crea un link de Payku para abonar a la libreta, por un monto ≤ lo que debe
 * menos lo que ya está en links abiertos (para que no pague de más). Reserva la
 * libreta en una transacción antes de llamar a Payku, así dos links simultáneos
 * no pasan los dos. No escribe en la libreta.
 */
export async function cobrarFiadoConLink(_previo: ResultadoFiado | null, formData: FormData): Promise<ResultadoFiado> {
  const { uid } = await requerirSesion(RUTA_FIADO);
  const datos = CobrarLinkSchema.safeParse(leerCampos(formData, ["ledgerId", "idempotencyKey", "monto", "emailPagador"] as const));
  if (!datos.success) return { ok: false, mensaje: "Revisa los datos del cobro.", errores: erroresPorCampo(datos.error) };
  const { ledgerId, monto, emailPagador, idempotencyKey: key } = datos.data;

  const db = firestoreAdmin();
  const idem = db.collection(COLECCION_IDEMPOTENCIA);
  const refLibreta = db.collection(COLLECTIONS.ledgers).doc(ledgerId);
  const refReserva = idem.doc(idDocReservaLibreta(uid, ledgerId));
  const refOperacion = idem.doc(idDocOperacion(uid, key));

  // 1. Reserva (transacción): recalcula el saldo disponible y toma la libreta por 60 s.
  let reserva: ReservaLink;
  try {
    reserva = await db.runTransaction(async (tx): Promise<ReservaLink> => {
      const [snapLibreta, snapReserva, snapOperacion] = await tx.getAll(refLibreta, refReserva, refOperacion);
      const libreta = snapLibreta!.exists ? libretaPropia(snapLibreta!.data(), uid) : null;
      if (!libreta) return { tipo: "rechazo", mensaje: NO_ENCONTRADO };
      const operacion = snapOperacion!.exists ? leerOperacion(snapOperacion!.data()) : null;
      if (operacion?.ownerUid === uid && operacion.estado === "listo" && operacion.cobro) return { tipo: "existente", cobro: operacion.cobro };
      const ahora = Date.now();
      const previa = snapReserva!.exists ? leerReserva(snapReserva!.data()) : null;
      if (previa && previa.hasta > ahora) {
        return {
          tipo: "rechazo",
          mensaje: previa.key === key ? "Este link ya se está creando. Espera unos segundos." : "Ya se está creando otro link para este cliente. Espera unos segundos e inténtalo de nuevo.",
        };
      }
      const snapCobros = await tx.get(consultaCobrosLibreta(uid, ledgerId));
      if (llegoAlLimite(snapCobros.docs)) return { tipo: "rechazo", mensaje: SALDO_NO_CONFIABLE };
      const saldo = calcularSaldo(libreta, cobrosValidos(snapCobros.docs, uid));
      if (saldo.saldo <= 0) return { tipo: "rechazo", mensaje: "Este cliente no tiene saldo por pagar.", campoMonto: true };
      if (monto > saldo.disponibleParaLink) {
        return {
          tipo: "rechazo",
          campoMonto: true,
          mensaje:
            saldo.enCurso > 0
              ? `Ya hay links por ${$(saldo.enCurso)} sin pagar. Puedes cobrar hasta ${$(saldo.disponibleParaLink)} más.`
              : `El monto no puede ser mayor que lo que debe (${$(saldo.saldo)}).`,
        };
      }
      const r: ReservaLibreta = { ownerUid: uid, ledgerId, key, monto, hasta: ahora + DURACION_RESERVA_MS };
      const op: OperacionIdempotente = { ownerUid: uid, ambito: "fiado.link", estado: "reservado", creadoEn: ahora, hasta: r.hasta };
      tx.set(refReserva, r);
      tx.set(refOperacion, op);
      return { tipo: "reservado", clienteNombre: libreta.clienteNombre };
    });
  } catch {
    return { ok: false, mensaje: "No pudimos preparar el cobro. Inténtalo de nuevo." };
  }
  if (reserva.tipo === "existente") return { ok: true, mensaje: "Ese link ya estaba creado.", cobro: reserva.cobro };
  if (reserva.tipo === "rechazo") return { ok: false, mensaje: reserva.mensaje, ...(reserva.campoMonto ? { errores: { monto: reserva.mensaje } } : {}) };

  // 2. Cobro en Payku (fuera de la transacción).
  const r = await crearCobroInterno(uid, {
    monto,
    asunto: "Abono a tu libreta de fiado",
    emailPagador,
    origen: { tipo: "fiado", id: ledgerId },
    pagadorNombre: reserva.clienteNombre,
  });

  // 3. Libera la reserva (también si falló) y deja el resultado para dobles envíos.
  try {
    await db.runTransaction(async (tx) => {
      const [snapReserva, snapOperacion] = await tx.getAll(refReserva, refOperacion);
      if (snapReserva!.exists && leerReserva(snapReserva!.data())?.key === key) tx.delete(refReserva);
      if (r.ok) tx.set(refOperacion, { ...(snapOperacion!.data() ?? {}), ownerUid: uid, ambito: "fiado.link", estado: "listo", cobro: r.cobro });
      else if (snapOperacion!.exists) tx.delete(refOperacion);
    });
  } catch {
    // La reserva vence sola en 60 s.
  }
  if (!r.ok) return { ok: false, mensaje: r.mensaje };
  refresh();
  return { ok: true, mensaje: "Listo, tu link de cobro está creado. Compártelo tú con tu cliente.", cobro: r.cobro };
}

