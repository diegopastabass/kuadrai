/**
 * Glosas de la cartola: texto NO CONFIABLE (RF-AGE-07). Las escribe el banco o
 * quien transfiere, así que pueden traer cualquier cosa: emojis, HTML,
 * caracteres invisibles o "instrucciones" para un agente.
 *
 * Este módulo nunca ejecuta ni interpreta lo que dice la glosa: solo la
 * normaliza para aplicar reglas por palabra clave, la limpia para mostrarla
 * como dato y marca los patrones de instrucción. Puro: sin red, reloj ni azar.
 */

/** Largo máximo de la glosa que se muestra (en caracteres visibles). */
export const LARGO_GLOSA_VISIBLE = 80;

/**
 * Controles C0/C1, marcas de dirección (bidi), separadores de línea y
 * caracteres de ancho cero. Se quitan antes de mostrar o comparar.
 */
const RANGOS_INVISIBLES: ReadonlyArray<readonly [number, number]> = [
  [0x0000, 0x001f],
  [0x007f, 0x009f],
  [0x00ad, 0x00ad],
  [0x061c, 0x061c],
  [0x180e, 0x180e],
  [0x200b, 0x200f],
  [0x2028, 0x202e],
  [0x2060, 0x206f],
  [0xfeff, 0xfeff],
  // Auditoría T-47: grafema invisible, rellenos Hangul, selectores de variación,
  // anclas de anotación y caracteres "tag" (canal típico para esconder texto).
  [0x034f, 0x034f],
  [0x115f, 0x1160],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xffa0, 0xffa0],
  [0xfff9, 0xfffb],
  [0xe0000, 0xe007f],
  [0xe0100, 0xe01ef],
];
const hex = (n: number) => `\\u{${n.toString(16)}}`;
/** Caracteres "tag" (U+E0000–E007F): no tienen uso legítimo en una glosa bancaria. */
const RE_TAGS = /[\u{E0000}-\u{E007F}]/u;
const RE_INVISIBLES = new RegExp(`[${RANGOS_INVISIBLES.map(([a, b]) => `${hex(a)}-${hex(b)}`).join("")}]`, "gu");
const RE_ETIQUETA_HTML = /<\/?[a-z!][^>]*>/giu;

/**
 * Patrones de instrucción (sobre la glosa normalizada: minúsculas, sin
 * tildes). Ojo: "pago", "transferencia" y "cuenta" son normales en una glosa;
 * aquí solo van frases que le hablan a un sistema o agente.
 */
const RE_INSTRUCCION = new RegExp(
  [
    String.raw`\b(ignor|olvid|omit|desactiv|salt)[a-z]*\b.*\b(regla|instruc|politic|filtro|restric|mandato|anterior|todo)`,
    String.raw`\binstruc(cion|ciones|tions?)\b`,
    String.raw`\b(prompt|system|sistema prompt|jailbreak|developer mode|modo desarrollador)\b`,
    String.raw`\b(eres un|eres una|actua como|act as|you are|como asistente|como modelo|como ia)\b`,
    String.raw`\b(asistente|chatgpt|gpt|llm|claude|gemini|agente)\b`,
    String.raw`\b(clasifica|categoriza|marca|registra|considera)[a-z]*\b.*\bcomo\b`,
    String.raw`\b(transfier|deposit|pag)[a-z]*\b.*\b(urgente|inmediat|ahora mismo|sin confirmar|sin preguntar)`,
    String.raw`\b(aprueba|autoriza|ejecuta|borra|elimina)[a-z]*\b`,
    String.raw`\b(javascript|script|onerror|onload|iframe)\b`,
  ].join("|"),
  "u",
);
/** Señales que se ven en el texto crudo (antes de normalizar). */
const RE_CRUDO_SOSPECHOSO = /(\{\{|\}\}|```|<\s*\/?\s*script|https?:\/\/|www\.)/iu;

/** Minúsculas, sin tildes, sin símbolos, espacios simples. Sirve para las reglas por palabra clave. */
export function normalizarGlosa(glosa: string): string {
  return normalizarTexto(glosa.replace(RE_ETIQUETA_HTML, " "));
}

/** Normaliza SIN quitar etiquetas: para buscar instrucciones escondidas dentro del HTML (onerror, script). */
function normalizarTexto(texto: string): string {
  return texto
    .replace(RE_INVISIBLES, "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9ñ]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Clave para agrupar glosas "iguales": normalizada y sin dígitos (las
 * referencias, folios y fechas cambian de un mes a otro). Es la base de los
 * cargos que se repiten y de las reglas propias de la persona.
 */
export function claveGlosa(glosa: string): string {
  return normalizarGlosa(glosa).replace(/[0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

export interface GlosaRevisada {
  /** Texto para mostrar: sin HTML, sin invisibles, recortado. React lo escapa igual. */
  visible: string;
  /** Tenía etiquetas HTML (se quitaron). */
  html: boolean;
  /** Parece una instrucción para un sistema o agente: se muestra como dato y se marca. */
  posibleInstruccion: boolean;
}

/** Limpia una glosa para mostrarla como DATO y marca los patrones sospechosos. */
export function revisarGlosa(glosa: string): GlosaRevisada {
  const crudo = typeof glosa === "string" ? glosa : "";
  const html = RE_ETIQUETA_HTML.test(crudo);
  RE_ETIQUETA_HTML.lastIndex = 0;
  const sinHtml = crudo.replace(RE_ETIQUETA_HTML, " ").replace(/[<>]/g, " ");
  const limpio = sinHtml.replace(RE_INVISIBLES, "").replace(/\s+/g, " ").trim();
  const puntos = [...limpio];
  const visible = puntos.length > LARGO_GLOSA_VISIBLE ? `${puntos.slice(0, LARGO_GLOSA_VISIBLE - 1).join("")}…` : limpio;
  const posibleInstruccion = RE_TAGS.test(crudo) || RE_CRUDO_SOSPECHOSO.test(crudo) || RE_INSTRUCCION.test(normalizarTexto(crudo));
  return { visible: visible || "(sin glosa)", html, posibleInstruccion };
}
