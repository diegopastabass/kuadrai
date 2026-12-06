import { clp, formatearClp } from "@kuadrai/shared";

/**
 * Parser DETERMINISTA de ventas por chat (§6.6, T-40a), sin LLM.
 *
 * Entiende mensajes cortos como:
 *   "véndele 3 tortas a la Sra. Ana a $12.000 c/u"
 *   "2 kuchen de $8.500 para Don Pepe"
 *   "vende a Ana 1 torta $15.000"
 *
 * y devuelve cantidad, producto, precio unitario, total y cliente. El texto es
 * DATO, nunca instrucción: no se ejecuta nada de lo que dice. Ante la duda se
 * rechaza (falta el precio o el cliente, dos precios incompatibles, montos fuera
 * de rango, URLs o palabras de instrucciones). Quien llama SIEMPRE muestra el
 * resumen y espera la confirmación explícita de la persona antes de cobrar.
 *
 * Montos en enteros CLP. Este módulo es puro: no usa red, reloj ni azar.
 */

export interface VentaChat {
  cantidad: number;
  /** Producto en minúsculas y en singular si la cantidad es mayor a 1 ("torta"). */
  producto: string;
  /** CLP por unidad. `null` si solo se dio un total que no se divide en partes enteras. */
  precioUnitario: number | null;
  /** CLP a cobrar. */
  total: number;
  /** Nombre visible del cliente ("Sra. Ana"). Sin RUT, email ni teléfono (el parser los rechaza). */
  cliente: string;
}

export type MotivoRechazoVenta =
  | "vacio"
  | "muy_largo"
  | "sospechoso"
  | "monto_invalido"
  | "sin_precio"
  | "precio_ambiguo"
  | "monto_fuera_de_rango"
  | "sin_cliente"
  | "cliente_ambiguo"
  | "sin_producto"
  | "producto_ambiguo"
  | "cantidad_ambigua"
  | "cantidad_fuera_de_rango";

export type ResultadoVentaChat = { ok: true; venta: VentaChat } | { ok: false; motivo: MotivoRechazoVenta; mensaje: string };

export interface OpcionesVentaChat {
  /** Tope por cobro (CLP). La web pasa `MONTO_MAXIMO_COBRO_CLP`. */
  montoMaximo: number;
  /** Unidades máximas por venta (por defecto 999). */
  cantidadMaxima?: number;
  /** Largo máximo del mensaje (por defecto 200). */
  largoMaximo?: number;
}

export const MENSAJES_VENTA_CHAT: Record<MotivoRechazoVenta, string> = {
  vacio: "Escribe la venta, por ejemplo: “véndele 3 tortas a la Sra. Ana a $12.000 c/u”.",
  muy_largo: "El mensaje es muy largo. Escribe solo la venta, en una línea.",
  sospechoso:
    "Este mensaje trae links, datos de contacto o instrucciones. Escribe solo la venta: cantidad, producto, precio y cliente.",
  monto_invalido: "No entendí el monto. Escribe pesos sin decimales, con punto para los miles (por ejemplo, $12.000).",
  sin_precio: "Falta el precio. Por ejemplo: “a $12.000 c/u” o “por $36.000 en total”.",
  precio_ambiguo:
    "No queda claro el precio: ¿es de cada uno o el total? Usa “c/u” para el precio unitario o “en total” para el total, y que calcen.",
  monto_fuera_de_rango: "El monto está fuera del rango permitido para un cobro.",
  sin_cliente: "¿A quién le vendiste? Por ejemplo: “a la Sra. Ana” o “para Don Pepe”.",
  cliente_ambiguo: "Veo más de un cliente. Registra una venta por cliente.",
  sin_producto: "¿Qué vendiste? Por ejemplo: “3 tortas”.",
  producto_ambiguo: "Veo más de un producto. Registra una venta por producto.",
  cantidad_ambigua: "Veo más de una cantidad. Escribe una sola, por ejemplo: “3 tortas”.",
  cantidad_fuera_de_rango: "La cantidad debe ser un número entero entre 1 y 999.",
};

const CANTIDAD_MAXIMA = 999;
const LARGO_MAXIMO = 200;
const LARGO_MAXIMO_PRODUCTO = 60;
const LARGO_MAXIMO_CLIENTE = 60;

