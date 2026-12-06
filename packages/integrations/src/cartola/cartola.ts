import { ArchivoCsvError, decodificarCsv, esCeldaPeligrosa, parsearCsv } from "../sii/csv";
import { esFechaReal } from "../sii/fechas";
import { limpiarGlosa } from "./glosa";
import { ArchivoXlsxError, esZip, leerXlsx, type Celda } from "./xlsx";

/**
 * Lector de cartolas bancarias por archivo (T-13): CSV / texto separado (como la
 * "cartola emitida" de Banco de Chile, aunque venga con extensión .xls) y XLSX.
 * Puro salvo `node:zlib` (dentro del lector XLSX): sin red, sin Firestore.
 *
 * El formato se detecta por el contenido, no por la extensión: se busca, en las
 * primeras filas, un encabezado con una columna de fecha, una de descripción y
 * montos (cargo/abono o un monto con signo). [NO VERIFICADO] los encabezados de
 * cada banco: los de Banco de Chile y BancoEstado vienen de cartolas reales
 * observadas en un proyecto anterior del equipo; los demás son variantes comunes.
 *
 * Errores: a nivel de archivo, `ArchivoCartolaError` con un código; a nivel de
 * fila, `{ fila, codigo }`. Nunca incluyen contenido del archivo.
 */

export type CodigoErrorArchivoCartola =
  | "archivo_muy_grande"
  | "demasiadas_filas"
  | "formato_invalido"
  | "vacio"
  | "columnas_faltantes"
  | "xlsx_invalido";

export class ArchivoCartolaError extends Error {
  constructor(readonly codigo: CodigoErrorArchivoCartola) {
    super(`Cartola rechazada: ${codigo}`);
    this.name = "ArchivoCartolaError";
  }
}

export type CodigoErrorFilaCartola = "celda_peligrosa" | "fecha_invalida" | "fecha_futura" | "monto_invalido" | "cargo_y_abono";
export type CodigoAdvertenciaCartola = "saldo_no_cuadra" | "filas_omitidas";

export interface ErrorFilaCartola {
  /** 1 = primera fila de datos después del encabezado. */
  fila: number;
  codigo: CodigoErrorFilaCartola;
}

export interface MovimientoCartola {
  fila: number;
  fecha: string;
  /** Entero CLP: positivo = abono, negativo = cargo. Nunca 0. */
  monto: number;
  saldo: number | null;
  /** Glosa limpia (sin controles ni invisibles), SIN enmascarar: quien guarda la enmascara y sella la original. */
  glosa: string;
  /** N° de documento u operación, si la cartola lo trae. */
  documento?: string;
}

export interface ResultadoCartola {
  formato: string;
  movimientos: MovimientoCartola[];
  errores: ErrorFilaCartola[];
  advertencias: CodigoAdvertenciaCartola[];
  /** Filas de datos después del encabezado (sin las vacías). */
  totalFilas: number;
  /** Filas sin fecha (totales, notas al pie) o en $0 (saldo inicial): no son movimientos. */
  omitidas: number;
  desde: string | null;
  hasta: string | null;
}

export interface OpcionesCartola {
  /** Hoy en America/Santiago ("YYYY-MM-DD"): las fechas posteriores se rechazan. */
  hoy: string;
  maxBytes?: number;
  /** Máximo de filas de datos. */
  maxFilas?: number;
}

const MAX_BYTES_POR_DEFECTO = 512 * 1024;
const MAX_FILAS_POR_DEFECTO = 400;
/** Filas antes del encabezado que se revisan (títulos, RUT, número de cuenta). */
const FILAS_CABECERA = 30;
/** Monto absoluto máximo aceptado: $1 billón. */
const MONTO_MAXIMO = 1_000_000_000_000;

type Campo = "fecha" | "glosa" | "cargo" | "abono" | "monto" | "saldo" | "documento";

