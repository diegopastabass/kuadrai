/**
 * Parser CSV propio y acotado (sin dependencias) para archivos que el usuario
 * descarga de sii.cl. Soporta separador configurable (`;` por defecto),
 * comillas dobles con `""` como escape, saltos de línea dentro de comillas,
 * CRLF/LF y BOM. Falla cerrado ante archivos enormes o mal formados.
 */

export type CodigoErrorArchivo = "archivo_muy_grande" | "demasiadas_filas" | "formato_invalido" | "vacio" | "columnas_faltantes";

/** Error a nivel de archivo. Nunca incluye contenido del archivo. */
export class ArchivoCsvError extends Error {
  constructor(readonly codigo: CodigoErrorArchivo) {
    super(`Archivo CSV rechazado: ${codigo}`);
    this.name = "ArchivoCsvError";
  }
}

export interface LimitesCsv {
  /** Separador de columnas. */
  separador: string;
  /** Tamaño máximo en bytes (UTF-8). */
  maxBytes: number;
  /** Máximo de filas de datos (sin contar el encabezado). */
  maxFilas: number;
  /** Máximo de columnas por fila. */
  maxColumnas: number;
  /** Largo máximo de una celda en caracteres. */
  maxLargoCelda: number;
}

export const LIMITES_CSV_POR_DEFECTO: LimitesCsv = {
  separador: ";",
  // Bajo el tope de 1 MB del cuerpo de las Server Actions de Next.
  maxBytes: 512 * 1024,
  maxFilas: 2000,
  maxColumnas: 60,
  maxLargoCelda: 500,
};

/** Bytes UTF-8 de un texto. */
function bytesUtf8(texto: string): number {
  return new TextEncoder().encode(texto).length;
}

/**
 * Decodifica bytes del archivo: UTF-8 estricto y, si no es UTF-8 válido,
 * Windows-1252 (Excel en español suele guardar así). [NO VERIFICADO] la
 * codificación real del RCV descargado.
 */
export function decodificarCsv(bytes: Uint8Array, maxBytes = LIMITES_CSV_POR_DEFECTO.maxBytes): string {
  if (bytes.byteLength > maxBytes) throw new ArchivoCsvError("archivo_muy_grande");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Devuelve las filas como matrices de celdas (texto crudo, sin recortar). Las líneas vacías se omiten. */
export function parsearCsv(entrada: string, limites: Partial<LimitesCsv> = {}): string[][] {
  const lim = { ...LIMITES_CSV_POR_DEFECTO, ...limites };
  if (lim.separador.length !== 1 || lim.separador === '"' || lim.separador === "\n" || lim.separador === "\r") {
    throw new Error("Separador inválido");
  }
  if (entrada.length > lim.maxBytes || bytesUtf8(entrada) > lim.maxBytes) throw new ArchivoCsvError("archivo_muy_grande");
  const texto = entrada.charCodeAt(0) === 0xfeff ? entrada.slice(1) : entrada;

  const filas: string[][] = [];
  let fila: string[] = [];
  let celda = "";
  let enComillas = false;
  let celdaFueCitada = false;
  let i = 0;

  const cerrarCelda = () => {
    if (celda.length > lim.maxLargoCelda) throw new ArchivoCsvError("formato_invalido");
    fila.push(celda);
    if (fila.length > lim.maxColumnas) throw new ArchivoCsvError("formato_invalido");
    celda = "";
    celdaFueCitada = false;
  };
  const cerrarFila = () => {
    cerrarCelda();
    const vacia = fila.length === 1 && fila[0] === "";
    if (!vacia) {
      filas.push(fila);
      // +1 por el encabezado.
      if (filas.length > lim.maxFilas + 1) throw new ArchivoCsvError("demasiadas_filas");
    }
    fila = [];
  };

  while (i < texto.length) {
    const ch = texto[i] as string;
    if (enComillas) {
      if (ch === '"') {
        if (texto[i + 1] === '"') {
          celda += '"';
          i += 2;
          continue;
        }
        enComillas = false;
        i += 1;
        continue;
      }
      celda += ch;
      if (celda.length > lim.maxLargoCelda) throw new ArchivoCsvError("formato_invalido");
      i += 1;
      continue;
    }
    if (ch === '"') {
      if (celdaFueCitada) throw new ArchivoCsvError("formato_invalido");
      if (celda.length > 0) {
        // Comilla en medio de una celda sin citar: se toma literal (tolerante, como Excel).
        celda += ch;
        i += 1;
        continue;
      }
      enComillas = true;
      celdaFueCitada = true;
      i += 1;
      continue;
    }
    if (ch === lim.separador) {
      cerrarCelda();
      i += 1;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      cerrarFila();
      i += ch === "\r" && texto[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    if (celdaFueCitada) throw new ArchivoCsvError("formato_invalido"); // texto después de la comilla de cierre
    celda += ch;
    if (celda.length > lim.maxLargoCelda) throw new ArchivoCsvError("formato_invalido");
    i += 1;
  }
  if (enComillas) throw new ArchivoCsvError("formato_invalido");
  if (celda.length > 0 || fila.length > 0 || celdaFueCitada) cerrarFila();
  if (filas.length === 0) throw new ArchivoCsvError("vacio");
  return filas;
}

/**
 * Inyección CSV (OWASP): una celda que empieza con `=`, `+`, `-`, `@`, tab o
 * retorno de carro puede ejecutarse como fórmula si alguien reabre los datos
 * en una planilla. Se revisa después de recortar espacios.
 */
export function esCeldaPeligrosa(celda: string): boolean {
  if (/^[\t\r]/.test(celda)) return true;
  // Se revisa también sin caracteres de control ni invisibles: "\u0001=HYPERLINK(1)" quedaría
  // como "=HYPERLINK(1)" después de limpiar el texto (hallazgo M1 del security-auditor).
  return /^[=+\-@]/.test(sinInvisibles(celda).trimStart());
}

/** Quita caracteres de control C0/C1, DEL y de ancho cero (incluye BOM y word joiner). */
export function sinInvisibles(texto: string): string {
  return texto.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u2060\ufeff]/g, "");
}
