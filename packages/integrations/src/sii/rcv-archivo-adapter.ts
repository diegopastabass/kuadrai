import {
  CODIGOS_DTE,
  ConsultaSiiSchema,
  DocumentoSiiSchema,
  esRutValido,
  normalizarRut,
  type ConsultaSii,
  type DocumentoSii,
  type ObligacionSii,
  type SiiConnector,
} from "@kuadrai/shared";
import { RCV_COLUMNAS_VERIFICADAS } from "./boletas-honorarios";
import { ArchivoCsvError, decodificarCsv, esCeldaPeligrosa, LIMITES_CSV_POR_DEFECTO, parsearCsv, sinInvisibles, type LimitesCsv } from "./csv";
import { esFechaReal } from "./fechas";

/**
 * RcvArchivoAdapter (§6.1): lee el CSV del Registro de Compras y Ventas que la
 * persona descargó ELLA MISMA desde sii.cl. Nunca pide clave tributaria ni
 * hace scraping. El RUT de la contraparte se valida (módulo 11) y se devuelve
 * APARTE del documento, en claro solo en memoria, para que quien guarda lo
 * selle con `obtenerSealer()`; el documento nunca lo lleva.
 */

/**
 * Columnas del RCV. [NO VERIFICADO] (docs/tributario-cl.md §Formatos): nombres
 * tomados de referencias secundarias; validar con un archivo real anonimizado.
 * Cada campo acepta varios encabezados; se comparan sin tildes ni mayúsculas.
 */
export const COLUMNAS_RCV = {
  tipoDoc: ["Tipo Doc", "Tipo Documento"],
  rut: ["RUT Proveedor", "RUT Cliente", "RUT Contraparte", "Rut Emisor", "Rut Receptor"],
  razonSocial: ["Razon Social", "Razón Social", "Nombre"],
  folio: ["Folio"],
  fecha: ["Fecha Docto", "Fecha Documento", "Fecha Emision"],
  montoExento: ["Monto Exento"],
  montoNeto: ["Monto Neto"],
  montoIva: ["Monto IVA Recuperable", "Monto IVA", "IVA"],
  montoTotal: ["Monto Total", "Total"],
} as const satisfies Record<string, readonly string[]>;

export type CampoRcv = keyof typeof COLUMNAS_RCV;
const CAMPOS_OBLIGATORIOS: readonly CampoRcv[] = ["tipoDoc", "rut", "folio", "fecha", "montoTotal"];

export type CodigoErrorFila =
  | "columnas_incompletas"
  | "celda_peligrosa"
  | "rut_invalido"
  | "tipo_no_soportado"
  | "folio_invalido"
  | "fecha_invalida"
  | "monto_invalido";

/** Error de una fila: número de fila (1 = primera fila de datos) y código. NUNCA el contenido. */
export interface ErrorFilaRcv {
  fila: number;
  codigo: CodigoErrorFila;
  campo?: CampoRcv;
}

export interface FilaRcv {
  fila: number;
  documento: DocumentoSii;
  /** RUT normalizado ("12345678-5"). Solo en memoria: quien guarda lo sella y calcula el blind index. */
  rutContraparte: string;
}

export interface ResultadoRcv {
  filas: FilaRcv[];
  errores: ErrorFilaRcv[];
  totalFilas: number;
}

export interface OpcionesRcv {
  /** Registro de ventas → documentos emitidos; registro de compras → recibidos. */
  direccion: "emitido" | "recibido";
  limites?: Partial<LimitesCsv>;
}

const CODIGOS_SOPORTADOS = new Set(Object.keys(CODIGOS_DTE).map(Number));
type CodigoDte = Extract<DocumentoSii["tipo"], { clase: "dte" }>["codigo"];

