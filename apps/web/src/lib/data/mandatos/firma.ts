import "server-only";
import type { Mandate } from "@kuadrai/shared";
import { pepperTokens } from "@/lib/crypto/sealer";
import { derivarClaveMandato, firmarMandato, verificarFirmaMandato } from "@/lib/data/pagos/agentes";

/**
 * Firma JWS HS256 de mandatos con una subclave derivada de `pepperTokens()`
 * (patrón de `firmaNotificacion`): ligada al uid de la sesión y al contenido.
 */
type Firmable = Pick<Mandate, "id" | "ownerUid" | "operaciones" | "contraparteIds" | "maxPorOperacion" | "maxTotal" | "vigenteHasta" | "proposito" | "textoLegible" | "rangoNegociacion">;

export function firmarMandatoDeSesion(uid: string, mandato: Firmable, ahora: number): string {
  return firmarMandato(derivarClaveMandato(pepperTokens()), uid, mandato, ahora);
}

/** ¿La firma del mandato es válida para este uid? Falla cerrado ante cualquier error. */
export function firmaMandatoValida(uid: string, mandato: Firmable & Pick<Mandate, "firma">): boolean {
  try {
    return verificarFirmaMandato(derivarClaveMandato(pepperTokens()), mandato.firma, uid, mandato).ok;
  } catch {
    return false;
  }
}
