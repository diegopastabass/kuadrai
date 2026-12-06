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
import { confirmarPagoWalletDeSesion, prepararPagoWalletDeSesion, reconsultarPagoWalletDeSesion } from "./servidor";
import type { ResultadoConfirmarWallet, ResultadoPrepararWallet, ResultadoReconsultarWallet } from "./tipos";

export async function prepararPagoWallet(preparedPaymentId: string): Promise<ResultadoPrepararWallet> {
  return prepararPagoWalletDeSesion(preparedPaymentId);
}

export async function confirmarPagoWallet(firma: string): Promise<ResultadoConfirmarWallet> {
  const r = await confirmarPagoWalletDeSesion(firma);
  // Con cualquier resultado que cambie la pantalla (payout creado o pago devuelto a revisión).
  if (r.ok || r.codigo === "cuenta_cambio") refresh();
  return r;
}

export async function reconsultarPagoWallet(payoutId: string): Promise<ResultadoReconsultarWallet> {
  const r = await reconsultarPagoWalletDeSesion(payoutId);
  if (r.ok) refresh();
  return r;
}