function normalizarEncabezado(h: string): string {
  return h
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Mapea cada campo a su índice de columna (o lanza `columnas_faltantes`). */
function mapearColumnas(encabezado: string[]): Partial<Record<CampoRcv, number>> {
  const normalizados = encabezado.map(normalizarEncabezado);
  const mapa: Partial<Record<CampoRcv, number>> = {};
  for (const campo of Object.keys(COLUMNAS_RCV) as CampoRcv[]) {
    const candidatos = COLUMNAS_RCV[campo].map(normalizarEncabezado);
    const idx = normalizados.findIndex((h) => candidatos.includes(h));
    if (idx >= 0) mapa[campo] = idx;
  }
  if (CAMPOS_OBLIGATORIOS.some((c) => mapa[c] === undefined)) throw new ArchivoCsvError("columnas_faltantes");
  return mapa;
}

/** "dd/mm/aaaa", "dd-mm-aaaa" o "aaaa-mm-dd" → "aaaa-mm-dd" (o null). [NO VERIFICADO] formato real del RCV. */
export function parsearFechaRcv(valor: string): string | null {
  const v = valor.trim();
  let iso: string | null = null;
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(v);
  if (dmy) iso = `${dmy[3]}-${(dmy[2] as string).padStart(2, "0")}-${(dmy[1] as string).padStart(2, "0")}`;
  else if (/^\d{4}-\d{2}-\d{2}$/.test(v)) iso = v;
  return iso && esFechaReal(iso) ? iso : null;
}

/** Monto entero CLP no negativo. Acepta separador de miles con punto ("1.234.567"). */
export function parsearMontoRcv(valor: string): number | null {
  const v = valor.trim();
  if (v === "") return 0;
  if (!/^\d{1,3}(\.\d{3})*$|^\d+$/.test(v)) return null;
  const n = Number(v.replace(/\./g, ""));
  return Number.isSafeInteger(n) ? n : null;
}

/** Texto libre (razón social): sin caracteres de control, recortado al largo del esquema. */
function limpiarTexto(valor: string, max: number): string {
  return sinInvisibles(valor.replace(/[\u0000-\u001f\u007f]/g, " ")).replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * No implementa `FuenteBoletasHonorarios` (T-46): las BHE no van en el RCV
 * (tipo `tipo_no_soportado`) y, como las columnas no están verificadas
 * (`columnasVerificadas === false`), nada del RCV puede escribir `emisorRutIndex`.
 */
export class RcvArchivoAdapter implements SiiConnector {
  readonly nombre = "rcv_archivo" as const;
  /** Las columnas del RCV están marcadas `[NO VERIFICADO]`: el RUT del archivo no identifica a un emisor. */
  readonly columnasVerificadas = RCV_COLUMNAS_VERIFICADAS;
  private readonly texto: string;
  private readonly opciones: OpcionesRcv;
  private resultado: ResultadoRcv | undefined;

  /** `contenido`: bytes o texto del archivo. Lanza `ArchivoCsvError` si es enorme. */
  constructor(contenido: Uint8Array | string, opciones: OpcionesRcv) {
    const maxBytes = opciones.limites?.maxBytes ?? LIMITES_CSV_POR_DEFECTO.maxBytes;
    this.texto = typeof contenido === "string" ? contenido : decodificarCsv(contenido, maxBytes);
    this.opciones = opciones;
  }

  /** Parsea y valida todo el archivo (una vez). Lanza `ArchivoCsvError` ante problemas del archivo completo. */
  procesar(): ResultadoRcv {
    if (this.resultado) return this.resultado;
    const filas = parsearCsv(this.texto, this.opciones.limites);
    const [encabezado, ...datos] = filas as [string[], ...string[][]];
    if (encabezado.some(esCeldaPeligrosa)) throw new ArchivoCsvError("formato_invalido");
    const mapa = mapearColumnas(encabezado);
    const ok: FilaRcv[] = [];
    const errores: ErrorFilaRcv[] = [];

    datos.forEach((celdas, i) => {
      const fila = i + 1;
      const r = this.procesarFila(celdas, mapa, fila);
      if ("codigo" in r) errores.push(r);
      else ok.push(r);
    });
    this.resultado = { filas: ok, errores, totalFilas: datos.length };
    return this.resultado;
  }

  private procesarFila(celdas: string[], mapa: Partial<Record<CampoRcv, number>>, fila: number): FilaRcv | ErrorFilaRcv {
    // 1) Inyección CSV: cualquier celda peligrosa invalida la fila completa.
    const peligrosa = celdas.findIndex(esCeldaPeligrosa);
    if (peligrosa >= 0) {
      const campo = (Object.keys(mapa) as CampoRcv[]).find((c) => mapa[c] === peligrosa);
      return { fila, codigo: "celda_peligrosa", ...(campo ? { campo } : {}) };
    }
    const celda = (campo: CampoRcv): string | undefined => {
      const idx = mapa[campo];
      return idx === undefined ? undefined : celdas[idx];
    };
    if (CAMPOS_OBLIGATORIOS.some((c) => celda(c) === undefined)) return { fila, codigo: "columnas_incompletas" };

    // 2) Tipo de documento.
    const codigo = Number((celda("tipoDoc") as string).trim());
    if (!Number.isInteger(codigo) || !CODIGOS_SOPORTADOS.has(codigo)) return { fila, codigo: "tipo_no_soportado", campo: "tipoDoc" };

    // 3) RUT (módulo 11). Se devuelve aparte, nunca en el documento.
    const rutCrudo = (celda("rut") as string).trim();
    const rut = esRutValido(rutCrudo) ? normalizarRut(rutCrudo) : null;
    if (!rut) return { fila, codigo: "rut_invalido", campo: "rut" };

    // 4) Folio y fecha.
    const folio = (celda("folio") as string).trim();
    if (!/^\d{1,18}$/.test(folio)) return { fila, codigo: "folio_invalido", campo: "folio" };
    const fecha = parsearFechaRcv(celda("fecha") as string);
    if (!fecha) return { fila, codigo: "fecha_invalida", campo: "fecha" };

    // 5) Montos enteros CLP.
    const montos: Record<"montoExento" | "montoNeto" | "montoIva" | "montoTotal", number> = { montoExento: 0, montoNeto: 0, montoIva: 0, montoTotal: 0 };
    for (const campo of ["montoExento", "montoNeto", "montoIva", "montoTotal"] as const) {
      const v = celda(campo);
      // El total es obligatorio: vacío no significa 0 (hallazgo B3).
      if (campo === "montoTotal" && (v === undefined || v.trim() === "")) return { fila, codigo: "monto_invalido", campo };
      const n = v === undefined ? 0 : parsearMontoRcv(v);
      if (n === null) return { fila, codigo: "monto_invalido", campo };
      montos[campo] = n;
    }

    // Segunda revisión sobre el texto ya limpio (hallazgo M1): nada que empiece como fórmula llega a guardarse.
    const contraparteNombre = limpiarTexto(celda("razonSocial") ?? "", 120);
    if (esCeldaPeligrosa(contraparteNombre)) return { fila, codigo: "celda_peligrosa", campo: "razonSocial" };

    const candidato = {
      tipo: { clase: "dte" as const, codigo: codigo as CodigoDte },
      direccion: this.opciones.direccion,
      folio,
      fechaEmision: fecha,
      contraparteNombre,
      neto: montos.montoNeto,
      iva: montos.montoIva,
      exento: montos.montoExento,
      // El total del RCV puede incluir otros impuestos: se respeta el informado.
      total: montos.montoTotal,
      moneda: "CLP",
      // El RCV no informa pagos: queda pendiente hasta conciliar.
      estadoPago: "pendiente" as const,
      origen: "rcv_archivo" as const,
    };
    const parsed = DocumentoSiiSchema.safeParse(candidato);
    if (!parsed.success) return { fila, codigo: "monto_invalido" };
    return { fila, documento: parsed.data, rutContraparte: rut };
  }

  async listarDocumentos(consulta: ConsultaSii): Promise<DocumentoSii[]> {
    const c = ConsultaSiiSchema.parse(consulta);
    return this.procesar()
      .filas.map((f) => f.documento)
      .filter((d) => d.fechaEmision >= c.desde && d.fechaEmision <= c.hasta && (c.direccion === "todos" || d.direccion === c.direccion));
  }

  /** El RCV no trae obligaciones (F29, giros): esas vienen del mock o de un proveedor autorizado. */
  async listarObligaciones(consulta: ConsultaSii): Promise<ObligacionSii[]> {
    ConsultaSiiSchema.parse(consulta);
    return [];
  }
}
