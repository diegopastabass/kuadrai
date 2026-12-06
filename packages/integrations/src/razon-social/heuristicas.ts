import type { ResultadoRazonSocial } from "@kuadrai/shared";

/** Fuente de un candidato (enum `FuenteRazonSocialSchema` del contrato). */
export type FuenteRazonSocial = ResultadoRazonSocial["fuente"];

/**
 * Heurísticas puras para sugerir la RAZÓN SOCIAL (no el nombre de fantasía) de
 * un RUT a partir de los datos propios del usuario (T-41). No consultan nada
 * externo ni inventan nombres: solo ordenan y ponderan lo que ya existe.
 */

/** Un nombre visto en una fuente para el RUT buscado. */
export interface CandidatoRazonSocial {
  nombre: string;
  fuente: FuenteRazonSocial;
  /** Instante (ms) de la última actualización del registro, para desempatar. */
  actualizadoEn?: number;
}

export type SugerenciaRazonSocial = Omit<ResultadoRazonSocial, "rut">;

/** Largo máximo de la razón social (contrato `ResultadoRazonSocialSchema`). */
export const MAX_RAZON_SOCIAL = 120;
const MAX_AVISO = 200;
const MAX_AVISOS = 5;

/**
 * Peso base de cada fuente (0–100). El RCV viene del SII, así que su nombre es
 * el registrado; una contraparte la pudo escribir el usuario con el nombre de
 * fantasía. La fuente oficial no está implementada (TODO legal).
 */
export const PESO_FUENTE: Record<FuenteRazonSocial, number> = {
  fuente_oficial: 90,
  documento_rcv: 70,
  usuario: 70,
  contraparte: 60,
  documento_emitido: 55,
};

/** Tope de confianza con datos propios: nunca es 100 % sin fuente oficial. */
const TOPE_DATOS_PROPIOS = 95;
const BONO_FUENTE_EXTRA = 10;
const BONO_OCURRENCIA_EXTRA = 5;
const MAX_OCURRENCIAS_CON_BONO = 2;
const CASTIGO_FANTASIA = 30;
const CASTIGO_CONFLICTO = 25;

export const AVISO_FANTASIA =
  "Parece un nombre de fantasía: no termina en SpA, Ltda., S.A. ni E.I.R.L. Revisa la razón social tal como aparece en el SII.";

/** Sufijos legales al final del nombre (comparados sin puntos y en minúsculas). */
const SUFIJOS_FINALES = new Set(["spa", "sa", "ltda", "limitada", "eirl"]);
/** Palabras que indican sociedad en cualquier posición. */
const PALABRAS_SOCIETARIAS = new Set(["sociedad", "cía", "cia"]);

