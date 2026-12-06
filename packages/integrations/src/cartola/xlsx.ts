import { inflateRawSync } from "node:zlib";

/**
 * Lector mínimo de XLSX (T-13), sin dependencias: abre el ZIP con `node:zlib`
 * y recorre las hojas en tiempo lineal. Solo devuelve celdas (texto o
 * número): ignora estilos, fórmulas y todo lo demás.
 *
 * Defensas:
 * - ZIP: sin ZIP64, sin cifrado, solo "stored" o "deflate", tope de entradas,
 *   tope de bytes por entrada y totales (aunque el encabezado mienta: el inflado
 *   corta con `maxOutputLength`). Así no hay bombas de descompresión.
 * - XML: se rechaza cualquier `<!DOCTYPE` o `<!ENTITY` (sin XXE ni "billion
 *   laughs"); las entidades se decodifican a mano, solo las 5 estándar y las numéricas.
 * - Tiempo lineal (T-62, security-auditor): las etiquetas se recorren con `indexOf`
 *   (`elementos`), nunca con regex de búsqueda libre. Una etiqueta sin cerrar o una
 *   apertura de más de 1 KB rechaza el archivo al tiro; antes se reintentaba desde
 *   cada posición (O(n²)) y un .xlsx de ~1 KB colgaba el servidor.
 */

export type CodigoErrorXlsx = "xlsx_invalido" | "xlsx_muy_grande";

export class ArchivoXlsxError extends Error {
  constructor(readonly codigo: CodigoErrorXlsx) {
    super(`XLSX rechazado: ${codigo}`);
    this.name = "ArchivoXlsxError";
  }
}

export type Celda = string | number;

export interface HojaXlsx {
  nombre: string;
  filas: Celda[][];
}

export interface LimitesXlsx {
  maxEntradas: number;
  maxBytesEntrada: number;
  maxBytesTotal: number;
  maxHojas: number;
  maxFilas: number;
  maxColumnas: number;
  maxLargoCelda: number;
}

export const LIMITES_XLSX: LimitesXlsx = {
  maxEntradas: 300,
  maxBytesEntrada: 2 * 1024 * 1024,
  maxBytesTotal: 4 * 1024 * 1024,
  maxHojas: 6,
  maxFilas: 2_000,
  maxColumnas: 60,
  maxLargoCelda: 500,
};

const FIRMA_ZIP = [0x50, 0x4b, 0x03, 0x04] as const;

/** ¿Los bytes empiezan como un ZIP (y por ende posible XLSX)? */
export function esZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && FIRMA_ZIP.every((b, i) => bytes[i] === b);
}

interface EntradaZip {
  nombre: string;
  metodo: number;
  comprimido: number;
  descomprimido: number;
  offsetLocal: number;
}

