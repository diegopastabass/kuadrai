import type { CategoriaGasto, CategoriaMovimiento } from "@kuadrai/shared";
import { claveGlosa, normalizarGlosa, revisarGlosa } from "./glosa";

/**
 * Agente Explicador de gastos (E-10, RF-EXP-01/02, T-47). DETERMINISTA: sin
 * LLM, sin red, sin reloj ni azar. Cada movimiento queda con su categoría, la
 * regla que la asignó y una confianza; el resumen del mes sale de sumar
 * enteros CLP. Las glosas son DATO (RF-AGE-07): solo se buscan palabras
 * clave, nunca se interpreta lo que piden.
 *
 * No es asesoría financiera ni tributaria (R7): explica en qué se fue la plata,
 * no recomienda invertir ni ahorrar en un producto.
 */

export type Confianza = "alta" | "media" | "baja";

/** Movimiento tal como llega de la cartola (finanzas abiertas o archivo). Monto: + entra, − sale. */
export interface MovimientoEntrada {
  cuentaId: string;
  /** "YYYY-MM-DD" en hora de Santiago. */
  fecha: string;
  monto: number;
  glosa: string;
}

export interface MovimientoCategorizado {
  /** Id estable (hash de cuenta, fecha, monto y glosa, más un ordinal si se repite idéntico). */
  id: string;
  cuentaId: string;
  fecha: string;
  monto: number;
  /** Glosa limpia para mostrar (sin HTML ni invisibles, recortada). */
  glosa: string;
  /** Clave de agrupación de la glosa (normalizada, sin dígitos). No se muestra. */
  claveGlosa: string;
  categoria: CategoriaMovimiento;
  /** Código de la regla que asignó la categoría (p. ej. "impuestos.tgr", "propia", "otros.sin_regla"). */
  regla: string;
  confianza: Confianza;
  /** Quedó en "otros": ninguna regla lo reconoció. La interfaz pide revisarlo. */
  esOtros: boolean;
  /** La glosa parece una instrucción para un sistema: se trata como dato y se marca. */
  glosaSospechosa: boolean;
}

/** Tope por movimiento: más grande que esto se descarta (dato corrupto). Con MAX_MOVIMIENTOS las sumas no se salen de los enteros seguros. */
export const MONTO_MAXIMO_MOVIMIENTO = 1_000_000_000_000;
/** Máximo de movimientos que se procesan por llamada. */
export const MAX_MOVIMIENTOS = 5_000;

export const ETIQUETAS_CATEGORIA: Record<CategoriaMovimiento, string> = {
  arriendo: "Arriendo",
  insumos: "Insumos y materiales",
  transporte: "Transporte y envíos",
  servicios_basicos: "Servicios básicos",
  suscripciones: "Suscripciones",
  impuestos: "Impuestos (TGR y SII)",
  comisiones: "Comisiones del banco",
  sueldos_honorarios: "Sueldos y honorarios pagados",
  transferencias_personas: "Transferencias a personas",
  otros: "Otros (sin categoría)",
  ingreso: "Entradas",
  traspaso_propio: "Traspasos entre tus cuentas",
};

type Signo = "cargo" | "abono" | "cualquiera";

interface Regla {
  codigo: string;
  categoria: CategoriaMovimiento;
  signo: Signo;
  confianza: Confianza;
  patron: RegExp;
}

/**
 * Reglas por glosa o comercio, en orden: gana la primera que calza. Las
 * específicas (impuestos, comisiones, honorarios) van antes de las genéricas
 * ("transferencia", "proveedor"). Patrones sobre la glosa normalizada.
 */
