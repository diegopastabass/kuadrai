import type { BankMovement, EvidenciaCompra } from "@kuadrai/shared";

/**
 * Detector PURO y determinista de compras sospechosas (E-11, T-42).
 *
 * Idea: comparar cada cargo reciente con el gasto mensual típico de la persona
 * (la MEDIANA de sus cargos por "mes" de 30 días, robusta a un mes raro). Si el
 * cargo es muchas veces ese gasto y además supera un piso absoluto, se marca.
 *
 * - Sin historia suficiente no se marca nada (evita falsos positivos).
 * - Los abonos (monto ≥ 0) se ignoran: solo cuentan los cargos.
 * - Solo se excluyen cargos por datos estructurados del servidor: categoría de
 *   transferencia propia, inversión o impuestos, o estado "conciliado"
 *   (`esCargoExcluido`). La glosa NUNCA excluye: la puede escribir un tercero.
 * - No usa `Date.now` ni azar: todo depende de `movimientos` y `hoy`.
 * - La glosa enmascarada solo se usa para reconocer el comercio en memoria;
 *   nunca sale en la evidencia (la evidencia lleva solo números y códigos).
 *
 * kuadrAI no retiene plata: una evidencia solo dispara una RETENCIÓN INTERNA
 * (suspender mandatos y no preparar pagos) hasta que la persona responda.
 */

export type ReglaCompraSospechosa = "monto_fuera_de_patron" | "categoria_nueva" | "comercio_nuevo";

export interface ConfigComprasSospechosas {
  /** Días hacia atrás desde `hoy` cuyos cargos se revisan. Lo anterior es historia. */
  ventanaRevisionDias: number;
  /** "Meses" (bloques de 30 días) mínimos de historia para opinar. */
  mesesMinHistoria: number;
  /** "Meses" máximos de historia que se miran (≤ 36, lo que admite el esquema). */
  mesesMaxHistoria: number;
  /** `monto_fuera_de_patron`: el cargo debe ser MAYOR a este múltiplo ×100 de la referencia. */
  multiploMinimoX100: number;
  /** Con `categoria_nueva` o `comercio_nuevo`, basta un múltiplo mayor a este ×100. */
  multiploConNovedadX100: number;
  /** Severidad "alta" si el múltiplo ×100 es mayor o igual a esto. */
  multiploAltaX100: number;
  /** Ningún cargo igual o menor a este piso (CLP) genera alerta, sea cual sea el múltiplo. */
  pisoAbsoluto: number;
  /** Si es true y la categoría tiene historia propia, la referencia es la de esa categoría. */
  referenciaPorCategoria: boolean;
}

/**
 * Valores por defecto (tabla de configuración, no hardcodeados en la lógica):
 *
 * | Parámetro | Valor | Por qué |
 * |---|---|---|
 * | ventanaRevisionDias | 30 | Revisa el último mes; lo anterior es historia |
 * | mesesMinHistoria | 3 | Con menos de 3 meses la mediana no es confiable |
 * | mesesMaxHistoria | 13 | Un año completo más el mes en curso: cubre estacionalidad (diciembre, marzo) |
 * | multiploMinimoX100 | 500 (5×) | Un gasto estacional duplica o triplica, rara vez quintuplica |
 * | multiploConNovedadX100 | 300 (3×) | Comercio o categoría nunca vistos + monto alto |
 * | multiploAltaX100 | 1000 (10×) | Severidad alta: 10 veces el gasto mensual o más |
 * | pisoAbsoluto | $300.000 | Bajo esto no se congela nada (umbral de 2.ª aprobación de mover-plata-cl) |
 * | referenciaPorCategoria | false | La referencia por defecto es el gasto mensual total |
 */
export const CONFIG_COMPRAS_SOSPECHOSAS: Readonly<ConfigComprasSospechosas> = Object.freeze({
  ventanaRevisionDias: 30,
  mesesMinHistoria: 3,
  mesesMaxHistoria: 13,
  multiploMinimoX100: 500,
  multiploConNovedadX100: 300,
  multiploAltaX100: 1000,
  pisoAbsoluto: 300_000,
  referenciaPorCategoria: false,
});

/**
 * Movimiento que recibe el detector.
 *
 * CONTRATO DE CONFIANZA:
 * - `categoria` y `estado` ("conciliado") deben venir del SERVIDOR o del
 *   AGREGADOR (ingesta de la cartola, motor de conciliación o reglas
 *   auditadas). NUNCA se derivan de la glosa ni del comentario que escribe
 *   quien transfiere ("TRANSF A J. PEREZ REF INVERSION" es la estafa de
 *   inversión típica): ese texto lo controla un tercero.
 * - El usuario NO debe poder editarlos de una forma que afecte la detección:
 *   si pudiera marcar un cargo como "impuestos" o "conciliado", lo sacaría del
 *   análisis. Una UI que deje recategorizar debe guardar la categoría del
 *   usuario en OTRO campo, o auditar el cambio y no aplicarlo aquí.
 * - La glosa solo sirve para reconocer el comercio (`comercio_nuevo`); nunca
 *   hace que un cargo deje de revisarse.
 */
