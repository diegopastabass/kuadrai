/**
 * Detector DETERMINISTA de mensajes de WhatsApp sospechosos (T-45, HU-FRA-03,
 * RF-FRA-05). Sin LLM, puro y sin reloj.
 *
 * Señales:
 * - `urgencia`: "urgente", "ahora ya", "último aviso", "hoy mismo"…
 * - `cambio_cuenta`: "cambié de cuenta", "nueva cuenta", "transfiere a esta cuenta"…
 * - `datos_bancarios`: tipo de cuenta, "n° de cuenta", RUT o una secuencia larga de dígitos;
 * - `comprobante`: imagen o documento adjunto, o "comprobante", "ya te transferí"…
 *
 * El resultado NUNCA lleva el texto: solo códigos. El resumen de la alerta se
 * arma con textos fijos por señal. El texto se trata como dato (RF-AGE-07):
 * detectar no ejecuta nada.
 */
import type { SenalWa } from "./tipos";
import { SENALES_WA } from "./tipos";

const sinTildes = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const DIGITO_DECIMAL = /\p{Nd}/u;

/** Valor (0–9) de un dígito decimal Unicode: Unicode los codifica en tramos contiguos de 10, del 0 al 9. */
function valorDigito(cp: number): number {
  let inicio = cp;
  // Tramos vecinos (p. ej. los dígitos matemáticos, 5 tramos seguidos) también son múltiplos de 10.
  for (let i = 0; i < 100 && DIGITO_DECIMAL.test(String.fromCodePoint(inicio - 1)); i++) inicio--;
  return (cp - inicio) % 10;
}

/**
 * T-48: el texto es dato no confiable. Antes de detectar o redactar se quitan los
 * caracteres de formato invisibles (`\p{Cf}`: U+200B, U+200D, U+2060, U+00AD,
 * U+200E, U+FEFF…) y todo dígito decimal Unicode (ancho completo, arábigo,
 * devanagari, matemático…) pasa a su dígito ASCII. Si no, “１２３…” o
 * “1\u200b2\u200b3…” esquivan las señales y la redacción.
 */
export function normalizarDigitosEInvisibles(texto: string): string {
  return (
    texto
      .replace(/\p{Cf}/gu, "")
      .replace(RELLENOS_INVISIBLES, "")
      .replace(/\p{Nd}/gu, (d) => (d >= "0" && d <= "9" ? d : String(valorDigito(d.codePointAt(0)!))))
      // Marcas combinantes tras un dígito o separador (U+034F, U+FE0F, U+20E3…) no cortan la secuencia.
      .replace(/(?<=[\d.\s-])\p{M}+/gu, "")
  );
}

/** Rellenos Hangul y Braille en blanco: son letras o símbolos (no `Cf`), pero se ven vacíos. */
const RELLENOS_INVISIBLES = /[\u115F\u1160\u3164\uFFA0\u2800]/gu;

/** Monto con forma plausible: "$1.200.000", "$ 15000" (hasta 9 dígitos, sin decimales largos). */
const RE_MONTO = /\$\s?(?:\d{1,3}(?:\.\d{3}){1,2}|\d{1,9})(?![\d.,]*\d)/g;

const RE_URGENCIA =
  /\b(?:urgente\w*|urgencia|ahora ya|ya mismo|ahora mismo|de inmediato|inmediat\w*|ultimo aviso|hoy mismo|lo antes posible|cuanto antes|apurate|apurese|rapidito|sin falta|se vence hoy)\b/;
const RE_CAMBIO_CUENTA =
  /\b(?:cambie (?:de |mi )?cuenta|cambio (?:de |mi )?cuenta|nueva cuenta|cuenta nueva|otra cuenta|mi cuenta (?:es|ahora)|esta (?:es mi )?cuenta|a esta cuenta|(?:deposit|transfi?er)\w* a (?:esta|la siguiente|otra|mi nueva)|nuevos datos (?:bancarios|de transferencia)|datos (?:bancarios )?nuevos)\b/;
const RE_DATOS_BANCARIOS =
  /\b(?:cuenta (?:corriente|vista|rut|de ahorro|ahorro)|cta\.? ?(?:cte|corriente|vista)|n(?:ro|umero|°|º)\.? (?:de )?cuenta|datos (?:bancarios|de transferencia)|banco (?:estado|de chile|santander|bci|itau|scotiabank|security|falabella|ripley|bice|internacional|consorcio))\b/;
const RE_RUT = /\b\d{1,2}\.?\d{3}\.?\d{3}-[\dk]\b/;
const RE_DIGITOS_LARGOS = /\d{7,}/;
const RE_COMPROBANTE =
  /\b(?:comprobante\w*|voucher|pantallazo|captura|screenshot|ya te (?:transferi|deposite|pague)|ya (?:transferi|deposite|pague)|transferencia (?:realizada|hecha|exitosa|lista))\b/;

