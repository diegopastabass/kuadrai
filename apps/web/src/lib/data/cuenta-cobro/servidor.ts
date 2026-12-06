import "server-only";

/**
 * Lectura de la cuenta de cobro para el servidor (T-44a, ADR-0008).
 *
 * - `cuentaActivaDe(tx, cobradorUid)`: para T-44c (PayOut). Devuelve la cuenta
 *   activa SIN descifrar.
 * - `datosParaPayout(cuenta)`: descifra con el sealer SOLO para el adaptador de
 *   PayOut, en el servidor y justo antes del request a Payku.
 * - `vistaCuentaCobro(uid)`: lo que ve la página (banco + últimos 4), sin descifrar.
 *
 * Contrato para T-44c: el payout se rechaza si `cuenta.titularRutIndex` no
 * calza con `receipts.emisorRutIndex` (blind index del RUT del emisor, ADR-0008
 * §4). Al registrar la cuenta solo se verifica contra `users/{uid}.rutIndex`
 * cuando el perfil lo tiene.
 */
import { createHash } from "node:crypto";
import { inspect } from "node:util";
import type { Transaction } from "firebase-admin/firestore";
import { aadPara, blindIndex, blindIndexRut, firmasIguales } from "@kuadrai/crypto";
import { COLLECTIONS, esRutValido, normalizarRut, PayoutAccountSchema, type PayoutAccount } from "@kuadrai/shared";
import { obtenerSealer, pepperBlindIndex } from "@/lib/crypto/sealer";
import { firestoreAdmin } from "@/lib/firebase/admin";
import { ETIQUETAS_TIPO_CUENTA, type VistaCuentaCobro } from "./esquemas";

/** Tope de lectura: solo debería existir una cuenta activa por usuario. */
const LIMITE_ACTIVAS = 10;

export const cuentasCobro = () => firestoreAdmin().collection(COLLECTIONS.payoutAccounts);

/** Reservas de números de cuenta (`payoutAccountIndex/{cuentaIndex}`, T-44c). */
export const reservasCuenta = () => firestoreAdmin().collection(COLLECTIONS.payoutAccountIndex);

/**
 * Dueño de la reserva de un número de cuenta, leída dentro de la transacción de
 * T-44c. `null` si no hay reserva (cuenta anterior a T-44c) o si es ilegible.
 */
export async function duenoReservaCuenta(tx: Transaction, cuentaIndex: string): Promise<string | null> {
  const snap = await tx.get(reservasCuenta().doc(cuentaIndex));
  const dueno = snap.exists ? snap.get("ownerUid") : null;
  return typeof dueno === "string" && dueno.length > 0 ? dueno : null;
}

export const rutaCuenta = (id: string) => `${COLLECTIONS.payoutAccounts}/${id}`;

/**
 * Blind index del par banco + cuenta (dominio `cuenta:v1:`). Los ceros a la
 * izquierda no cuentan: "000123" y "123" del mismo banco son la misma cuenta.
 */
export function indiceCuenta(bancoCodigo: string, numeroCuenta: string, pepper: string | Uint8Array): string {
  const numero = numeroCuenta.replace(/^0+(?=\d)/, "");
  return blindIndex(`cuenta:v1:${bancoCodigo.padStart(4, "0")}:${numero}`, pepper);
}

/**
 * Id determinista por uid y cuenta: registrar dos veces la misma cuenta no la
 * duplica, y una cuenta nueva es otro documento (la anterior queda revocada y
 * los payouts ya creados siguen apuntando a la cuenta que se usó).
 */
export function idCuentaCobro(uid: string, cuentaIndex: string): string {
  return `pa-${createHash("sha256").update(`${uid}:${cuentaIndex}`).digest("hex").slice(0, 40)}`;
}

/** Consulta de cuentas activas del usuario (igualdad sobre dos campos: no exige índice compuesto). */
export function consultaActivasDe(uid: string) {
  return cuentasCobro().where("ownerUid", "==", uid).where("estado", "==", "activa").limit(LIMITE_ACTIVAS);
}

/** Consulta de cuentas activas con el mismo banco + número (de cualquier usuario): señal de cuenta mula. */
export function consultaActivasPorCuenta(cuentaIndex: string) {
  return cuentasCobro().where("cuentaIndex", "==", cuentaIndex).where("estado", "==", "activa").limit(LIMITE_ACTIVAS);
}

export class CuentaCobroInconsistenteError extends Error {
  constructor(readonly codigo: "varias_activas" | "documento_invalido") {
    super(`cuenta de cobro inconsistente: ${codigo}`);
    this.name = "CuentaCobroInconsistenteError";
  }
}

function parsearActivas(uid: string, docs: ReadonlyArray<{ id: string; data(): unknown }>): PayoutAccount[] {
  const out: PayoutAccount[] = [];
  for (const d of docs) {
    const r = PayoutAccountSchema.safeParse(d.data());
    if (!r.success || r.data.id !== d.id) throw new CuentaCobroInconsistenteError("documento_invalido");
    if (r.data.ownerUid === uid && r.data.estado === "activa") out.push(r.data);
  }
  return out;
}