export type MovimientoAnalizable = Pick<BankMovement, "id" | "fecha" | "monto" | "glosaEnmascarada"> &
  Partial<Pick<BankMovement, "categoria" | "estado">>;

/**
 * Categorías (asignadas por el servidor o el agregador, ver contrato arriba)
 * de cargos que NO son compras: transferencias propias, inversiones e
 * impuestos. Se comparan normalizadas (minúsculas, sin tildes, espacios o
 * guiones como "_"). NO incluye "traspaso" ni "pago de tarjeta" genéricos: los
 * traspasos y pagos de tarjeta a TERCEROS son el principal camino de fraude.
 */
export const CATEGORIAS_NO_COMPRA: ReadonlySet<string> = new Set([
  "transferencia_propia",
  "inversion",
  "inversiones",
  "impuestos",
  "impuesto",
  "tributario",
  "f29",
  "f22",
]);

function normalizarCategoria(c: string): string {
  return c
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s-]+/g, "_");
}

/**
 * true si el cargo no es una compra según DATOS ESTRUCTURADOS del servidor:
 * `categoria` en `CATEGORIAS_NO_COMPRA` o `estado === "conciliado"`. Estos
 * cargos nunca se marcan y no suman a la referencia de gasto. La glosa no se
 * mira (la puede escribir un tercero). Ante la duda, NO se excluye.
 *
 * TODO(T-42+): excluir transferencias cuyo RUT de destino (blind index) sea el
 * del dueño: es el camino correcto para "traspaso propio", cuando el cargo
 * traiga ese dato estructurado.
 */
export function esCargoExcluido(m: Pick<MovimientoAnalizable, "categoria" | "estado">): boolean {
  if (m.estado === "conciliado") return true;
  return !!m.categoria && CATEGORIAS_NO_COMPRA.has(normalizarCategoria(m.categoria));
}

export interface OpcionesDeteccion {
  /** "YYYY-MM-DD" en America/Santiago. */
  hoy: string;
  config?: Partial<ConfigComprasSospechosas>;
}

export type SeveridadCompra = "media" | "alta";

/** Severidad de una evidencia: "alta" si el cargo es `multiploAltaX100` (10×) la referencia o más. */
export function severidadDe(evidencia: Pick<EvidenciaCompra, "multiploX100">, config: Partial<ConfigComprasSospechosas> = {}): SeveridadCompra {
  const umbral = config.multiploAltaX100 ?? CONFIG_COMPRAS_SOSPECHOSAS.multiploAltaX100;
  return evidencia.multiploX100 >= umbral ? "alta" : "media";
}

const DIAS_POR_MES = 30;

function diaDe(fecha: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
  if (!m) throw new RangeError(`Fecha inválida: ${fecha}`);
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000);
}

/** Mediana entera (redondeo hacia abajo del promedio de los dos centrales). */
function mediana(valores: number[]): number {
  const v = [...valores].sort((a, b) => a - b);
  const n = v.length;
  if (n === 0) return 0;
  const medio = Math.floor(n / 2);
  return n % 2 === 1 ? v[medio]! : Math.floor((v[medio - 1]! + v[medio]!) / 2);
}