export interface ResultadoFraude {
  sospechoso: boolean;
  senales: SenalWa[];
  severidad: "media" | "alta";
}

export function detectarFraudeWhatsApp(entrada: { texto?: string | undefined; adjunto?: "imagen" | "documento" | undefined }): ResultadoFraude {
  const senales = new Set<SenalWa>();
  const base = typeof entrada.texto === "string" ? normalizarDigitosEInvisibles(entrada.texto.slice(0, 4096)) : "";
  // Se revisa el texto tal cual (sin invisibles) y su forma NFKC (letras de ancho completo,
  // ligaduras…): una señal en cualquiera de las dos cuenta. La forma tal cual conserva "nº".
  for (const variante of new Set([base, base.normalize("NFKC")])) {
    const t = sinTildes(variante).replace(/\s+/g, " ");
    // Para dígitos: se quitan espacios y guiones entre números ("1234 5678" o "12-345-678").
    // Los montos con "$" ("$1.200.000") no cuentan como número de cuenta.
    const compacto = t.replace(RE_MONTO, " ").replace(/(?<=\d)[\s.-]+(?=\d)/g, "");
    if (RE_URGENCIA.test(t)) senales.add("urgencia");
    if (RE_CAMBIO_CUENTA.test(t)) senales.add("cambio_cuenta");
    if (RE_DATOS_BANCARIOS.test(t) || RE_RUT.test(t) || RE_DIGITOS_LARGOS.test(compacto)) senales.add("datos_bancarios");
    if (RE_COMPROBANTE.test(t)) senales.add("comprobante");
  }
  if (entrada.adjunto !== undefined) senales.add("comprobante");
  const lista = (["urgencia", "cambio_cuenta", "datos_bancarios", "comprobante"] as const).filter((s) => senales.has(s));
  const alta = senales.has("cambio_cuenta") || (senales.has("datos_bancarios") && senales.has("urgencia")) || lista.length >= 3;
  return { sospechoso: lista.length > 0, senales: lista, severidad: alta ? "alta" : "media" };
}

/** Resumen de la alerta (≤ 300): solo señales con textos fijos. Nunca el texto ni datos bancarios. */
export function resumenAlertaWhatsApp(senales: readonly SenalWa[]): string {
  const nombres = senales.map((s) => SENALES_WA[s].toLowerCase()).join(", ");
  return `Mensaje de WhatsApp con señales de estafa (${nombres}). No pagues, no cambies datos de cuenta y no despaches sin confirmar por otro canal.`.slice(0, 300);
}

/** Advertencia que se responde por el chat. Textos fijos. */
export function advertenciaWhatsApp(senales: readonly SenalWa[]): string {
  const partes = ["⚠️ Ojo: este mensaje tiene señales de estafa."];
  if (senales.includes("urgencia")) partes.push("Te apuran: los estafadores usan la urgencia para que no alcances a revisar.");
  if (senales.includes("cambio_cuenta") || senales.includes("datos_bancarios")) {
    partes.push("Piden pagar a una cuenta nueva o traen datos bancarios: confirma por otro canal (llamada o en persona) antes de pagar.");
  }
  if (senales.includes("comprobante")) partes.push("Un comprobante o captura no prueba el pago: revisa que la plata aparezca en tu cuenta o en Payku antes de despachar.");
  partes.push("kuadrAI no paga ni cambia cuentas por WhatsApp. Dejamos una alerta en la app.");
  return partes.join(" ");
}

/**
 * Para guardar en la conversación del dueño (sellado): reemplaza secuencias de 6
 * o más dígitos y RUT por "••••" (minimización de datos bancarios). Se aplica a
 * TODO entrante (T-45b). Los montos con "$" ("$1.200.000") se conservan, como en
 * el detector: son el precio de la venta, no una cuenta.
 */
export function redactarDatosBancarios(texto: string): string {
  // Solo se conservan montos con forma plausible ("$1.200.000", "$ 15000"): hasta
  // 9 dígitos, sin decimales largos. "$ 12345678901" o "$1.000,123456789" se tapan.
  const montos: string[] = [];
  // T-48: NFKC (dígitos en círculo, superíndices), sin invisibles ni marcas y con dígitos ASCII.
  const protegido = normalizarDigitosEInvisibles(texto.normalize("NFKC")).replace(RE_MONTO, (m) => {
    montos.push(m);
    return `\u0000${montos.length - 1}\u0000`;
  });
  const redactado = protegido
    .replace(/\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b/g, "••••")
    .replace(/\d(?:[\s.-]?\d){5,}/g, "••••");
  return redactado.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => montos[Number(i)] ?? "••••");
}