export const REGLAS: readonly Regla[] = [
  { codigo: "traspaso.cuentas_propias", categoria: "traspaso_propio", signo: "cualquiera", confianza: "alta", patron: /\b(traspaso|entre cuentas propias|cuenta propia)\b/ },
  { codigo: "impuestos.tgr", categoria: "impuestos", signo: "cargo", confianza: "alta", patron: /\b(tgr|tesoreria)\b/ },
  { codigo: "impuestos.sii", categoria: "impuestos", signo: "cargo", confianza: "alta", patron: /\b(sii|f29|f22|ppm|iva|impuestos?|contribuciones)\b/ },
  { codigo: "comisiones.banco", categoria: "comisiones", signo: "cargo", confianza: "alta", patron: /\b(comision(es)?|mantencion|cargo por servicio|cobro administracion|intereses? (linea|sobregiro))\b/ },
  { codigo: "sueldos_honorarios", categoria: "sueldos_honorarios", signo: "cargo", confianza: "alta", patron: /\b(sueldos?|remuneracion(es)?|honorarios?|liquidacion de sueldo|anticipo de sueldo)\b/ },
  { codigo: "arriendo", categoria: "arriendo", signo: "cargo", confianza: "alta", patron: /\b(arriendo|alquiler|gastos comunes)\b/ },
  { codigo: "servicios_basicos", categoria: "servicios_basicos", signo: "cargo", confianza: "alta", patron: /\b(luz|electricidad|enel|cge|chilquinta|agua|aguas andinas|esval|essbio|gas|metrogas|lipigas|abastible|gasco|internet|fibra|telefonia|celular|movil|entel|movistar|wom|vtr)\b/ },
  { codigo: "suscripciones", categoria: "suscripciones", signo: "cargo", confianza: "alta", patron: /\b(suscripcion|subscription|membresia|netflix|spotify|canva|adobe|workspace|icloud|dropbox|shopify|plan mensual)\b/ },
  { codigo: "transporte.movilidad", categoria: "transporte", signo: "cargo", confianza: "alta", patron: /\b(uber|cabify|didi|metro|bip|red movilidad|bencina|combustible|copec|shell|aramco|petrobras|peaje|autopista|estacionamiento)\b/ },
  { codigo: "transporte.envios", categoria: "transporte", signo: "cargo", confianza: "media", patron: /\b(starken|chilexpress|bluexpress|blue express|correos de chile|envios?|despachos?|flete)\b/ },
  { codigo: "insumos.materiales", categoria: "insumos", signo: "cargo", confianza: "alta", patron: /\b(insumos?|materiales?|materia prima|arcillas?|esmaltes?|ferreteria|sodimac|embalajes?|packaging|mayorista)\b/ },
  { codigo: "insumos.proveedor", categoria: "insumos", signo: "cargo", confianza: "media", patron: /\bproveedor(es)?\b/ },
  { codigo: "transferencias_personas", categoria: "transferencias_personas", signo: "cargo", confianza: "media", patron: /\b(transferencia|transf|tef|trf)\b/ },
  { codigo: "ingreso.cobro", categoria: "ingreso", signo: "abono", confianza: "alta", patron: /\b(abono|transferencia recibida|transf de|deposito|link de cobro|payku|venta)\b/ },
];

/** Regla propia de la persona (corrigió la categoría de una glosa). Gana a las reglas por defecto. */
export type BuscarReglaPropia = (claveGlosa: string) => CategoriaMovimiento | undefined;

/** Una categoría de gasto solo vale para cargos; "ingreso" solo para abonos; un traspaso, para ambos. */
export function categoriaCompatible(categoria: CategoriaMovimiento, monto: number): boolean {
  if (categoria === "traspaso_propio") return true;
  if (categoria === "ingreso") return monto > 0;
  return monto < 0;
}