function leerEntradas(bytes: Uint8Array, lim: LimitesXlsx): Map<string, EntradaZip> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o: number) => dv.getUint16(o, true);
  const u32 = (o: number) => dv.getUint32(o, true);
  // End of central directory: en los últimos 22 + 65535 bytes.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65_535); i--) {
    if (u32(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ArchivoXlsxError("xlsx_invalido");
  const total = u16(eocd + 10);
  const tamCd = u32(eocd + 12);
  const offCd = u32(eocd + 16);
  if (total === 0xffff || offCd === 0xffffffff || tamCd === 0xffffffff) throw new ArchivoXlsxError("xlsx_invalido"); // ZIP64
  if (total > lim.maxEntradas) throw new ArchivoXlsxError("xlsx_muy_grande");
  if (offCd + tamCd > bytes.length) throw new ArchivoXlsxError("xlsx_invalido");

  const entradas = new Map<string, EntradaZip>();
  let p = offCd;
  const decoder = new TextDecoder("utf-8");
  for (let n = 0; n < total; n++) {
    if (p + 46 > bytes.length || u32(p) !== 0x02014b50) throw new ArchivoXlsxError("xlsx_invalido");
    const flags = u16(p + 8);
    const metodo = u16(p + 10);
    const comprimido = u32(p + 20);
    const descomprimido = u32(p + 24);
    const largoNombre = u16(p + 28);
    const largoExtra = u16(p + 30);
    const largoComentario = u16(p + 32);
    const offsetLocal = u32(p + 42);
    if (p + 46 + largoNombre > bytes.length) throw new ArchivoXlsxError("xlsx_invalido");
    const nombre = decoder.decode(bytes.subarray(p + 46, p + 46 + largoNombre));
    if (flags & 0x1) throw new ArchivoXlsxError("xlsx_invalido"); // cifrado
    if (comprimido === 0xffffffff || descomprimido === 0xffffffff || offsetLocal === 0xffffffff) throw new ArchivoXlsxError("xlsx_invalido");
    entradas.set(nombre, { nombre, metodo, comprimido, descomprimido, offsetLocal });
    p += 46 + largoNombre + largoExtra + largoComentario;
  }
  return entradas;
}

class LectorZip {
  private readonly entradas: Map<string, EntradaZip>;
  private usados = 0;

  constructor(
    private readonly bytes: Uint8Array,
    private readonly lim: LimitesXlsx,
  ) {
    this.entradas = leerEntradas(bytes, lim);
  }

  tiene(nombre: string): boolean {
    return this.entradas.has(nombre);
  }

  texto(nombre: string): string | null {
    const e = this.entradas.get(nombre);
    if (!e) return null;
    if (e.descomprimido > this.lim.maxBytesEntrada || this.usados + e.descomprimido > this.lim.maxBytesTotal) throw new ArchivoXlsxError("xlsx_muy_grande");
    const dv = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength);
    const o = e.offsetLocal;
    if (o + 30 > this.bytes.length || dv.getUint32(o, true) !== 0x04034b50) throw new ArchivoXlsxError("xlsx_invalido");
    const inicio = o + 30 + dv.getUint16(o + 26, true) + dv.getUint16(o + 28, true);
    const fin = inicio + e.comprimido;
    if (fin > this.bytes.length) throw new ArchivoXlsxError("xlsx_invalido");
    const datos = this.bytes.subarray(inicio, fin);
    let salida: Uint8Array;
    if (e.metodo === 0) salida = datos;
    else if (e.metodo === 8) {
      try {
        salida = inflateRawSync(datos, { maxOutputLength: Math.min(this.lim.maxBytesEntrada, this.lim.maxBytesTotal - this.usados) });
      } catch (err) {
        const code = (err as { code?: string }).code;
        throw new ArchivoXlsxError(code === "ERR_BUFFER_TOO_LARGE" || code === "ERR_OUT_OF_RANGE" ? "xlsx_muy_grande" : "xlsx_invalido");
      }
    } else throw new ArchivoXlsxError("xlsx_invalido");
    this.usados += salida.byteLength;
    if (salida.byteLength > this.lim.maxBytesEntrada || this.usados > this.lim.maxBytesTotal) throw new ArchivoXlsxError("xlsx_muy_grande");
    let xml: string;
    try {
      xml = new TextDecoder("utf-8", { fatal: true }).decode(salida);
    } catch {
      throw new ArchivoXlsxError("xlsx_invalido");
    }
    // Sin DTD: ni entidades externas (XXE) ni expansión de entidades.
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new ArchivoXlsxError("xlsx_invalido");
    return xml;
  }
}

/** Decodifica las 5 entidades XML estándar y las numéricas; nada más. */
export function decodificarEntidades(texto: string): string {
  return texto.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|lt|gt|amp|quot|apos);/g, (_, e: string) => {
    if (e === "lt") return "<";
    if (e === "gt") return ">";
    if (e === "amp") return "&";
    if (e === "quot") return '"';
    if (e === "apos") return "'";
    const cp = e.startsWith("#x") ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
    return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : "";
  });
}