function tokens(nombre: string): string[] {
  return nombre
    .normalize("NFC")
    .replace(/[,;()]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** Clave de un token: minúsculas y sin puntos ("S.p.A." → "spa", "Cía." → "cía"). */
const claveToken = (t: string) => t.toLowerCase().replace(/\./g, "");

/**
 * true si el nombre tiene forma de razón social chilena: termina en SpA,
 * S.p.A., Ltda., Limitada, S.A., EIRL o E.I.R.L., o incluye "Sociedad…",
 * "Cía." o "y Cía.". Un nombre sin sufijo legal probablemente es de fantasía
 * (o de una persona natural).
 */
export function pareceRazonSocial(nombre: string): boolean {
  const ts = tokens(nombre).map(claveToken).filter(Boolean);
  if (ts.length < 2) return false; // un sufijo solo ("SpA") no es una razón social
  // También "S. A.", "S. p. A.", "E. I. R. L." escritos con espacios (queda al menos un token antes).
  for (let n = 1; n <= 4 && n < ts.length; n++) if (SUFIJOS_FINALES.has(ts.slice(-n).join(""))) return true;
  return ts.some((t, i) => PALABRAS_SOCIETARIAS.has(t) && (t === "sociedad" || i > 0));
}

/**
 * Normaliza sin inventar: Unicode NFC, sin caracteres de control, espacios
 * colapsados, sin espacios antes de "," o ".", y en MAYÚSCULAS (así figura la
 * razón social en el SII y en el RCV). No agrega ni quita palabras.
 */
export function normalizarRazonSocial(nombre: string): string {
  return (
    nombre
      .normalize("NFC")
      .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
      // Ancho cero y controles bidireccionales: harían que lo mostrado difiera de lo guardado.
      .replace(/[​-‏‪-‮⁠-⁩﻿]/g, "")
      .replace(/\s+/g, " ")
      .replace(/\s+([,.])/g, "$1")
      .trim()
      .toLocaleUpperCase("es-CL")
      .slice(0, MAX_RAZON_SOCIAL)
      .trim()
  );
}

const SINONIMOS_SUFIJO: Record<string, string> = { limitada: "ltda", spa: "spa", sa: "sa", ltda: "ltda", eirl: "eirl" };

/**
 * Clave de comparación entre fuentes: sin tildes, sin puntos ni comas, en
 * minúsculas y con el sufijo legal canónico ("LIMITADA" = "Ltda.",
 * "S.p.A." = "SpA", "S. A." = "S.A."). Solo para agrupar, nunca se muestra.
 */
export function claveComparacion(nombre: string): string {
  const ts = tokens(normalizarRazonSocial(nombre).normalize("NFD").replace(/[̀-ͯ]/g, ""))
    .map(claveToken)
    .filter(Boolean)
    .map((t) => (t === "&" ? "y" : t));
  // Une sufijos escritos con espacios ("s a" → "sa", "e i r l" → "eirl").
  for (const n of [4, 3, 2]) {
    if (ts.length > n && SUFIJOS_FINALES.has(ts.slice(-n).join(""))) ts.splice(-n, n, ts.slice(-n).join(""));
  }
  const ultimo = ts.at(-1);
  if (ultimo && SINONIMOS_SUFIJO[ultimo]) ts[ts.length - 1] = SINONIMOS_SUFIJO[ultimo];
  return ts.join(" ");
}

function recortar(texto: string, max: number): string {
  return texto.length <= max ? texto : `${texto.slice(0, max - 1)}…`;
}

interface Grupo {
  clave: string;
  /** Nombre a mostrar: el de la fuente de más peso (y más reciente). */
  nombre: string;
  fuente: FuenteRazonSocial;
  fuentes: Set<FuenteRazonSocial>;
  ocurrencias: number;
  actualizadoEn: number;
  esRazonSocial: boolean;
  puntaje: number;
}

/**
 * Combina los candidatos de todas las fuentes para un mismo RUT:
 * - agrupa los nombres equivalentes (`claveComparacion`);
 * - pondera la fuente de más peso, +10 por cada fuente distinta que coincide y
 *   +5 por ocurrencia repetida (hasta 2);
 * - baja la confianza si el ganador parece nombre de fantasía (sin sufijo legal)
 *   y prefiere una razón social cuando también existe;
 * - avisa (y baja la confianza) si hay dos razones sociales distintas.
 * Devuelve null si no hay ningún nombre utilizable.
 */
export function combinarCandidatos(candidatos: readonly CandidatoRazonSocial[]): SugerenciaRazonSocial | null {
  const grupos = new Map<string, Grupo>();
  for (const c of candidatos) {
    const nombre = normalizarRazonSocial(c.nombre ?? "");
    const clave = claveComparacion(nombre);
    if (!nombre || !clave) continue;
    const ts = c.actualizadoEn ?? 0;
    const g = grupos.get(clave);
    if (!g) {
      grupos.set(clave, {
        clave,
        nombre,
        fuente: c.fuente,
        fuentes: new Set([c.fuente]),
        ocurrencias: 1,
        actualizadoEn: ts,
        esRazonSocial: pareceRazonSocial(nombre),
        puntaje: 0,
      });
      continue;
    }
    g.ocurrencias++;
    g.fuentes.add(c.fuente);
    const masPeso = PESO_FUENTE[c.fuente] > PESO_FUENTE[g.fuente];
    if (masPeso || (PESO_FUENTE[c.fuente] === PESO_FUENTE[g.fuente] && ts > g.actualizadoEn)) {
      g.nombre = nombre;
      g.fuente = c.fuente;
    }
    g.actualizadoEn = Math.max(g.actualizadoEn, ts);
  }
  if (grupos.size === 0) return null;

  for (const g of grupos.values()) {
    const extrasFuente = g.fuentes.size - 1;
    const extrasOcurrencia = Math.min(MAX_OCURRENCIAS_CON_BONO, g.ocurrencias - g.fuentes.size);
    const pesoMax = Math.max(...[...g.fuentes].map((f) => PESO_FUENTE[f]));
    g.puntaje = pesoMax + BONO_FUENTE_EXTRA * extrasFuente + BONO_OCURRENCIA_EXTRA * extrasOcurrencia - (g.esRazonSocial ? 0 : CASTIGO_FANTASIA);
  }

  const ordenados = [...grupos.values()].sort(
    (a, b) => Number(b.esRazonSocial) - Number(a.esRazonSocial) || b.puntaje - a.puntaje || b.actualizadoEn - a.actualizadoEn || a.clave.localeCompare(b.clave),
  );
  const ganador = ordenados[0]!;
  const avisos: string[] = [];
  let confianza = ganador.puntaje;

  if (!ganador.esRazonSocial) avisos.push(AVISO_FANTASIA);

  const razonesSociales = ordenados.filter((g) => g.esRazonSocial);
  if (razonesSociales.length > 1) {
    confianza -= CASTIGO_CONFLICTO;
    const otra = razonesSociales[1]!;
    avisos.push(
      recortar(
        `Hay dos razones sociales distintas para este RUT en tus datos: «${recortar(ganador.nombre, 60)}» y «${recortar(otra.nombre, 60)}». Confírmala en el SII.`,
        MAX_AVISO,
      ),
    );
  }

  const fantasias = ordenados.filter((g) => g !== ganador && !g.esRazonSocial);
  if (ganador.esRazonSocial && fantasias.length > 0) {
    avisos.push(recortar(`También aparece como «${recortar(fantasias[0]!.nombre, 60)}», que parece nombre de fantasía.`, MAX_AVISO));
  }

  const tope = ganador.fuentes.has("fuente_oficial") ? 100 : TOPE_DATOS_PROPIOS;
  return {
    razonSocial: ganador.nombre,
    fuente: ganador.fuente,
    confianza: Math.max(0, Math.min(tope, Math.round(confianza))),
    avisos: avisos.slice(0, MAX_AVISOS),
  };
}
