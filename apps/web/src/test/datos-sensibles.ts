/**
 * T-48: buscador GENÉRICO de datos sensibles para tests (puro, sin `server-only`).
 *
 * Recorre cualquier valor (auditoría, logs espiados de `console.*`, respuestas de
 * Server Actions, vistas, documentos) y devuelve los hallazgos. Busca por forma,
 * sin saber qué datos sembró el test:
 * - RUT con puntos o guion y DV módulo 11 válido (`15.432.987-6`, `15432987-6`);
 * - correos;
 * - celulares chilenos (`+56 9 1234 5678`, `56912345678`, `912345678`);
 * - firmas JWS/JWT (`eyJ…​.…​.…`) y firmas `sha256=<hex>` de webhooks;
 * - tokens `Bearer …`;
 * y además cualquier valor literal que el test le pase (número de cuenta, nombre,
 * código, firma…), también sin ceros a la izquierda y sin separadores.
 *
 * Los hashes hex, ids y timestamps no cuentan: los patrones exigen bordes que no
 * sean letras ni dígitos. Vive aquí porque es la carpeta del carril; puede pasar a
 * `src/test/` cuando el líder lo integre.
 */

export interface HallazgoSensible {
  tipo: "rut" | "email" | "telefono" | "jws" | "firma_webhook" | "bearer" | "literal";
  /** Fragmento enmascarado (nunca el dato completo, para que el reporte del test tampoco lo filtre). */
  muestra: string;
}

const RUT = /(?<![0-9A-Za-z.])(\d{1,2}(?:\.\d{3}){2}|\d{7,8})-([\dkK])(?![0-9A-Za-z])/g;
const RUT_CON_PUNTOS_SIN_GUION = /(?<![0-9A-Za-z.])(\d{1,2}(?:\.\d{3}){2})([\dkK])(?![0-9A-Za-z])/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const TELEFONO = /(?<![0-9A-Za-z])(?:\+?56[\s-]?)?9[\s-]?\d{4}[\s-]?\d{4}(?![0-9A-Za-z])/g;
const JWS = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;
const FIRMA_WEBHOOK = /sha256=[0-9a-fA-F]{64}/g;
const BEARER = /Bearer\s+[A-Za-z0-9._~+/-]{8,}/g;

function dvRut(cuerpo: string): string {
  let suma = 0;
  let factor = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) {
    suma += Number(cuerpo[i]) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const r = 11 - (suma % 11);
  return r === 11 ? "0" : r === 10 ? "K" : String(r);
}

const enmascarar = (s: string) => (s.length <= 4 ? "••••" : `${s.slice(0, 2)}••••${s.slice(-1)}`);

/** Serializa cualquier cosa a texto (incluye `Error`, `Map`, `Set` y ciclos). */
export function aTexto(valor: unknown): string {
  const vistos = new WeakSet<object>();
  return JSON.stringify(valor, (_k, v: unknown) => {
    if (v instanceof Error) return { name: v.name, message: v.message, stack: v.stack, cause: (v as { cause?: unknown }).cause };
    if (v instanceof Map) return Object.fromEntries(v);
    if (v instanceof Set) return [...v];
    if (typeof v === "bigint") return v.toString();
    if (typeof v === "object" && v !== null) {
      if (vistos.has(v)) return "[ciclo]";
      vistos.add(v);
    }
    return v;
  }) ?? String(valor);
}

/** Variantes de un literal que también se buscan: sin ceros a la izquierda y sin separadores. */
function variantes(literal: string): string[] {
  const out = new Set([literal]);
  const sinSeparadores = literal.replace(/[\s.-]/g, "");
  if (/^\d+[\dkK]?$/.test(sinSeparadores)) {
    out.add(sinSeparadores);
    out.add(sinSeparadores.replace(/^0+(?=\d)/, ""));
  }
  return [...out].filter((v) => v.length >= 4);
}

/**
 * Hallazgos en `valores`. `literales`: datos concretos del test que no deben
 * aparecer (cuenta, nombre, código…). `permitidos`: textos que sí pueden aparecer
 * aunque calcen con un patrón (p. ej. un correo sintético de sistema).
 */
export function buscarDatosSensibles(valores: readonly unknown[], opciones: { literales?: readonly string[]; permitidos?: readonly string[] } = {}): HallazgoSensible[] {
  const hallazgos: HallazgoSensible[] = [];
  const permitidos = new Set(opciones.permitidos ?? []);
  const agregar = (tipo: HallazgoSensible["tipo"], dato: string) => {
    if (!permitidos.has(dato)) hallazgos.push({ tipo, muestra: enmascarar(dato) });
  };
  for (const valor of valores) {
    const texto = typeof valor === "string" ? valor : aTexto(valor);
    for (const re of [RUT, RUT_CON_PUNTOS_SIN_GUION]) {
      for (const m of texto.matchAll(re)) {
        const cuerpo = m[1]!.replace(/\./g, "");
        if (dvRut(cuerpo) === m[2]!.toUpperCase()) agregar("rut", m[0]);
      }
    }
    for (const m of texto.matchAll(EMAIL)) agregar("email", m[0]);
    for (const m of texto.matchAll(TELEFONO)) agregar("telefono", m[0]);
    for (const m of texto.matchAll(JWS)) agregar("jws", m[0]);
    for (const m of texto.matchAll(FIRMA_WEBHOOK)) agregar("firma_webhook", m[0]);
    for (const m of texto.matchAll(BEARER)) agregar("bearer", m[0]);
    for (const literal of opciones.literales ?? []) {
      for (const v of variantes(literal)) if (texto.includes(v)) agregar("literal", v);
    }
  }
  return hallazgos;
}

/** Todo lo que recibieron los espías de `console.*` (argumentos de cada llamada). */
export function llamadasDeConsola(espias: ReadonlyArray<{ mock: { calls: unknown[][] } }>): unknown[] {
  return espias.flatMap((e) => e.mock.calls.flat());
}
