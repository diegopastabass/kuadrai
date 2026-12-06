/**
 * T-48: evasión del detector de estafas y de la redacción de datos bancarios con
 * Unicode. El texto de WhatsApp es dato no confiable: un estafador puede escribir
 * los dígitos en ancho completo (“１２３…”), con dígitos de otro alfabeto o
 * meter caracteres invisibles (U+200B, U+2060, U+00AD) entre letras y números.
 * Nada de eso puede apagar una señal ni dejar una cuenta sin tapar en la
 * conversación guardada. Datos 100 % sintéticos.
 */
import { describe, expect, it } from "vitest";
import { detectarFraudeWhatsApp, redactarDatosBancarios } from "./fraude";

const CUENTA = "009876543217";
const RUT = "15.432.987-6";

/** Variantes de un texto con dígitos o letras disfrazados. */
const anchoCompleto = (s: string) => s.replace(/[0-9]/g, (d) => String.fromCodePoint(0xff10 + Number(d)));
const arabigoOriental = (s: string) => s.replace(/[0-9]/g, (d) => String.fromCodePoint(0x0660 + Number(d)));
const devanagari = (s: string) => s.replace(/[0-9]/g, (d) => String.fromCodePoint(0x0966 + Number(d)));
const matematicoNegrita = (s: string) => s.replace(/[0-9]/g, (d) => String.fromCodePoint(0x1d7ce + Number(d)));
const conInvisibles = (s: string, inv: string) => [...s].join(inv);

const DISFRACES: Array<[string, (s: string) => string]> = [
  ["ancho completo", anchoCompleto],
  ["arábigo oriental", arabigoOriental],
  ["devanagari", devanagari],
  ["matemático negrita", matematicoNegrita],
  ["espacio de ancho cero (U+200B)", (s) => conInvisibles(s, "\u200b")],
  ["unión de palabras (U+2060)", (s) => conInvisibles(s, "\u2060")],
  ["guion blando (U+00AD)", (s) => conInvisibles(s, "\u00ad")],
  ["marca de dirección (U+200E)", (s) => conInvisibles(s, "\u200e")],
  ["grafema combinante invisible (U+034F)", (s) => conInvisibles(s, "\u034f")],
  ["selector de variante (U+FE0F)", (s) => conInvisibles(s, "\ufe0f")],
  ["relleno Hangul (U+3164)", (s) => conInvisibles(s, "\u3164")],
  ["digitos en circulo", (s) => s.replace(/\d/g, (d) => (d === "0" ? "\u24ea" : String.fromCodePoint(0x245f + Number(d))))],
  ["superindices", (s) => s.replace(/\d/g, (d) => "\u2070\u00b9\u00b2\u00b3\u2074\u2075\u2076\u2077\u2078\u2079"[Number(d)]!)],
];

/** Dígitos ASCII que quedan en el texto, sin importar cómo se escribieron. */
const digitosVisibles = (s: string) => s.normalize("NFKC").replace(/[\p{Cf}\u115F\u1160\u3164\uFFA0\u2800]/gu, "").replace(/\p{Nd}/gu, "0").replace(/\D/g, "");

describe("detector: los disfraces Unicode no apagan señales", () => {
  for (const [nombre, disfrazar] of DISFRACES) {
    it(`número de cuenta en ${nombre} → datos_bancarios`, () => {
      const r = detectarFraudeWhatsApp({ texto: `Hola, deposita acá: ${disfrazar(CUENTA)}` });
      expect(r.senales).toContain("datos_bancarios");
      expect(r.sospechoso).toBe(true);
    });
  }

  it.each([
    ["urgencia", "urgente"],
    ["cambio_cuenta", "cambié de cuenta"],
    ["comprobante", "comprobante"],
  ] as const)("palabra clave de %s partida con caracteres invisibles", (senal, palabra) => {
    for (const inv of ["\u200b", "\u2060", "\u00ad", "\u200d"]) {
      const r = detectarFraudeWhatsApp({ texto: `Oye ${conInvisibles(palabra, inv)} por favor` });
      expect(r.senales, `${senal} con U+${inv.codePointAt(0)!.toString(16)}`).toContain(senal);
    }
  });

  it("una venta normal con emojis y tildes sigue sin alerta", () => {
    expect(detectarFraudeWhatsApp({ texto: "véndele 3 tortas 🎂 a la Sra. Ana a $12.000 c/u 😊" }).sospechoso).toBe(false);
    expect(detectarFraudeWhatsApp({ texto: "véndele 3 tortas a la Sra. Ana a $１２.０００ c/u" }).sospechoso).toBe(false);
  });
});

describe("detector: montos", () => {
  it('un "$" delante de 12 dígitos no esconde una cuenta', () => {
    expect(detectarFraudeWhatsApp({ texto: "deposita a $ 009876543217" }).senales).toContain("datos_bancarios");
  });
});

describe("redacción: ninguna cuenta ni RUT queda legible en la conversación", () => {
  for (const [nombre, disfrazar] of DISFRACES) {
    it(`cuenta y RUT en ${nombre} quedan tapados`, () => {
      const texto = `Mi cuenta es ${disfrazar(CUENTA)} y mi RUT ${disfrazar(RUT)}`;
      const red = redactarDatosBancarios(texto);
      // Ninguna secuencia de 6 o más dígitos (en cualquier alfabeto) sobrevive.
      expect(digitosVisibles(red)).not.toMatch(/\d{6,}/);
      expect(red).toContain("••••");
    });
  }

  it("conserva el monto de la venta y el texto común (con emojis)", () => {
    expect(redactarDatosBancarios("véndele 3 tortas 🎂 a $12.000 c/u")).toBe("véndele 3 tortas 🎂 a $12.000 c/u");
    expect(redactarDatosBancarios(`transfiere a ${CUENTA} 🙏`)).toBe("transfiere a •••• 🙏");
  });
});