/**
 * Cuenta activa del cobrador, sin descifrar, leída dentro de la transacción de
 * T-44c. Devuelve `null` si no tiene. Falla cerrado (lanza) si hay más de una
 * activa o un documento no calza con el esquema: así no se paga a una cuenta
 * dudosa.
 */
export async function cuentaActivaDe(tx: Transaction, cobradorUid: string): Promise<PayoutAccount | null> {
  const snap = await tx.get(consultaActivasDe(cobradorUid));
  const activas = parsearActivas(cobradorUid, snap.docs);
  if (activas.length > 1) throw new CuentaCobroInconsistenteError("varias_activas");
  return activas[0] ?? null;
}

/** Lo que ve la página: banco, tipo y últimos 4. Nunca descifra. */
export async function vistaCuentaCobro(uid: string): Promise<VistaCuentaCobro | null> {
  const snap = await consultaActivasDe(uid).get();
  const activas = parsearActivas(uid, snap.docs).sort((a, b) => b.creadoEn - a.creadoEn);
  const c = activas[0];
  if (!c) return null;
  return { id: c.id, bancoNombre: c.bancoNombre, ultimos4: c.ultimos4, tipoEtiqueta: ETIQUETAS_TIPO_CUENTA[c.tipoCuenta].corta, registradaEn: c.creadoEn };
}

/** Campos de la cuenta que pide `POST /api/wallet/payout` de Payku Chile (docs/payku-payout-cl.md §1). */
export interface DatosPayoutCuenta {
  accountbank_name: string;
  /** RUT del titular en formato Payku: `111111111` (sin puntos ni guion, con DV). */
  accountbank_rut: string;
  accountbank_sbif: string;
  accountbank_type: PayoutAccount["tipoCuenta"];
  accountbank_num: string;
}

const REDACTADO = "[datos de cuenta redactados]";

/** "12345678-5" → "123456785". Lanza si el RUT no es válido. */
export function rutFormatoPayku(rut: string): string {
  const n = esRutValido(rut) ? normalizarRut(rut) : null;
  if (!n) throw new Error("RUT del titular inválido");
  return n.replace("-", "");
}

/**
 * Descifra la cuenta SOLO para el adaptador de PayOut (T-44c), en el servidor,
 * justo antes del request a Payku (ADR-0008 §5).
 *
 * El resultado NUNCA se loguea, NUNCA va a la auditoría ni al LLM y NUNCA se
 * devuelve al cliente (Server Action, props o respuesta). Como defensa en
 * profundidad, `JSON.stringify` y `console.log` del objeto muestran
 * "[datos de cuenta redactados]". Esa redacción vive en propiedades NO
 * enumerables: un spread (`{ ...datos }`) la pierde y la copia sí mostraría los
 * valores. Por eso `wallet/servidor.ts` pasa este mismo objeto, sin copiarlo, y
 * solo el adaptador de PayOut lee los campos uno por uno para armar el body.
 *
 * T-44d (L1): el RUT descifrado debe calzar con `titularRutIndex` (el índice que
 * se comparó con el emisor de la boleta). Si no calza, lanza un error sin datos.
 *
 * Exige que la cuenta esté activa y valide con el esquema. La AAD (uid + ruta)
 * impide abrir con esta función un sello copiado desde otro documento.
 */
export async function datosParaPayout(cuenta: PayoutAccount): Promise<DatosPayoutCuenta> {
  const c = PayoutAccountSchema.parse(cuenta);
  if (c.estado !== "activa") throw new Error("La cuenta de cobro no está activa");
  const sealer = obtenerSealer();
  const aad = aadPara(c.ownerUid, rutaCuenta(c.id));
  const [nombre, rut, numero] = await Promise.all([
    sealer.open(c.titularNombreSealed, aad),
    sealer.open(c.titularRutSealed, aad),
    sealer.open(c.numeroCuentaSealed, aad),
  ]);
  if (!numero.endsWith(c.ultimos4)) throw new Error("La cuenta de cobro no calza con sus últimos 4 dígitos");
  if (!firmasIguales(blindIndexRut(rut, pepperBlindIndex()), c.titularRutIndex)) throw new Error("El titular de la cuenta de cobro no calza con su índice");
  const datos: DatosPayoutCuenta = {
    accountbank_name: nombre,
    accountbank_rut: rutFormatoPayku(rut),
    accountbank_sbif: c.bancoCodigo.padStart(4, "0"),
    accountbank_type: c.tipoCuenta,
    accountbank_num: numero,
  };
  Object.defineProperties(datos, {
    toJSON: { value: () => REDACTADO, enumerable: false },
    [inspect.custom]: { value: () => REDACTADO, enumerable: false },
  });
  return datos;
}