/** Encabezados por campo, normalizados (mayúsculas, sin tildes ni símbolos). */
const ENCABEZADOS: Record<Campo, readonly string[]> = {
  fecha: ["FECHA", "FECHA OPERACION", "FECHA MOVIMIENTO", "FECHA TRANSACCION", "FECHA CONTABLE", "FECHA MOV", "FEC"],
  glosa: ["DESCRIPCION", "DETALLE", "DETALLE MOVIMIENTO", "GLOSA", "DESCRIPCION MOVIMIENTO", "MOVIMIENTO", "CONCEPTO", "DETALLE TRANSACCION", "DESCRIPCION OPERACION"],
  cargo: ["CARGO", "CARGOS", "CHEQUES CARGOS", "CHEQUE O CARGO", "CHEQUES Y OTROS CARGOS", "CARGOS CLP", "GIROS", "MONTO CARGO", "DEBITO", "DEBITOS", "EGRESO", "EGRESOS"],
  abono: ["ABONO", "ABONOS", "DEPOSITOS ABONOS", "DEPOSITO O ABONO", "DEPOSITOS Y OTROS ABONOS", "ABONOS CLP", "DEPOSITOS", "MONTO ABONO", "CREDITO", "CREDITOS", "INGRESO", "INGRESOS"],
  monto: ["MONTO", "IMPORTE", "MONTO CLP", "MONTO MOVIMIENTO"],
  saldo: ["SALDO", "SALDO CLP", "SALDO DISPONIBLE", "SALDO CONTABLE", "SALDO DIARIO"],
  documento: ["N DOCUMENTO", "DOCTO NRO", "N OPERACION", "NUMERO DOCUMENTO", "N DOCTO", "NRO DOCUMENTO", "DOCUMENTO", "N DE OPERACION", "NRO OPERACION"],
};

/** Mayúsculas, sin tildes ni símbolos, espacios simples ("N° Operación" → "N OPERACION"). */
export function normalizarEncabezadoCartola(h: string): string {
  return h
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}

type Mapa = Partial<Record<Campo, number>>;

function mapear(fila: readonly Celda[]): Mapa | null {
  const nombres = fila.map((c) => (typeof c === "string" ? normalizarEncabezadoCartola(c) : ""));
  const mapa: Mapa = {};
  for (const campo of Object.keys(ENCABEZADOS) as Campo[]) {
    const idx = nombres.findIndex((n, i) => n !== "" && ENCABEZADOS[campo].includes(n) && !Object.values(mapa).includes(i));
    if (idx >= 0) mapa[campo] = idx;
  }
  const tieneMontos = mapa.monto !== undefined || (mapa.cargo !== undefined && mapa.abono !== undefined);
  return mapa.fecha !== undefined && mapa.glosa !== undefined && tieneMontos ? mapa : null;
}

function nombreFormato(encabezado: readonly Celda[], esExcel: boolean): string {
  const n = new Set(encabezado.map((c) => (typeof c === "string" ? normalizarEncabezadoCartola(c) : "")));
  if (n.has("DETALLE MOVIMIENTO") && n.has("CHEQUE O CARGO")) return "Banco de Chile · cartola emitida";
  if (n.has("CHEQUES CARGOS") && n.has("DEPOSITOS ABONOS")) return "BancoEstado · cartola histórica";
  return esExcel ? "Planilla Excel genérica" : "Planilla CSV genérica";
}

// ---------------------------------------------------------------- Fechas y montos

/** Serial de Excel (días desde 1899-12-30) → "YYYY-MM-DD". */
function fechaDeSerial(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 36_526 || serial > 73_051) return null; // 2000-01-01 … 2099-12-31
  return new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Fecha de la cartola → "YYYY-MM-DD", o null. Acepta "dd/mm/aaaa", "dd-mm-aaaa",
 * "dd.mm.aaaa", "dd/mm/aa" (20aa), "aaaa-mm-dd", con hora al final, y seriales de Excel.
 */
export function parsearFechaCartola(valor: Celda): string | null {
  if (typeof valor === "number") return fechaDeSerial(valor);
  const v = valor.trim().split(/[\sT]/)[0] ?? "";
  let iso: string | null = null;
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/.exec(v);
  if (dmy) {
    const anio = (dmy[3] as string).length === 2 ? `20${dmy[3] as string}` : (dmy[3] as string);
    iso = `${anio}-${(dmy[2] as string).padStart(2, "0")}-${(dmy[1] as string).padStart(2, "0")}`;
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(v)) iso = v;
  else if (/^\d{5}(\.\d+)?$/.test(v)) return fechaDeSerial(Number(v));
  return iso && iso >= "2000-01-01" && esFechaReal(iso) ? iso : null;
}

/**
 * Monto CLP entero (con signo) o null si no es un monto válido. Vacío = 0.
 * Acepta "$1.234.567", "1234567", "+0000500000", "-12.990", "(12.990)", "1,234,567",
 * "1.234,00" y números de Excel enteros. Rechaza decimales distintos de cero.
 */
