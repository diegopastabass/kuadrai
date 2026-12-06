/**
 * Plan de importación de una cartola (T-13). Puro: arma los movimientos a
 * guardar a partir de lo que leyó el parser, con ids deterministas, glosa
 * enmascarada y RUT/nombre de origen extraídos. Sin Firestore ni cifrado: quien
 * guarda sella la glosa original y el RUT (`servidor.ts`).
 */
import { createHash } from "node:crypto";
import { enmascararGlosa, extraerNombreOrigen, extraerRut, type CodigoErrorFilaCartola, type ResultadoCartola } from "@kuadrai/integrations/cartola";
import { OPCIONES_BANCO, type CodigoBanco } from "./tipos";

/** Prefijo de los ids de movimientos subidos por archivo: solo esos se borran al revocar. */
export const PREFIJO_MOVIMIENTO_ARCHIVO = "mva-";

export interface MovimientoPlan {
  id: string;
  fila: number;
  fecha: string;
  monto: number;
  glosaEnmascarada: string;
  /** Glosa original limpia: SOLO para sellarla. Nunca se guarda en claro ni se loguea. */
  glosaOriginal: string;
  /** RUT normalizado de la glosa: SOLO para sellarlo y calcular el blind index. */
  rutOrigen?: string;
  nombreOrigen?: string;
}

export interface PlanCartola {
  cartolaId: string;
  banco: string;
  movimientos: MovimientoPlan[];
}

/**
 * Id del movimiento: hash del dueño, fecha, monto, glosa ENMASCARADA y su
 * ocurrencia en el archivo (dos movimientos idénticos el mismo día son dos
 * movimientos). Subir de nuevo el mismo archivo, o dos cartolas que se
 * traslapan, produce los mismos ids y no duplica.
 */
export function idMovimientoArchivo(uid: string, fecha: string, monto: number, glosaEnmascarada: string, ocurrencia: number): string {
  const clave = glosaEnmascarada.toUpperCase().replace(/\s+/g, " ").trim();
  return `${PREFIJO_MOVIMIENTO_ARCHIVO}${createHash("sha256").update(`${uid}\u0000${fecha}\u0000${monto}\u0000${clave}\u0000${ocurrencia}`).digest("hex").slice(0, 40)}`;
}

/** Id de la cartola: hash del dueño y del contenido del archivo. */
export function idCartolaArchivo(uid: string, bytes: Uint8Array): string {
  return `cartola-arch-${createHash("sha256").update(uid).update("\u0000").update(bytes).digest("hex").slice(0, 24)}`;
}

/** Etiqueta del banco: la elegida en el selector, o el formato detectado. */
export function etiquetaBanco(codigo: CodigoBanco | undefined, formato: string): string {
  const elegido = OPCIONES_BANCO.find((b) => b.value === codigo && b.value !== "otro");
  if (elegido) return elegido.label;
  if (formato.startsWith("Banco de Chile")) return "Banco de Chile";
  if (formato.startsWith("BancoEstado")) return "BancoEstado";
  return "Cartola subida";
}

export function planearCartola(uid: string, cartolaId: string, banco: string, r: Pick<ResultadoCartola, "movimientos">): PlanCartola {
  const ocurrencias = new Map<string, number>();
  const movimientos: MovimientoPlan[] = r.movimientos.map((m) => {
    const glosaEnmascarada = enmascararGlosa(m.glosa) || "(sin glosa)";
    const base = `${m.fecha}\u0000${m.monto}\u0000${glosaEnmascarada.toUpperCase()}`;
    const n = ocurrencias.get(base) ?? 0;
    ocurrencias.set(base, n + 1);
    const rutOrigen = extraerRut(m.glosa) ?? undefined;
    const nombreOrigen = extraerNombreOrigen(m.glosa);
    return {
      id: idMovimientoArchivo(uid, m.fecha, m.monto, glosaEnmascarada, n),
      fila: m.fila,
      fecha: m.fecha,
      monto: m.monto,
      glosaEnmascarada,
      glosaOriginal: m.glosa,
      ...(rutOrigen ? { rutOrigen } : {}),
      ...(nombreOrigen ? { nombreOrigen } : {}),
    };
  });
  return { cartolaId, banco, movimientos };
}

const MENSAJE_FILA: Record<CodigoErrorFilaCartola, string> = {
  celda_peligrosa: "trae una fórmula o un carácter no permitido al inicio de una celda",
  fecha_invalida: "fecha inválida",
  fecha_futura: "la fecha es posterior a hoy",
  monto_invalido: "monto inválido (en pesos, sin decimales)",
  cargo_y_abono: "trae cargo y abono a la vez",
};

export const MAX_DETALLES = 10;

/** Detalles para la persona: número de fila y motivo, nunca el contenido de la celda. */
export function detallesCartola(r: Pick<ResultadoCartola, "errores" | "advertencias" | "omitidas">): string[] {
  const out = r.errores.slice(0, MAX_DETALLES).map((e) => `Fila ${e.fila}: ${MENSAJE_FILA[e.codigo]}.`);
  if (r.errores.length > MAX_DETALLES) out.push(`Y ${r.errores.length - MAX_DETALLES} filas más con problemas.`);
  if (r.advertencias.includes("saldo_no_cuadra")) {
    out.push("Ojo: el saldo de la cartola no cuadra fila a fila. Puede faltar un movimiento o el archivo fue editado; revisa que sea la cartola completa del período.");
  }
  if (r.omitidas > 0) out.push(`${r.omitidas === 1 ? "1 fila no era un movimiento" : `${r.omitidas} filas no eran movimientos`} (totales, saldo inicial o notas): no se importaron.`);
  return out;
}