/** Clave de comercio: glosa enmascarada sin números ni símbolos (solo en memoria). */
export function claveComercio(glosaEnmascarada: string): string {
  return glosaEnmascarada
    .toUpperCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Z ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Múltiplo ×100 exacto en enteros: floor(monto × 100 / referencia). Se separa
 * en cociente y resto para no salir de los enteros seguros con montos grandes
 * (sin BigInt: apps/web compila con target ES2017).
 */
export function multiploX100(monto: number, referencia: number): number {
  if (!Number.isSafeInteger(monto) || !Number.isSafeInteger(referencia) || monto < 0 || referencia <= 0)
    throw new RangeError("multiploX100: montos enteros CLP, referencia > 0");
  let cociente = Math.floor(monto / referencia);
  let resto = monto - cociente * referencia;
  // Corrige el posible redondeo de la división en coma flotante.
  if (resto < 0) {
    cociente -= 1;
    resto += referencia;
  } else if (resto >= referencia) {
    cociente += 1;
    resto -= referencia;
  }
  return cociente * 100 + Math.floor((resto * 100) / referencia);
}

function validarConfig(c: ConfigComprasSospechosas): void {
  const enteros: Array<keyof ConfigComprasSospechosas> = [
    "ventanaRevisionDias",
    "mesesMinHistoria",
    "mesesMaxHistoria",
    "multiploMinimoX100",
    "multiploConNovedadX100",
    "multiploAltaX100",
    "pisoAbsoluto",
  ];
  for (const k of enteros) {
    const v = c[k] as number;
    if (!Number.isSafeInteger(v) || v < 0) throw new RangeError(`Config inválida: ${k}`);
  }
  if (c.mesesMinHistoria < 1 || c.mesesMaxHistoria > 36 || c.mesesMinHistoria > c.mesesMaxHistoria)
    throw new RangeError("Config inválida: meses de historia");
  if (c.ventanaRevisionDias < 1) throw new RangeError("Config inválida: ventanaRevisionDias");
}

interface Historia {
  /** Gasto por bloque de 30 días, del más reciente (0) al más antiguo. */
  bloques: number[];
  porCategoria: Map<string, number[]>;
  categorias: Set<string>;
  comercios: Set<string>;
}

function construirHistoria(cargos: MovimientoAnalizable[], inicioVentana: number, mesesMax: number): Historia {
  const bloques = new Array<number>(mesesMax).fill(0);
  const porCategoria = new Map<string, number[]>();
  const categorias = new Set<string>();
  const comercios = new Set<string>();
  let masAntiguo = -1;
  for (const m of cargos) {
    const dia = diaDe(m.fecha);
    if (dia >= inicioVentana) continue;
    const bloque = Math.floor((inicioVentana - 1 - dia) / DIAS_POR_MES);
    if (bloque >= mesesMax) continue;
    // Los excluidos cuentan como historia observada (el mes existe), pero no suman a la referencia.
    masAntiguo = Math.max(masAntiguo, bloque);
    if (esCargoExcluido(m)) continue;
    const monto = -m.monto;
    bloques[bloque]! += monto;
    if (m.categoria) {
      categorias.add(m.categoria);
      let b = porCategoria.get(m.categoria);
      if (!b) porCategoria.set(m.categoria, (b = new Array<number>(mesesMax).fill(0)));
      b[bloque]! += monto;
    }
    const comercio = claveComercio(m.glosaEnmascarada);
    if (comercio) comercios.add(comercio);
  }
  return {
    bloques: bloques.slice(0, masAntiguo + 1),
    porCategoria: new Map([...porCategoria].map(([k, b]) => [k, b.slice(0, masAntiguo + 1)])),
    categorias,
    comercios,
  };
}

/**
 * Detecta cargos recientes fuera del patrón de gasto. Devuelve evidencias
 * ordenadas por fecha y id, con montos enteros CLP y el múltiplo ×100. La
 * severidad se calcula aparte con `severidadDe` (misma config).
 */
export function detectarComprasSospechosas(movimientos: readonly MovimientoAnalizable[], opciones: OpcionesDeteccion): EvidenciaCompra[] {
  const config: ConfigComprasSospechosas = { ...CONFIG_COMPRAS_SOSPECHOSAS, ...opciones.config };
  validarConfig(config);
  const hoy = diaDe(opciones.hoy);
  const inicioVentana = hoy - config.ventanaRevisionDias + 1;

  // Solo cargos con monto entero; los abonos se ignoran. Orden estable para el determinismo.
  const cargos = movimientos
    .filter((m) => Number.isSafeInteger(m.monto) && m.monto < 0)
    .slice()
    .sort((a, b) => (a.fecha === b.fecha ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.fecha < b.fecha ? -1 : 1));

  const historia = construirHistoria(cargos, inicioVentana, config.mesesMaxHistoria);
  const mesesHistoria = historia.bloques.length;
  if (mesesHistoria < config.mesesMinHistoria) return [];
  const referenciaGlobal = mediana(historia.bloques);
  if (referenciaGlobal <= 0) return [];

  const out: EvidenciaCompra[] = [];
  for (const m of cargos) {
    const dia = diaDe(m.fecha);
    if (dia < inicioVentana || dia > hoy) continue;
    const monto = -m.monto;
    if (monto <= config.pisoAbsoluto || esCargoExcluido(m)) continue;

    let referencia = referenciaGlobal;
    if (config.referenciaPorCategoria && m.categoria) {
      const refCat = mediana(historia.porCategoria.get(m.categoria) ?? []);
      if (refCat > 0) referencia = refCat;
    }
    const multiplo = multiploX100(monto, referencia);

    const categoriaNueva = m.categoria !== undefined && m.categoria !== "" && !historia.categorias.has(m.categoria);
    const comercio = claveComercio(m.glosaEnmascarada);
    const comercioNuevo = comercio !== "" && !historia.comercios.has(comercio);
    const fueraDePatron = multiplo > config.multiploMinimoX100;
    const novedadConMonto = (categoriaNueva || comercioNuevo) && multiplo > config.multiploConNovedadX100;
    if (!fueraDePatron && !novedadConMonto) continue;

    const reglas: ReglaCompraSospechosa[] = [];
    if (fueraDePatron) reglas.push("monto_fuera_de_patron");
    if (categoriaNueva) reglas.push("categoria_nueva");
    if (comercioNuevo) reglas.push("comercio_nuevo");

    out.push({
      movimientoId: m.id,
      fecha: m.fecha,
      monto,
      referenciaMensual: referencia,
      multiploX100: multiplo,
      mesesHistoria,
      ...(m.categoria ? { categoria: m.categoria } : {}),
      reglas,
    });
  }
  return out;
}
