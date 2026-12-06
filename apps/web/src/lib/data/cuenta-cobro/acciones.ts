"use server";

/**
 * Server Actions de la cuenta de cobro (T-44a, ADR-0008): el propio receptor
 * registra dónde recibir un PayOut de Payku en sandbox. La pyme nunca ve la
 * cuenta: solo "Banco ••• 1234".
 *
 * `registrarCuentaCobro`:
 * 1. `requerirSesion()` + reautenticación reciente (`auth_time` < 5 min).
 * 2. Valida con Zod (RUT módulo 11, número solo dígitos, banco de la lista).
 * 3. En UNA transacción: límite 3 por día (`rateLimits/{uid}.cuentaCobro`,
 *    con merge, se consume también si se rechaza para no servir de oráculo),
 *    titular = RUT del perfil si el perfil lo tiene, señal de cuenta mula
 *    (reserva `payoutAccountIndex/{cuentaIndex}` de OTRO uid, o la misma cuenta
 *    activa en otro uid → rechazo neutro y auditado), sellado AES-256-GCM de
 *    titular, RUT y número (AAD = uid + `payoutAccounts/{id}`), revocación de la
 *    cuenta anterior y auditoría sin PII.
 * 4. Reserva (T-44c): la primera vez que se registra un número de cuenta se crea
 *    `payoutAccountIndex/{cuentaIndex}` con `tx.create`. Esa reserva liga la cuenta
 *    a un solo uid y se conserva aunque la cuenta se revoque (señal histórica).
 * 5. `activadaEn` (T-44c) se fija al crear, al reactivar una revocada y al cambiar
 *    `titularRutIndex`; si no, se conserva. El enfriamiento del PayOut usa este campo.
 *
 * `revocarCuentaCobro`: da de baja la cuenta activa, con auditoría. No exige
 * reautenticación: cortar una cuenta comprometida tiene que ser fácil.
 *
 * Logs: solo el nombre del error. Nunca número, RUT ni nombre del titular.
 */
import "server-only";
import type { Transaction } from "firebase-admin/firestore";
import { refresh } from "next/cache";
import { aadPara, blindIndexRut } from "@kuadrai/crypto";
import { COLLECTIONS, PayoutAccountIndexSchema, PayoutAccountSchema, type PayoutAccount, type PayoutAccountIndex } from "@kuadrai/shared";
import { leerCabeza, registrarEnTransaccion, type EntradaAuditoria } from "@/lib/audit/registrar";
import { reautenticacionReciente, requerirSesion } from "@/lib/auth/session";
import { obtenerSealer, pepperBlindIndex } from "@/lib/crypto/sealer";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { evaluarLimite, mensajeEspera } from "@/lib/data/documentos/limite";
import {
  EntradaRegistrarCuentaSchema,
  EntradaRevocarCuentaSchema,
  erroresPorCampo,
  LIMITE_REGISTRAR_CUENTA,
  LIMITE_REVOCAR_CUENTA,
  MENSAJES_CUENTA_COBRO,
  RUTA_CUENTA_COBRO,
  type EstadoCuentaCobro,
} from "./esquemas";
import { consultaActivasDe, consultaActivasPorCuenta, cuentasCobro, idCuentaCobro, indiceCuenta, reservasCuenta, rutaCuenta } from "./servidor";

const ACCION_REGISTRAR = "cuenta_cobro.registrar";
const ACCION_REVOCAR = "cuenta_cobro.revocar";

function auditar(tx: Transaction, cabeza: { hash: string; n: number }, entradas: EntradaAuditoria[]): void {
  let actual = cabeza;
  for (const e of entradas) {
    const ev = registrarEnTransaccion(tx, e, actual);
    actual = { hash: ev.hash, n: actual.n + 1 };
  }
}

const evento = (uid: string, accion: string, id: string, resultado: EntradaAuditoria["resultado"], motivo: string): EntradaAuditoria => ({
  ownerUid: uid,
  actor: { tipo: "usuario", id: uid },
  accion,
  recurso: { coleccion: COLLECTIONS.payoutAccounts, id },
  resultado,
  motivo,
});

const nombreError = (e: unknown) => (e instanceof Error ? e.name : "desconocido");

// ---------------------------------------------------------------- Registrar