/** cyrb53: hash de 53 bits, determinista y sin dependencias (no es criptográfico: solo da ids estables). */
function hash53(texto: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < texto.length; i++) {
    const c = texto.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

const RE_FECHA = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** ¿El movimiento es usable? Monto entero seguro dentro del tope, fecha válida y glosa de texto. */
export function movimientoValido(m: MovimientoEntrada): boolean {
  return (
    typeof m === "object" &&
    m !== null &&
    typeof m.cuentaId === "string" &&
    typeof m.glosa === "string" &&
    typeof m.fecha === "string" &&
    RE_FECHA.test(m.fecha) &&
    Number.isSafeInteger(m.monto) &&
    Math.abs(m.monto) <= MONTO_MAXIMO_MOVIMIENTO
  );
}

function categorizarUno(m: MovimientoEntrada, buscarPropia?: BuscarReglaPropia): Omit<MovimientoCategorizado, "id"> {
  const revisada = revisarGlosa(m.glosa);
  const clave = claveGlosa(m.glosa);
  const normal = normalizarGlosa(m.glosa);
  const base = { cuentaId: m.cuentaId, fecha: m.fecha, monto: m.monto, glosa: revisada.visible, claveGlosa: clave, glosaSospechosa: revisada.posibleInstruccion };
  // Una glosa con patrones de instrucción se categoriza igual (por palabras), pero nunca con confianza alta.
  const tope = (c: Confianza): Confianza => (revisada.posibleInstruccion ? "baja" : c);

  if (m.monto === 0) return { ...base, categoria: "otros", regla: "otros.monto_cero", confianza: "baja", esOtros: true };

  const propia = buscarPropia?.(clave);
  if (propia && categoriaCompatible(propia, m.monto)) {
    return { ...base, categoria: propia, regla: "propia", confianza: tope("alta"), esOtros: propia === "otros" };
  }

  const signo: Signo = m.monto < 0 ? "cargo" : "abono";
  for (const r of REGLAS) {
    if (r.signo !== "cualquiera" && r.signo !== signo) continue;
    if (r.patron.test(normal)) return { ...base, categoria: r.categoria, regla: r.codigo, confianza: tope(r.confianza), esOtros: false };
  }
  if (signo === "abono") return { ...base, categoria: "ingreso", regla: "ingreso.generico", confianza: tope("media"), esOtros: false };
  return { ...base, categoria: "otros", regla: "otros.sin_regla", confianza: "baja", esOtros: true };
}

export interface ResultadoCategorizacion {
  movimientos: MovimientoCategorizado[];
  /** Movimientos descartados por inválidos (fecha, monto o tipo). */
  descartados: number;
  /** Se pasaron más de MAX_MOVIMIENTOS y se procesaron solo los primeros. */
  truncado: boolean;
}

/**
 * Categoriza movimientos. Devuelve los válidos ordenados por fecha (estable:
 * dentro del mismo día, el orden de llegada). Dos movimientos idénticos
 * conservan ids distintos (ordinal), así se puede marcar un posible duplicado.
 */
export function categorizarMovimientos(entrada: readonly MovimientoEntrada[], buscarPropia?: BuscarReglaPropia): ResultadoCategorizacion {
  const truncado = entrada.length > MAX_MOVIMIENTOS;
  const lote = truncado ? entrada.slice(0, MAX_MOVIMIENTOS) : entrada;
  const validos = lote.filter(movimientoValido);
  const ordenados = validos
    .map((m, i) => ({ m, i }))
    .sort((a, b) => (a.m.fecha === b.m.fecha ? a.i - b.i : a.m.fecha < b.m.fecha ? -1 : 1))
    .map(({ m }) => m);
  const vistos = new Map<string, number>();
  const movimientos = ordenados.map((m) => {
    const huella = `${m.cuentaId}|${m.fecha}|${m.monto}|${m.glosa}`;
    const n = (vistos.get(huella) ?? 0) + 1;
    vistos.set(huella, n);
    return { id: `mov-${hash53(huella)}${n > 1 ? `-${n}` : ""}`, ...categorizarUno(m, buscarPropia) };
  });
  return { movimientos, descartados: lote.length - validos.length, truncado };
}

// ---------------------------------------------------------------- Resumen mensual

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** "2026-11" → "noviembre". */
export function nombreDelMes(mes: string): string {
  const n = Number(mes.slice(5, 7));
  return MESES[n - 1] ?? mes;
}

/** "YYYY-MM" del mes anterior. */
export function mesPrevio(mes: string): string {
  const [y, m] = mes.split("-").map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

const fmtClp = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 });
/** "$12.345" (entero CLP). */
export function pesos(monto: number): string {
  return fmtClp.format(monto);
}

export interface CategoriaDelMes {
  categoria: CategoriaGasto;
  etiqueta: string;
  /** Gastado en el mes (positivo, entero CLP). */
  total: number;
  totalMesAnterior: number;
  /** total − totalMesAnterior (entero CLP; negativo = bajó). */
  diferencia: number;
  /** Variación en % redondeada a entero; `null` si el mes anterior fue 0 (no se divide por cero). */
  variacionPct: number | null;
  /** Parte del gasto del mes, en % entero. */
  porcentajeDelMes: number;
  cantidad: number;
}

export interface LoQueMasCrecio {
  categoria: CategoriaGasto;
  etiqueta: string;
  diferencia: number;
  variacionPct: number | null;
  frase: string;
}

export interface ResumenGastos {
  mes: string;
  mesAnterior: string;
  /** Gasto total del mes (sin traspasos entre cuentas propias). */
  totalGastos: number;
  totalGastosMesAnterior: number;
  totalEntradas: number;
  /** Categorías con gasto en el mes o en el anterior, de mayor a menor gasto del mes. */
  categorias: CategoriaDelMes[];
  masCrecio: LoQueMasCrecio | null;
  /** No hay movimientos del mes anterior: no se compara. */
  sinMesAnterior: boolean;
  /** Frase simple con cifras. */
  frase: string;
  /** Monto y cantidad que quedaron en "otros" (para pedir revisarlos). */
  otros: { total: number; cantidad: number };
  /** Avisos fijos (p. ej. "revísalo con tu contador" si hay impuestos u honorarios). */
  avisos: string[];
}

export const AVISO_NO_ASESORIA = "Esto ordena tus movimientos; no es asesoría financiera ni tributaria.";
export const AVISO_CONTADOR = "Hay pagos de impuestos u honorarios: revísalos con tu contador.";

function pct(parte: number, total: number): number {
  return total === 0 ? 0 : Math.round((parte * 100) / total);
}