export function parsearMontoCartola(valor: Celda): number | null {
  if (typeof valor === "number") {
    const r = Math.round(valor);
    return Number.isFinite(valor) && Math.abs(valor - r) < 1e-6 && Math.abs(r) <= MONTO_MAXIMO ? (r === 0 ? 0 : r) : null;
  }
  let v = valor.replace(/[\s ]/g, "").replace(/^CLP|CLP$/i, "").replace(/\$/g, "");
  if (v === "" || v === "-") return 0;
  let signo = 1;
  const parentesis = /^\((.*)\)$/.exec(v);
  if (parentesis) {
    signo = -1;
    v = parentesis[1] as string;
  }
  if (v.startsWith("-") || v.startsWith("+")) {
    if (v.startsWith("-")) signo *= -1;
    v = v.slice(1);
  }
  if (v.endsWith("-")) {
    // "12.990-": cargo con el signo al final.
    signo *= -1;
    v = v.slice(0, -1);
  }
  let entero: string;
  if (/^\d{1,3}(\.\d{3})+(,0{1,2})?$/.test(v)) entero = v.replace(/,0+$/, "").replace(/\./g, "");
  else if (/^\d{1,3}(,\d{3})+(\.0{1,2})?$/.test(v)) entero = v.replace(/\.0+$/, "").replace(/,/g, "");
  else if (/^\d+([.,]0{1,2})?$/.test(v)) entero = v.replace(/[.,]0+$/, "");
  else return null;
  const n = Number(entero);
  if (!Number.isSafeInteger(n) || n > MONTO_MAXIMO) return null;
  return n === 0 ? 0 : signo * n;
}

const COLUMNAS_NUMERICAS: readonly Campo[] = ["cargo", "abono", "monto", "saldo"];

/**
 * Inyección CSV: una celda de texto que empieza con `=`, `+`, `-`, `@`, tab o CR
 * es peligrosa, SALVO un monto válido en una columna numérica ("-12.990", "+0000500000").
 */
function celdaPeligrosa(c: Celda, idx: number, mapa: Mapa): boolean {
  if (typeof c !== "string" || !esCeldaPeligrosa(c)) return false;
  const numerica = COLUMNAS_NUMERICAS.some((campo) => mapa[campo] === idx);
  return !(numerica && parsearMontoCartola(c.trim()) !== null && !/^[\t\r]/.test(c));
}

const vacia = (fila: readonly Celda[]) => fila.every((c) => (typeof c === "string" ? c.trim() === "" : false));

// ---------------------------------------------------------------- Lectura

function tablas(bytes: Uint8Array, maxBytes: number, maxFilas: number): Array<{ filas: Celda[][]; esExcel: boolean }> {
  if (esZip(bytes)) {
    try {
      return leerXlsx(bytes, { maxFilas: maxFilas + FILAS_CABECERA }).map((h) => ({ filas: h.filas, esExcel: true }));
    } catch (e) {
      if (e instanceof ArchivoXlsxError) throw new ArchivoCartolaError(e.codigo === "xlsx_muy_grande" ? "archivo_muy_grande" : "xlsx_invalido");
      throw e;
    }
  }
  let texto: string;
  try {
    texto = decodificarCsv(bytes, maxBytes);
  } catch (e) {
    if (e instanceof ArchivoCsvError) throw new ArchivoCartolaError(e.codigo === "archivo_muy_grande" ? "archivo_muy_grande" : "formato_invalido");
    throw e;
  }
  if (texto.trim() === "") throw new ArchivoCartolaError("vacio");
  // Separador: se prueban ";", "," y tab; vale el primero con un encabezado reconocible.
  const out: Array<{ filas: Celda[][]; esExcel: boolean }> = [];
  let ultimoError: ArchivoCsvError | null = null;
  for (const separador of [";", ",", "\t"]) {
    try {
      out.push({ filas: parsearCsv(texto, { separador, maxBytes, maxFilas: maxFilas + FILAS_CABECERA }), esExcel: false });
    } catch (e) {
      if (!(e instanceof ArchivoCsvError)) throw e;
      ultimoError = e;
    }
  }
  if (out.length === 0 && ultimoError) {
    const c = ultimoError.codigo;
    throw new ArchivoCartolaError(c === "archivo_muy_grande" || c === "demasiadas_filas" || c === "vacio" ? c : "formato_invalido");
  }
  return out;
}

/** El saldo corrido cuadra (en el orden del archivo o al revés). Sin saldo en todas las filas no se puede comprobar. */
function saldoCuadra(movs: readonly MovimientoCartola[]): boolean {
  if (movs.length < 2 || movs.some((m) => m.saldo === null)) return true;
  const cadena = (lista: readonly MovimientoCartola[]) => lista.every((m, i) => i === 0 || m.saldo === (lista[i - 1]!.saldo as number) + m.monto);
  return cadena(movs) || cadena([...movs].reverse());
}