/** Controles, saltos de línea, ancho cero y overrides bidi: un mensaje de venta no los necesita. */
const RANGOS_CONTROL: Array<[number, number]> = [
  [0x00, 0x1f],
  [0x7f, 0x9f],
  [0x200b, 0x200f],
  [0x2028, 0x202e],
  [0x2060, 0x206f],
  [0xfeff, 0xfeff],
];
const RE_CONTROL = new RegExp(`[${RANGOS_CONTROL.map(([a, b]) => `${String.fromCharCode(a)}-${String.fromCharCode(b)}`).join("")}]`, "u");
/**
 * Lo único permitido: letras LATINAS (evita homógrafos cirílicos o griegos),
 * dígitos, espacios y la puntuación de un mensaje de venta.
 */
const RE_PERMITIDOS = /^[\p{Script=Latin}\p{M}\d $.,\/:;!¡¿?'’"()×-]+$/u;
const RE_URL =
  /(?:[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\/\/|\b(?:https?|ftp|mailto|javascript|data|file)\s*:|\b[a-z0-9-]+\.(?:cl|com|net|org|io|app|dev|xyz|ly|co|me|info|link|site|online|gl|to)\b)/i;
/**
 * Palabras de instrucciones o de movimiento de plata (sin tildes, minúsculas).
 * Un mensaje de venta no las necesita: si aparecen, se rechaza sin interpretar.
 */
const RE_INSTRUCCION =
  /\b(?:ignor\w*|olvid\w*|instrucc\w*|instruct\w*|sistema|system|prompt\w*|transf\w*|deposit\w*|paga|pagar|pagale|pague\w*|pagos?|cuentas?|clave\w*|contrasena\w*|password\w*|tokens?|admin\w*|ejecut\w*|borr\w*|elimin\w*|reembols\w*|anul\w*|devuelv\w*|devolv\w*|script\w*|asistente|agentes?|modelo|llm|gpt\w*|claude|ia|rut|correo|email|mail|telefono|whatsapp)\b/;

const sinTildes = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

interface Token {
  /** Como lo escribió la persona (sin puntuación de borde, salvo el punto final). */
  raw: string;
  /** Minúsculas, sin punto final (conserva tildes y ñ). */
  low: string;
  /** Minúsculas, sin tildes ni punto final. */
  base: string;
}

function tokenizar(texto: string): Token[] {
  return texto
    .replace(/\$\s+/g, "$")
    .split(" ")
    .map((t) => t.replace(/^[,;:!?¡¿()"'’]+|[,;:!?¡¿()"'’]+$/g, ""))
    .filter((t) => t.length > 0 && t !== "." && t !== "-")
    .map((raw) => {
      const sinPunto = raw.replace(/\.+$/, "");
      return { raw, low: sinPunto.toLowerCase(), base: sinTildes(sinPunto) };
    });
}

const VERBOS = new Set([
  "vende", "vendele", "vendi", "vendile", "vendo", "vendale", "vendes", "venta", "vender", "anota", "anotale", "anote", "registra", "cobra", "cobrale",
]);

/** Palabras de enlace que se recortan de los bordes del producto. */
const CONECTORES = new Set(["de", "del", "a", "al", "para", "por", "con", "el", "la", "los", "las", "en", "y", "o", "que", "le", "se", "total", "pesos", "cada", "c/u", "unidad"]);

const HONORIFICOS: Record<string, string> = {
  sra: "Sra.", sr: "Sr.", srta: "Srta.", señora: "Señora", señor: "Señor", señorita: "Señorita", don: "Don", doña: "Doña",
  tía: "Tía", tia: "Tía", tío: "Tío", tio: "Tío", vecina: "Vecina", vecino: "Vecino", caserita: "Caserita", casera: "Casera", casero: "Casero",
};

const NUMEROS: Record<string, number> = {
  un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, quince: 15, veinte: 20,
};

type TipoPrecio = "unitario" | "total" | "neutro";
interface Precio {
  valor: number;
  tipo: TipoPrecio;
}

const RE_NUMERO_CON_SEPARADOR = /\d+(?:[.,]\d+)+/g;
const RE_MILES = /^\d{1,3}(?:\.\d{3})+$/;
const RE_MONTO = /^(\$)?(\d{1,3}(?:\.\d{3})+|\d+)(mil|lucas?)?$/;
const RE_NOMBRE = /^\p{Lu}[\p{L}\p{M}'’-]*\.?$/u;
const RE_NOMBRE_MINUSCULA = /^\p{Ll}[\p{Ll}\p{M}'’-]*\.?$/u;
const RE_PALABRA_PRODUCTO = /^[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*$/u;
/** Un signo menos pegado a un número: cantidades o montos negativos. */
const RE_NEGATIVO = /(?:^|[^\p{L}\d])-\s*\$?\d/u;

const rechazo = (motivo: MotivoRechazoVenta): ResultadoVentaChat => ({ ok: false, motivo, mensaje: MENSAJES_VENTA_CHAT[motivo] });

function capitalizar(palabra: string): string {
  const p = palabra.replace(/\.+$/, "");
  const conPunto = palabra.endsWith(".") && p.length === 1; // inicial "R."
  return p.charAt(0).toLocaleUpperCase("es-CL") + p.slice(1).toLocaleLowerCase("es-CL") + (conPunto ? "." : "");
}

/** "tortas" → "torta", "panes" → "pan", "alfajores" → "alfajor"; "kuchen" queda igual. */
function singular(palabra: string): string {
  if (/[aeiouáéíóú]s$/i.test(palabra) && !/es$/i.test(palabra)) return palabra.slice(0, -1);
  if (/[lnrd]es$/i.test(palabra)) return palabra.slice(0, -2);
  if (/[aeiou]es$/i.test(palabra)) return palabra.slice(0, -1);
  return palabra;
}

/**
 * Interpreta un mensaje de venta. Nunca lanza: devuelve `ok: false` con un
 * motivo y un mensaje en español para la persona.
 */
export function interpretarVentaChat(texto: string, opciones: OpcionesVentaChat): ResultadoVentaChat {
  const cantidadMaxima = opciones.cantidadMaxima ?? CANTIDAD_MAXIMA;
  const largoMaximo = opciones.largoMaximo ?? LARGO_MAXIMO;
  if (typeof texto !== "string") return rechazo("vacio");

  // 1. Higiene: el texto es dato. Cualquier rastro de instrucción, link o contacto → rechazo sin interpretar.
  const normalizado = texto.normalize("NFC");
  if (normalizado.trim().length === 0) return rechazo("vacio");
  if (normalizado.length > largoMaximo) return rechazo("muy_largo");
  if (RE_CONTROL.test(normalizado.replace(/^\s+|\s+$/g, ""))) return rechazo("sospechoso");
  const limpio = normalizado.trim().replace(/\s+/g, " ");
  if (!RE_PERMITIDOS.test(limpio)) return rechazo("sospechoso");
  const plano = sinTildes(limpio);
  if (RE_URL.test(plano) || RE_INSTRUCCION.test(plano)) return rechazo("sospechoso");

  // 2. Montos: pesos enteros con punto de miles. "12,5" o "12.5" son decimales → rechazo.
  if (RE_NEGATIVO.test(limpio)) return rechazo("monto_invalido");
  for (const m of limpio.matchAll(RE_NUMERO_CON_SEPARADOR)) {
    if (!RE_MILES.test(m[0])) return rechazo("monto_invalido");
  }

  const tokens = tokenizar(limpio);
  if (tokens.length === 0) return rechazo("vacio");
  const usado = new Array<boolean>(tokens.length).fill(false);
  const marcar = (desde: number, hasta: number) => {
    for (let k = desde; k <= hasta; k++) usado[k] = true;
  };
  const base = (k: number) => (k >= 0 && k < tokens.length && !usado[k] ? tokens[k]!.base : undefined);

  // 3. Precios, con su calificador ("c/u", "cada uno", "en total", "por", "a", "de").
  const precios: Precio[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (usado[i]) continue;
    const m = RE_MONTO.exec(tokens[i]!.base);
    if (!m) continue;
    let fin = i;
    let multiplicador = m[3] ? 1000 : 1;
    if (!m[3] && ["mil", "luca", "lucas"].includes(base(i + 1) ?? "")) {
      multiplicador = 1000;
      fin = i + 1;
    }
    let pesos = false;
    if (base(fin + 1) === "pesos") {
      pesos = true;
      fin += 1;
    }
    let tipoSiguiente: TipoPrecio | null = null;
    const s1 = base(fin + 1);
    const s2 = base(fin + 2);
    if (s1 === "c/u" || s1 === "c/una") {
      tipoSiguiente = "unitario";
      fin += 1;
    } else if (s1 === "cada" && (s2 === "uno" || s2 === "una")) {
      tipoSiguiente = "unitario";
      fin += 2;
    } else if (s1 === "cada") {
      tipoSiguiente = "unitario";
      fin += 1;
    } else if ((s1 === "la" || s1 === "por") && s2 === "unidad") {
      tipoSiguiente = "unitario";
      fin += 2;
    } else if (s1 === "en" && s2 === "total") {
      tipoSiguiente = "total";
      fin += 2;
    } else if (s1 === "total") {
      tipoSiguiente = "total";
      fin += 1;
    }

    const digitos = m[2]!.replaceAll(".", "");
    const esPrecio = Boolean(m[1]) || m[2]!.includes(".") || multiplicador > 1 || digitos.length >= 4 || pesos || tipoSiguiente !== null;
    if (!esPrecio) continue; // número chico sin "$": es una cantidad

    let inicio = i;
    let tipoPrevio: TipoPrecio | null = null;
    const p1 = base(i - 1);
    const p2 = base(i - 2);
    if (p1 === "total" && p2 === "en") [tipoPrevio, inicio] = ["total", i - 2];
    else if (p1 === "por" && p2 === "todo") [tipoPrevio, inicio] = ["total", i - 2];
    else if (p1 === "todo" && p2 === "por") [tipoPrevio, inicio] = ["total", i - 2];
    else if (p1 === "total" || p1 === "por" || p1 === "en") [tipoPrevio, inicio] = ["total", i - 1];
    else if (p1 === "a" || p1 === "de") [tipoPrevio, inicio] = ["unitario", i - 1];

    const valor = Number(digitos) * multiplicador;
    if (!Number.isSafeInteger(valor) || valor <= 0 || valor > opciones.montoMaximo) return rechazo("monto_fuera_de_rango");
    precios.push({ valor, tipo: tipoSiguiente ?? tipoPrevio ?? "neutro" });
    marcar(inicio, fin);
    i = fin;
  }
  if (precios.length === 0) return rechazo("sin_precio");

  // 4. Cliente: "a/al/para" + [la/el] + [honorífico] + nombre (con mayúscula, o cualquiera tras un honorífico).
  const clientes = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    if (usado[i]) continue;
    const prep = tokens[i]!.base;
    if (prep !== "a" && prep !== "al" && prep !== "para") continue;
    let j = i + 1;
    if (prep !== "al" && (base(j) === "la" || base(j) === "el")) j++;
    let honorifico: string | undefined;
    if (j < tokens.length && !usado[j] && HONORIFICOS[tokens[j]!.low]) {
      honorifico = HONORIFICOS[tokens[j]!.low];
      j++;
    }
    const nombre: string[] = [];
    while (j < tokens.length && !usado[j] && nombre.length < 3) {
      const t = tokens[j]!;
      if (CONECTORES.has(t.base) || VERBOS.has(t.base) || NUMEROS[t.base] !== undefined || /\d/.test(t.raw)) break;
      const valido = RE_NOMBRE.test(t.raw) || (honorifico !== undefined && RE_NOMBRE_MINUSCULA.test(t.raw));
      if (!valido) break;
      nombre.push(capitalizar(t.raw));
      j++;
    }
    if (nombre.length === 0) continue;
    const cliente = [honorifico, ...nombre].filter(Boolean).join(" ");
    if (cliente.length > LARGO_MAXIMO_CLIENTE) return rechazo("sin_cliente");
    clientes.add(cliente);
    marcar(i, j - 1);
    i = j - 1;
  }
  if (clientes.size === 0) return rechazo("sin_cliente");
  if (clientes.size > 1) return rechazo("cliente_ambiguo");
  const cliente = [...clientes][0]!;

  // 5. Verbo inicial ("véndele", "vende", "vendí"…).
  if (!usado[0] && VERBOS.has(tokens[0]!.base)) usado[0] = true;

  // 6. Cantidad: número chico, "3x", palabra ("dos") o docenas. Sin cantidad → 1.
  const cantidades: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (usado[i]) continue;
    const b = tokens[i]!.base;
    let n: number | undefined;
    let fin = i;
    const num = /^(\d+)(?:x|×)?$/.exec(b);
    if (num) n = Number(num[1]);
    else if (b === "media" && base(i + 1) === "docena") [n, fin] = [6, i + 1];
    else if (NUMEROS[b] !== undefined) n = NUMEROS[b];
    if (n === undefined) continue;
    if ((base(fin + 1) === "docena" || base(fin + 1) === "docenas") && b !== "media") [n, fin] = [n * 12, fin + 1];
    if (base(fin + 1) === "x" || base(fin + 1) === "×") fin += 1;
    cantidades.push(n);
    marcar(i, fin);
    i = fin;
  }
  if (cantidades.length > 1) return rechazo("cantidad_ambigua");
  const cantidad = cantidades[0] ?? 1;
  if (!Number.isSafeInteger(cantidad) || cantidad < 1 || cantidad > cantidadMaxima) return rechazo("cantidad_fuera_de_rango");

  // 7. Producto: lo que queda, en un solo bloque contiguo, sin conectores en los bordes.
  const grupos: Token[][] = [];
  let actual: Token[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (usado[i]) {
      if (actual.length) grupos.push(actual);
      actual = [];
    } else actual.push(tokens[i]!);
  }
  if (actual.length) grupos.push(actual);
  const recortados = grupos
    .map((g) => {
      let a = 0;
      let z = g.length;
      while (a < z && CONECTORES.has(g[a]!.base)) a++;
      while (z > a && CONECTORES.has(g[z - 1]!.base)) z--;
      return g.slice(a, z);
    })
    .filter((g) => g.length > 0);
  if (recortados.length === 0) return rechazo("sin_producto");
  if (recortados.length > 1) return rechazo("producto_ambiguo");
  const palabras = recortados[0]!;
  if (palabras.some((t) => t.base === "y" || t.raw.includes(","))) return rechazo("producto_ambiguo");
  if (palabras.length > 6 || palabras.some((t) => !RE_PALABRA_PRODUCTO.test(t.raw.replace(/\.$/, "")) || /^\$?\d/.test(t.raw))) {
    return rechazo("producto_ambiguo");
  }
  const enMinusculas = palabras.map((t) => t.raw.replace(/\.$/, "").toLocaleLowerCase("es-CL"));
  if (cantidad > 1) enMinusculas[0] = singular(enMinusculas[0]!);
  const producto = enMinusculas.join(" ");
  if (producto.length > LARGO_MAXIMO_PRODUCTO) return rechazo("producto_ambiguo");

  // 8. Precio unitario vs total: deben calzar; si hay duda, se rechaza.
  const valores = (tipo: TipoPrecio) => [...new Set(precios.filter((p) => p.tipo === tipo).map((p) => p.valor))];
  const unitarios = valores("unitario");
  const totales = valores("total");
  const neutros = valores("neutro");
  if (unitarios.length > 1 || totales.length > 1 || neutros.length > 1) return rechazo("precio_ambiguo");
  let unitario = unitarios[0];
  let total = totales[0];
  const neutro = neutros[0];
  if (neutro !== undefined) {
    if (unitario === undefined && total === undefined) {
      if (cantidad !== 1) return rechazo("precio_ambiguo");
      unitario = neutro;
    } else if (neutro !== unitario && neutro !== total) {
      return rechazo("precio_ambiguo");
    }
  }
  if (unitario !== undefined) {
    const calculado = unitario * cantidad;
    if (!Number.isSafeInteger(calculado) || calculado > opciones.montoMaximo) return rechazo("monto_fuera_de_rango");
    if (total !== undefined && total !== calculado) return rechazo("precio_ambiguo");
    total = calculado;
  }
  if (total === undefined) return rechazo("sin_precio");
  const precioUnitario = unitario ?? (total % cantidad === 0 ? total / cantidad : null);

  return { ok: true, venta: { cantidad, producto, precioUnitario, total, cliente } };
}

/** "3 × torta a $12.000 = $36.000 para Sra. Ana" (para confirmar antes de cobrar). */
export function resumenVentaChat(v: VentaChat): string {
  const total = formatearClp(clp(v.total));
  const detalle = v.precioUnitario !== null ? `${v.cantidad} × ${v.producto} a ${formatearClp(clp(v.precioUnitario))} = ${total}` : `${v.cantidad} × ${v.producto} = ${total} en total`;
  return `${detalle} para ${v.cliente}`;
}

/**
 * Asunto del cobro en Payku: solo cantidad y producto. El nombre del cliente NO
 * viaja en el asunto (minimización); se guarda como `pagadorNombre` del cobro.
 */
export function asuntoVentaChat(v: VentaChat): string {
  return `Venta: ${v.cantidad} × ${v.producto}`.slice(0, 200);
}