export async function registrarCuentaCobro(_previo: EstadoCuentaCobro, entrada: unknown): Promise<EstadoCuentaCobro> {
  const sesion = await requerirSesion(RUTA_CUENTA_COBRO);
  const { uid } = sesion;
  if (!reautenticacionReciente(sesion)) return { estado: "reautenticar", mensaje: MENSAJES_CUENTA_COBRO.reautenticar };

  const r = EntradaRegistrarCuentaSchema.safeParse(entrada);
  if (!r.success) {
    const porCampo = erroresPorCampo(r.error.issues);
    return { estado: "error", mensaje: Object.values(porCampo)[0] ?? MENSAJES_CUENTA_COBRO.revisaCampos, porCampo };
  }
  const e = r.data;

  try {
    const sealer = obtenerSealer();
    const pepper = pepperBlindIndex();
    const titularRutIndex = blindIndexRut(e.titularRut, pepper);
    const cuentaIndex = indiceCuenta(e.bancoCodigo, e.numeroCuenta, pepper);
    const id = idCuentaCobro(uid, cuentaIndex);
    const ref = cuentasCobro().doc(id);
    const db = firestoreAdmin();

    const resultado = await db.runTransaction(async (tx): Promise<EstadoCuentaCobro> => {
      // ---- Lecturas (todas antes de escribir).
      const limiteRef = db.collection(COLLECTIONS.rateLimits).doc(uid);
      const ahora = Date.now();
      const limite = evaluarLimite((await tx.get(limiteRef)).get("cuentaCobro"), ahora, LIMITE_REGISTRAR_CUENTA);
      if (!limite.permitido) return { estado: "error", mensaje: mensajeEspera(limite.reintentarEnMs) };
      const perfil = await tx.get(db.collection(COLLECTIONS.users).doc(uid));
      const activasPropias = await tx.get(consultaActivasDe(uid));
      const mismaCuenta = await tx.get(consultaActivasPorCuenta(cuentaIndex));
      const reservaRef = reservasCuenta().doc(cuentaIndex);
      const reserva = await tx.get(reservaRef);
      const existente = await tx.get(ref);
      const cabeza = await leerCabeza(tx, uid);

      // ---- Escrituras. El límite se consume aunque se rechace (no ser oráculo de cuentas ajenas).
      tx.set(limiteRef, { cuentaCobro: limite.siguiente }, { merge: true });

      const rutPerfil = perfil.get("rutIndex");
      const titularVerificado = typeof rutPerfil === "string" && rutPerfil.length > 0;
      if (titularVerificado && rutPerfil !== titularRutIndex) {
        auditar(tx, cabeza, [evento(uid, ACCION_REGISTRAR, id, "rechazado", "causa=titular_distinto")]);
        return { estado: "error", mensaje: MENSAJES_CUENTA_COBRO.titularDistinto, porCampo: { titularRut: MENSAJES_CUENTA_COBRO.titularDistinto } };
      }

      // Señal de cuenta mula: la cuenta está reservada por otro uid (aunque la haya revocado)
      // o activa en otro usuario (cuentas anteriores a la reserva). Mensaje neutro y sin datos del otro.
      if (reserva.exists && reserva.get("ownerUid") !== uid) {
        auditar(tx, cabeza, [evento(uid, ACCION_REGISTRAR, id, "rechazado", "causa=cuenta_reservada")]);
        return { estado: "error", mensaje: MENSAJES_CUENTA_COBRO.rechazoNeutro };
      }
      if (mismaCuenta.docs.some((d) => d.get("ownerUid") !== uid)) {
        auditar(tx, cabeza, [evento(uid, ACCION_REGISTRAR, id, "rechazado", "causa=cuenta_compartida")]);
        return { estado: "error", mensaje: MENSAJES_CUENTA_COBRO.rechazoNeutro };
      }

      const aad = aadPara(uid, rutaCuenta(id));
      const [titularNombreSealed, titularRutSealed, numeroCuentaSealed] = await Promise.all([
        sealer.seal(e.titularNombre, aad),
        sealer.seal(e.titularRut, aad),
        sealer.seal(e.numeroCuenta, aad),
      ]);
      const previo = existente.exists ? existente.get("creadoEn") : undefined;
      const activadaPrevia = existente.exists ? existente.get("activadaEn") : undefined;
      // Se reactiva el enfriamiento al crear, al reactivar una revocada o si cambia el titular.
      const reactivar =
        !existente.exists ||
        existente.get("estado") !== "activa" ||
        existente.get("titularRutIndex") !== titularRutIndex ||
        typeof activadaPrevia !== "number";
      const activadaEn = reactivar ? ahora : (activadaPrevia as number);
      const cuenta: PayoutAccount = PayoutAccountSchema.parse({
        id,
        ownerUid: uid,
        creadoEn: typeof previo === "number" ? previo : ahora,
        actualizadoEn: ahora,
        bancoCodigo: e.bancoCodigo,
        bancoNombre: e.bancoNombre,
        tipoCuenta: e.tipoCuenta,
        ultimos4: e.numeroCuenta.slice(-4),
        titularNombreSealed,
        titularRutSealed,
        numeroCuentaSealed,
        titularRutIndex,
        cuentaIndex,
        estado: "activa",
        activadaEn,
      } satisfies PayoutAccount);
      tx.set(ref, cuenta);
      if (!reserva.exists) {
        // `create`: si otra transacción la tomó entre medio, esta falla entera (nadie comparte la cuenta).
        tx.create(
          reservaRef,
          PayoutAccountIndexSchema.parse({ id: cuentaIndex, ownerUid: uid, creadoEn: ahora, actualizadoEn: ahora, payoutAccountId: id } satisfies PayoutAccountIndex),
        );
      }

      // Reemplazar revoca la anterior: una sola cuenta activa por usuario.
      const anteriores = activasPropias.docs.filter((d) => d.id !== id && d.get("ownerUid") === uid);
      for (const d of anteriores) tx.update(d.ref, { estado: "revocada", actualizadoEn: ahora });

      auditar(tx, cabeza, [
        ...anteriores.map((d) => evento(uid, ACCION_REVOCAR, d.id, "ok", "causa=reemplazo")),
        evento(
          uid,
          ACCION_REGISTRAR,
          id,
          "ok",
          `operacion=${existente.exists ? "actualizar" : "crear"};tipo=${e.tipoCuenta};titular=${titularVerificado ? "verificado_perfil" : "sin_verificar"};reemplazadas=${anteriores.length}`,
        ),
      ]);
      return { estado: "ok", mensaje: anteriores.length > 0 ? MENSAJES_CUENTA_COBRO.reemplazada : MENSAJES_CUENTA_COBRO.registrada };
    });
    if (resultado.estado === "ok") refresh();
    return resultado;
  } catch (err) {
    console.error("cuenta-cobro: fallo al registrar", nombreError(err));
    return { estado: "error", mensaje: MENSAJES_CUENTA_COBRO.errorGuardar };
  }
}