/**
 * Resumen de gastos del mes `mes` ("YYYY-MM") contra el anterior. Solo cuentan
 * los cargos de categorías de gasto; los traspasos entre cuentas propias y las
 * entradas no son gasto.
 */
export function resumirGastos(movimientos: readonly MovimientoCategorizado[], mes: string): ResumenGastos {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) throw new RangeError("mes debe ser YYYY-MM");
  const anterior = mesPrevio(mes);
  const delMes = new Map<CategoriaGasto, { total: number; cantidad: number }>();
  const delAnterior = new Map<CategoriaGasto, number>();
  let totalEntradas = 0;
  let hayAnterior = false;

  for (const m of movimientos) {
    const mm = m.fecha.slice(0, 7);
    if (mm !== mes && mm !== anterior) continue;
    if (mm === anterior) hayAnterior = true;
    if (m.categoria === "ingreso") {
      if (mm === mes) totalEntradas += m.monto;
      continue;
    }
    if (m.categoria === "traspaso_propio" || m.monto >= 0) continue;
    const cat = m.categoria;
    const gasto = -m.monto;
    if (mm === mes) {
      const a = delMes.get(cat) ?? { total: 0, cantidad: 0 };
      delMes.set(cat, { total: a.total + gasto, cantidad: a.cantidad + 1 });
    } else {
      delAnterior.set(cat, (delAnterior.get(cat) ?? 0) + gasto);
    }
  }

  const totalGastos = [...delMes.values()].reduce((s, x) => s + x.total, 0);
  const totalGastosMesAnterior = [...delAnterior.values()].reduce((s, x) => s + x, 0);
  const cats = new Set<CategoriaGasto>([...delMes.keys(), ...delAnterior.keys()]);
  const categorias: CategoriaDelMes[] = [...cats]
    .map((categoria) => {
      const total = delMes.get(categoria)?.total ?? 0;
      const totalMesAnterior = delAnterior.get(categoria) ?? 0;
      const diferencia = total - totalMesAnterior;
      return {
        categoria,
        etiqueta: ETIQUETAS_CATEGORIA[categoria],
        total,
        totalMesAnterior,
        diferencia,
        variacionPct: totalMesAnterior === 0 ? null : Math.round((diferencia * 100) / totalMesAnterior),
        porcentajeDelMes: pct(total, totalGastos),
        cantidad: delMes.get(categoria)?.cantidad ?? 0,
      };
    })
    .sort((a, b) => b.total - a.total || b.totalMesAnterior - a.totalMesAnterior || a.categoria.localeCompare(b.categoria));

  const nombre = nombreDelMes(mes);
  const nombreAnt = nombreDelMes(anterior);
  let masCrecio: LoQueMasCrecio | null = null;
  if (hayAnterior) {
    const candidato = categorias.filter((c) => c.diferencia > 0).sort((a, b) => b.diferencia - a.diferencia || a.categoria.localeCompare(b.categoria))[0];
    if (candidato) {
      const detallePct = candidato.variacionPct === null ? `en ${nombreAnt} no tuviste gastos en esto` : `+${candidato.variacionPct} %`;
      masCrecio = {
        categoria: candidato.categoria,
        etiqueta: candidato.etiqueta,
        diferencia: candidato.diferencia,
        variacionPct: candidato.variacionPct,
        frase: `Lo que más creció fue ${candidato.etiqueta}: ${pesos(candidato.diferencia)} más que en ${nombreAnt} (${detallePct}).`,
      };
    }
  }

  const partes = [`En ${nombre} gastaste ${pesos(totalGastos)}.`];
  if (!hayAnterior) partes.push(`No hay datos de ${nombreAnt} para comparar.`);
  else {
    const dif = totalGastos - totalGastosMesAnterior;
    partes.push(dif === 0 ? `Lo mismo que en ${nombreAnt}.` : `Son ${pesos(Math.abs(dif))} ${dif > 0 ? "más" : "menos"} que en ${nombreAnt} (${pesos(totalGastosMesAnterior)}).`);
    partes.push(masCrecio ? masCrecio.frase : `Ninguna categoría subió respecto de ${nombreAnt}.`);
  }

  const otrosDelMes = delMes.get("otros");
  const avisos = [AVISO_NO_ASESORIA];
  if (delMes.has("impuestos") || delMes.has("sueldos_honorarios")) avisos.push(AVISO_CONTADOR);

  return {
    mes,
    mesAnterior: anterior,
    totalGastos,
    totalGastosMesAnterior,
    totalEntradas,
    categorias,
    masCrecio,
    sinMesAnterior: !hayAnterior,
    frase: partes.join(" "),
    otros: { total: otrosDelMes?.total ?? 0, cantidad: otrosDelMes?.cantidad ?? 0 },
    avisos,
  };
}
