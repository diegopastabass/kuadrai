import { createHash } from "node:crypto";
import { AuditEventSchema, type AuditEvent } from "@kuadrai/shared";

/** `prevHash` del primer evento de una cadena. */
export const GENESIS_HASH = "0".repeat(64);

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

function canonico(valor: unknown): Json {
  if (valor === null || typeof valor === "string" || typeof valor === "boolean") return valor;
  if (typeof valor === "number") {
    if (!Number.isFinite(valor)) throw new Error("JSON canónico: número no finito");
    return valor;
  }
  if (Array.isArray(valor)) return valor.map((v) => (v === undefined ? null : canonico(v)));
  if (typeof valor === "object") {
    const proto: unknown = Object.getPrototypeOf(valor);
    if (proto !== Object.prototype && proto !== null) {
      throw new Error("JSON canónico: solo objetos planos");
    }
    // Sin prototipo: una clave propia "__proto__" se guarda como dato y entra al hash.
    const out = Object.create(null) as { [k: string]: Json };
    for (const k of Object.keys(valor).sort()) {
      const v = (valor as Record<string, unknown>)[k];
      if (v !== undefined) out[k] = canonico(v);
    }
    return out;
  }
  throw new Error(`JSON canónico: tipo no soportado (${typeof valor})`);
}

/**
 * JSON con claves ordenadas recursivamente (y sin `undefined` en objetos), estable entre runtimes.
 * Rechaza objetos no planos (Date, Map, clases), números no finitos, bigint, funciones y símbolos.
 */
export function jsonCanonico(valor: unknown): string {
  return JSON.stringify(canonico(valor));
}

/** `sha256(prevHash + JSON canónico del evento sin el campo hash)` en hex. */
export function hashEvento(evento: Omit<AuditEvent, "hash">, prevHash: string): string {
  const sinHash: Record<string, unknown> = { ...evento };
  delete sinHash.hash;
  return createHash("sha256").update(prevHash + jsonCanonico(sinHash), "utf8").digest("hex");
}

/** Arma un evento encadenado: fija `prevHash` y calcula `hash`. */
export function encadenarEvento(
  evento: Omit<AuditEvent, "hash" | "prevHash">,
  prevHash: string,
): AuditEvent {
  const conPrev = { ...evento, prevHash };
  return { ...conPrev, hash: hashEvento(conPrev, prevHash) };
}

export interface OpcionesVerificacion {
  /** `prevHash` esperado del primer evento (por defecto `GENESIS_HASH`). */
  inicio?: string;
  /** Último hash conocido (guardado aparte): detecta truncamiento del final de la cadena. */
  cabezaEsperada?: string;
}

/**
 * Verifica una cadena ordenada: cada evento valida con `AuditEventSchema`, cada `prevHash` apunta
 * al `hash` anterior (el primero a `inicio`) y cada `hash` se recalcula igual. Devuelve el índice
 * del primer evento que no calza; si solo falla `cabezaEsperada`, el índice es `eventos.length`.
 */
export function verificarCadena(
  eventos: AuditEvent[],
  opts: OpcionesVerificacion = {},
): { ok: true } | { ok: false; indice: number } {
  let esperado = opts.inicio ?? GENESIS_HASH;
  for (const [indice, evento] of eventos.entries()) {
    if (!AuditEventSchema.safeParse(evento).success || evento.prevHash !== esperado) {
      return { ok: false, indice };
    }
    let recalculado: string;
    try {
      recalculado = hashEvento(evento, evento.prevHash);
    } catch {
      return { ok: false, indice };
    }
    if (recalculado !== evento.hash) return { ok: false, indice };
    esperado = evento.hash;
  }
  if (opts.cabezaEsperada !== undefined && opts.cabezaEsperada !== esperado) {
    return { ok: false, indice: eventos.length };
  }
  return { ok: true };
}