/** Largo máximo de una etiqueta de apertura (`<c r="A1" s="3" t="s">` mide ~25). */
const MAX_ETIQUETA = 1_024;

interface Elemento {
  /** Lo que va entre el nombre y el `>` (sin el `/` final si es autocerrada). */
  attrs: string;
  /** Contenido entre la apertura y el cierre ("" si es autocerrada). */
  contenido: string;
}

/**
 * Elementos `<nombre …>…</nombre>` o `<nombre …/>` de `xml`, en orden, en tiempo
 * lineal: cada búsqueda parte donde terminó la anterior. Sin anidar el mismo
 * nombre (en XLSX `si`, `row`, `c`, `t`, `v` e `is` no se anidan). Una apertura
 * sin `>`, demasiado larga o sin su cierre lanza `xlsx_invalido`.
 */
function* elementos(xml: string, nombre: string): Generator<Elemento> {
  const abre = `<${nombre}`;
  const cierra = `</${nombre}>`;
  let i = 0;
  for (;;) {
    const p = xml.indexOf(abre, i);
    if (p < 0) return;
    const sig = xml.charCodeAt(p + abre.length);
    // Solo el nombre exacto: `<c` no debe tomar `<cols>` ni `<t` a `<tableParts>`.
    if (sig !== 62 /* > */ && sig !== 47 /* / */ && sig !== 32 && sig !== 9 && sig !== 10 && sig !== 13) {
      i = p + abre.length;
      continue;
    }
    const fin = xml.indexOf(">", p + abre.length);
    if (fin < 0 || fin - p > MAX_ETIQUETA) throw new ArchivoXlsxError("xlsx_invalido");
    const attrs = xml.slice(p + abre.length, fin);
    if (attrs.endsWith("/")) {
      yield { attrs: attrs.slice(0, -1), contenido: "" };
      i = fin + 1;
      continue;
    }
    const c = xml.indexOf(cierra, fin + 1);
    if (c < 0) throw new ArchivoXlsxError("xlsx_invalido");
    yield { attrs, contenido: xml.slice(fin + 1, c) };
    i = c + cierra.length;
  }
}

/** Primer elemento `nombre` (o undefined). */
function primero(xml: string, nombre: string): Elemento | undefined {
  for (const e of elementos(xml, nombre)) return e;
  return undefined;
}

/** Valor de un atributo `nombre="…"` de una etiqueta de apertura (lineal). */
function atributo(etiqueta: string, nombre: string): string | undefined {
  const buscado = `${nombre}="`;
  let i = 0;
  for (;;) {
    const p = etiqueta.indexOf(buscado, i);
    if (p < 0) return undefined;
    const antes = etiqueta.charCodeAt(p - 1);
    if (p > 0 && (antes === 32 || antes === 9 || antes === 10 || antes === 13)) {
      const fin = etiqueta.indexOf('"', p + buscado.length);
      return fin < 0 ? undefined : decodificarEntidades(etiqueta.slice(p + buscado.length, fin));
    }
    i = p + buscado.length;
  }
}

/** Texto de un `<si>` o `<is>`: concatena los `<t>` (también los de rich text). */
function textoDe(fragmento: string): string {
  let out = "";
  for (const t of elementos(fragmento, "t")) out += decodificarEntidades(t.contenido);
  return out;
}

function leerCompartidos(xml: string | null, lim: LimitesXlsx): string[] {
  if (!xml) return [];
  const out: string[] = [];
  for (const si of elementos(xml, "si")) {
    out.push(textoDe(si.contenido).slice(0, lim.maxLargoCelda * 4));
    if (out.length > 200_000) throw new ArchivoXlsxError("xlsx_muy_grande");
  }
  return out;
}

