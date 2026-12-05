/**
 * PRNG determinista para el mock del SII. Nunca Math.random: el mismo uid y el
 * mismo período producen exactamente los mismos documentos (idempotencia de la
 * sincronización).
 */
export interface Prng {
  /** Flotante en [0, 1). */
  siguiente(): number;
  /** Entero en [min, max] (ambos incluidos). */
  entero(min: number, max: number): number;
  /** Elemento al azar de una lista no vacía. */
  elegir<T>(lista: readonly T[]): T;
  /** true con probabilidad `p`. */
  probabilidad(p: number): boolean;
}

/** mulberry32: rápido, 32 bits, suficiente para datos sintéticos (no criptográfico). */
export function mulberry32(semilla: number): Prng {
  let a = semilla >>> 0;
  const siguiente = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const entero = (min: number, max: number): number => min + Math.floor(siguiente() * (max - min + 1));
  return {
    siguiente,
    entero,
    elegir<T>(lista: readonly T[]): T {
      if (lista.length === 0) throw new RangeError("Lista vacía");
      return lista[entero(0, lista.length - 1)] as T;
    },
    probabilidad(p: number): boolean {
      return siguiente() < p;
    },
  };
}

/** FNV-1a de 32 bits: semilla estable a partir de un texto (uid + período). */
export function semillaDe(texto: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
