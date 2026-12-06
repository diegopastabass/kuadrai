/**
 * Idempotencia y reservas de cobros creados desde ventas por chat y fiado (T-40a).
 *
 * Colección `idempotency` (solo servidor): está en `SERVER_ONLY_COLLECTIONS` de
 * `@kuadrai/shared`, así que el cliente no la lee ni la escribe (lo cubre el test
 * genérico de `tests/rules`); solo el Admin SDK.
 *
 * Documentos:
 * - `idempotency/{uid}_{key}`: una operación con su `idempotencyKey` (UUID que
 *   genera el servidor al renderizar o previsualizar). Guarda el cobro creado para
 *   devolver el mismo si llega un doble envío.
 * - `idempotency/{uid}_lock-fiado-{ledgerId}`: reserva de "Cobrar con link" sobre
 *   una libreta (`{ key, monto, hasta }`, 60 s), para que dos links simultáneos
 *   no superen el saldo. No vive en la libreta porque `LedgerSchema` no la incluye.
 */
import { z } from "zod";
import { COLLECTIONS } from "@kuadrai/shared";

export const COLECCION_IDEMPOTENCIA = COLLECTIONS.idempotency;
export const DURACION_RESERVA_MS = 60_000;

export const IdempotencyKeySchema = z.uuid({ message: "Vuelve a cargar la página e inténtalo de nuevo." });

export const idDocOperacion = (uid: string, key: string) => `${uid}_${key}`;
export const idDocReservaLibreta = (uid: string, ledgerId: string) => `${uid}_lock-fiado-${ledgerId}`;

export interface CobroCreado {
  id: string;
  referencia: string;
  url: string;
}

/** Doc de una operación idempotente. */
export interface OperacionIdempotente {
  ownerUid: string;
  ambito: "venta_chat" | "fiado.link";
  estado: "reservado" | "listo";
  creadoEn: number;
  hasta: number;
  cobro?: CobroCreado;
}

/** Doc de reserva de una libreta para "Cobrar con link". */
export interface ReservaLibreta {
  ownerUid: string;
  ledgerId: string;
  key: string;
  monto: number;
  hasta: number;
}

export function leerOperacion(datos: unknown): OperacionIdempotente | null {
  const d = datos as Partial<OperacionIdempotente> | undefined;
  if (!d || typeof d.ownerUid !== "string" || (d.estado !== "reservado" && d.estado !== "listo") || typeof d.hasta !== "number") return null;
  return d as OperacionIdempotente;
}

export function leerReserva(datos: unknown): ReservaLibreta | null {
  const d = datos as Partial<ReservaLibreta> | undefined;
  if (!d || typeof d.ownerUid !== "string" || typeof d.key !== "string" || !Number.isFinite(d.hasta) || !Number.isSafeInteger(d.monto) || (d.monto ?? -1) < 0) {
    return null;
  }
  return d as ReservaLibreta;
}
