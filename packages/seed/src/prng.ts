/**
 * PRNG determinista (mulberry32). El seed nunca usa Math.random: dos corridas
 * con la misma semilla producen exactamente los mismos datos.
 */
export interface Prng {
  /** Flotante en [0, 1). */
  siguiente(): number;
  /** Entero en [min, max] (ambos incluidos). */
  entero(min: number, max: number): number;
  /** Elemento al azar de una lista no vacía. */
  elegir<T>(lista: readonly T[]): T;
  /** Cadena de `largo` caracteres tomados de `alfabeto`. */
  cadena(largo: number, alfabeto?: string): string;
}

export const SEMILLA_SEED = 0x6b75_6164; // "kuad"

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
    cadena(largo: number, alfabeto = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"): string {
      let s = "";
      for (let i = 0; i < largo; i++) s += alfabeto[entero(0, alfabeto.length - 1)];
      return s;
    },
  };
}