/** "B12" → 1 (columna, base 0). */
function columnaDe(ref: string | undefined, porDefecto: number): number {
  if (!ref) return porDefecto;
  const m = /^([A-Z]{1,3})\d+$/.exec(ref);
  if (!m) return porDefecto;
  let n = 0;
  for (const ch of m[1] as string) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function leerHoja(xml: string, compartidos: readonly string[], lim: LimitesXlsx): Celda[][] {
  const filas: Celda[][] = [];
  const datos = primero(xml, "sheetData")?.contenido ?? "";
  for (const fila_ of elementos(datos, "row")) {
    const fila: Celda[] = [];
    const contenido = fila_.contenido;
    for (const celda of elementos(contenido, "c")) {
      const attrs = celda.attrs;
      const interior = celda.contenido;
      const col = columnaDe(atributo(attrs, "r"), fila.length);
      if (col >= lim.maxColumnas) throw new ArchivoXlsxError("xlsx_muy_grande");
      const tipo = atributo(attrs, "t") ?? "n";
      const v = primero(interior, "v")?.contenido;
      let valor: Celda = "";
      if (tipo === "s") valor = v !== undefined ? (compartidos[Number(v)] ?? "") : "";
      else if (tipo === "inlineStr") valor = textoDe(primero(interior, "is")?.contenido ?? "");
      else if (tipo === "str" || tipo === "e") valor = v !== undefined ? decodificarEntidades(v) : "";
      else if (tipo === "b") valor = v === "1" ? "VERDADERO" : "FALSO";
      else if (v !== undefined && v.trim() !== "") {
        const n = Number(v);
        valor = Number.isFinite(n) ? n : decodificarEntidades(v);
      }
      if (typeof valor === "string" && valor.length > lim.maxLargoCelda) valor = valor.slice(0, lim.maxLargoCelda);
      while (fila.length < col) fila.push("");
      fila[col] = valor;
    }
    filas.push(fila);
    if (filas.length > lim.maxFilas) throw new ArchivoXlsxError("xlsx_muy_grande");
  }
  return filas;
}

/** Hojas del libro (en el orden del libro, hasta `maxHojas`). Lanza `ArchivoXlsxError`. */
export function leerXlsx(bytes: Uint8Array, limites: Partial<LimitesXlsx> = {}): HojaXlsx[] {
  const lim = { ...LIMITES_XLSX, ...limites };
  if (!esZip(bytes)) throw new ArchivoXlsxError("xlsx_invalido");
  const zip = new LectorZip(bytes, lim);
  const libro = zip.texto("xl/workbook.xml");
  if (!libro) throw new ArchivoXlsxError("xlsx_invalido");
  const rels = zip.texto("xl/_rels/workbook.xml.rels") ?? "";
  const destino = new Map<string, string>();
  for (const rel of elementos(rels, "Relationship")) {
    const id = atributo(rel.attrs, "Id");
    const target = atributo(rel.attrs, "Target");
    if (id && target) destino.set(id, target.replace(/^\/?xl\//, "").replace(/^\//, ""));
  }
  const compartidos = leerCompartidos(zip.texto("xl/sharedStrings.xml"), lim);
  const hojas: HojaXlsx[] = [];
  for (const hoja of elementos(libro, "sheet")) {
    if (hojas.length >= lim.maxHojas) break;
    const nombre = (atributo(hoja.attrs, "name") ?? "Hoja").slice(0, 60);
    const rid = atributo(hoja.attrs, "r:id");
    const target = rid ? destino.get(rid) : undefined;
    // Solo rutas dentro de xl/worksheets (nada de "../").
    if (!target || target.includes("..") || !/^worksheets\/[\w.-]+\.xml$/.test(target)) continue;
    const xml = zip.texto(`xl/${target}`);
    if (xml) hojas.push({ nombre, filas: leerHoja(xml, compartidos, lim) });
  }
  if (hojas.length === 0) throw new ArchivoXlsxError("xlsx_invalido");
  return hojas;
}
