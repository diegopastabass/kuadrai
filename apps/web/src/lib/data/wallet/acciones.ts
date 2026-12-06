"use server";

/**
 * Server Actions de "Pagar con wallet" (ADR-0008, T-44c). Firmas fijas: las
 * consume la interfaz según `tipos.ts` y docs/wallet-frontend.md.
 *
 * La lógica vive en `servidor.ts` (sesión, reautenticación, verificaciones,
 * firma de un solo uso, reserva y envío). No hay acción ni tool de agente que
 * pague sin la firma humana: `confirmarPagoWallet` es el ÚNICO camino a
 * `crearPayout` y exige la firma emitida por `prepararPagoWallet`.
 */
import "server-only";
import { refresh } from "next/cache";
import { z } from "zod";
import { confirmarPagoWalletDeSesion, prepararPagoWalletDeSesion, reconsultarPagoWalletDeSesion } from "./servidor";
import type { ResultadoConfirmarWallet, ResultadoPrepararWallet, ResultadoReconsultarWallet } from "./tipos";

/**
 * Entradas (T-44d): Zod antes de todo. Una entrada que no calza llega al
 * servidor como `null`, que igual exige sesión y responde con el mismo código
 * que un id o una firma inexistentes (sin oráculo). La firma inválida además
 * pasa por el rate limit y la auditoría del servidor.
 */
const IdEntradaSchema = z.string().regex(/^[A-Za-z0-9_-]{1,50}$/);
const FirmaEntradaSchema = z
  .string()
  .max(2048)
  .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);

const id = (x: unknown) => {
  const r = IdEntradaSchema.safeParse(x);
  return r.success ? r.data : null;
};

export async function prepararPagoWallet(preparedPaymentId: string): Promise<ResultadoPrepararWallet> {
  return prepararPagoWalletDeSesion(id(preparedPaymentId));
}

export async function confirmarPagoWallet(firma: string): Promise<ResultadoConfirmarWallet> {
  const entrada = FirmaEntradaSchema.safeParse(firma);
  const r = await confirmarPagoWalletDeSesion(entrada.success ? entrada.data : null);
  // Con cualquier resultado que cambie la pantalla (payout creado o pago devuelto a revisión).
  if (r.ok || r.codigo === "cuenta_cambio") refresh();
  return r;
}

export async function reconsultarPagoWallet(payoutId: string): Promise<ResultadoReconsultarWallet> {
  const r = await reconsultarPagoWalletDeSesion(id(payoutId));
  if (r.ok) refresh();
  return r;
}