/** Lee la cartola completa. Lanza `ArchivoCartolaError` ante problemas del archivo. */
export function leerCartola(bytes: Uint8Array, opciones: OpcionesCartola): ResultadoCartola {
  const maxBytes = opciones.maxBytes ?? MAX_BYTES_POR_DEFECTO;
  const maxFilas = opciones.maxFilas ?? MAX_FILAS_POR_DEFECTO;
  if (bytes.byteLength === 0) throw new ArchivoCartolaError("vacio");
  if (bytes.byteLength > maxBytes) throw new ArchivoCartolaError("archivo_muy_grande");

  let elegida: { filas: Celda[][]; esExcel: boolean; iEnc: number; mapa: Mapa } | null = null;
  for (const t of tablas(bytes, maxBytes, maxFilas)) {
    for (let i = 0; i < Math.min(FILAS_CABECERA, t.filas.length); i++) {
      const fila = t.filas[i] as Celda[];
      // Un título con fórmula no es encabezado.
      if (fila.some((c) => typeof c === "string" && esCeldaPeligrosa(c))) continue;
      const mapa = mapear(fila);
      if (mapa) {
        elegida = { ...t, iEnc: i, mapa };
        break;
      }
    }
    if (elegida) break;
  }
  if (!elegida) throw new ArchivoCartolaError("columnas_faltantes");

  const { filas, iEnc, mapa } = elegida;
  const datos = filas.slice(iEnc + 1).filter((f) => !vacia(f));
  if (datos.length === 0) throw new ArchivoCartolaError("vacio");
  if (datos.length > maxFilas) throw new ArchivoCartolaError("demasiadas_filas");

  const celda = (f: readonly Celda[], campo: Campo): Celda => {
    const i = mapa[campo];
    return i === undefined ? "" : (f[i] ?? "");
  };
  const movimientos: MovimientoCartola[] = [];
  const errores: ErrorFilaCartola[] = [];
  let omitidas = 0;

  datos.forEach((f, i) => {
    const fila = i + 1;
    if (f.some((c, idx) => celdaPeligrosa(c, idx, mapa))) return void errores.push({ fila, codigo: "celda_peligrosa" });

    const crudaFecha = celda(f, "fecha");
    const fecha = parsearFechaCartola(crudaFecha);
    if (!fecha) {
      // Sin fecha (vacía o texto como "TOTAL" / "Saldo final"): no es un movimiento.
      const textoFecha = typeof crudaFecha === "string" ? crudaFecha.trim() : String(crudaFecha);
      if (textoFecha === "" || /[A-Za-zÁÉÍÓÚáéíóúÑñ]/.test(textoFecha)) return void omitidas++;
      return void errores.push({ fila, codigo: "fecha_invalida" });
    }
    if (fecha > opciones.hoy) return void errores.push({ fila, codigo: "fecha_futura" });

    let monto: number;
    if (mapa.cargo !== undefined && mapa.abono !== undefined) {
      const cargo = parsearMontoCartola(celda(f, "cargo"));
      const abono = parsearMontoCartola(celda(f, "abono"));
      if (cargo === null || abono === null) return void errores.push({ fila, codigo: "monto_invalido" });
      if (cargo !== 0 && abono !== 0) return void errores.push({ fila, codigo: "cargo_y_abono" });
      // Hay bancos que informan el cargo con signo: el cargo siempre resta.
      monto = abono !== 0 ? Math.abs(abono) : -Math.abs(cargo);
    } else {
      const m = parsearMontoCartola(celda(f, "monto"));
      if (m === null) return void errores.push({ fila, codigo: "monto_invalido" });
      monto = m;
    }
    if (monto === 0) return void omitidas++; // saldo inicial, movimientos en $0

    let saldo: number | null = null;
    if (mapa.saldo !== undefined) {
      const crudo = celda(f, "saldo");
      const s = parsearMontoCartola(crudo);
      if (s === null) return void errores.push({ fila, codigo: "monto_invalido" });
      saldo = crudo === "" ? null : s;
    }
    const glosaCruda = celda(f, "glosa");
    const doc = celda(f, "documento");
    const documento = (typeof doc === "number" ? String(doc) : limpiarGlosa(doc)).replace(/^0+(?=\d)/, "").slice(0, 40);
    movimientos.push({
      fila,
      fecha,
      monto,
      saldo,
      glosa: limpiarGlosa(typeof glosaCruda === "number" ? String(glosaCruda) : glosaCruda) || "(sin glosa)",
      ...(documento && !/^0*$/.test(documento) ? { documento } : {}),
    });
  });

  const advertencias: CodigoAdvertenciaCartola[] = [];
  if (!saldoCuadra(movimientos)) advertencias.push("saldo_no_cuadra");
  if (omitidas > 0) advertencias.push("filas_omitidas");
  const fechas = movimientos.map((m) => m.fecha).sort();
  return {
    formato: nombreFormato(filas[iEnc] as Celda[], elegida.esExcel),
    movimientos,
    errores,
    advertencias,
    totalFilas: datos.length,
    omitidas,
    desde: fechas[0] ?? null,
    hasta: fechas[fechas.length - 1] ?? null,
  };
}