// ---------------------------------------------------------------- Revocar

export async function revocarCuentaCobro(entrada: unknown): Promise<EstadoCuentaCobro> {
  const { uid } = await requerirSesion(RUTA_CUENTA_COBRO);
  const r = EntradaRevocarCuentaSchema.safeParse(entrada);
  const NO_ENCONTRADA: EstadoCuentaCobro = { estado: "error", mensaje: MENSAJES_CUENTA_COBRO.noEncontrada };
  if (!r.success) return NO_ENCONTRADA;
  const { cuentaId } = r.data;

  try {
    const db = firestoreAdmin();
    const resultado = await db.runTransaction(async (tx): Promise<EstadoCuentaCobro> => {
      const limiteRef = db.collection(COLLECTIONS.rateLimits).doc(uid);
      const ahora = Date.now();
      const limite = evaluarLimite((await tx.get(limiteRef)).get("revocarCuentaCobro"), ahora, LIMITE_REVOCAR_CUENTA);
      if (!limite.permitido) return { estado: "error", mensaje: mensajeEspera(limite.reintentarEnMs) };
      const snap = await tx.get(cuentasCobro().doc(cuentaId));
      // Ajena o inexistente: misma respuesta, sin escribir nada.
      if (!snap.exists || snap.get("ownerUid") !== uid || snap.get("estado") !== "activa") return NO_ENCONTRADA;
      const cabeza = await leerCabeza(tx, uid);

      tx.set(limiteRef, { revocarCuentaCobro: limite.siguiente }, { merge: true });
      tx.update(snap.ref, { estado: "revocada", actualizadoEn: ahora });
      auditar(tx, cabeza, [evento(uid, ACCION_REVOCAR, cuentaId, "ok", "causa=usuario")]);
      return { estado: "ok", mensaje: MENSAJES_CUENTA_COBRO.revocada };
    });
    if (resultado.estado === "ok") refresh();
    return resultado;
  } catch (err) {
    console.error("cuenta-cobro: fallo al revocar", nombreError(err));
    return { estado: "error", mensaje: MENSAJES_CUENTA_COBRO.errorRevocar };
  }
}
