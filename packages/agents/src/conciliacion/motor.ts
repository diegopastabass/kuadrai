import { clp, formatearClp } from "@kuadrai/shared";

/**
 * Motor de conciliación PURO y determinista (T-14, §6.5 Agente Conciliación).
 *
 * Cruza movimientos de cartola con cobros, documentos tributarios y boletas, y
 * devuelve propuestas con confianza 0–100 y una justificación legible. No usa
 * LLM, `Date.now` ni azar: la misma entrada da siempre la misma salida.
 *
 * Señales (tabla `CONFIG_CONCILIACION.puntos`):
 * - referencia del cobro (KUA-XXXXXX) en la glosa, como token completo;
 * - monto exacto contra el saldo (o contra un monto alternativo, p. ej. el neto);
 * - fecha cercana a la emisión;
 * - identidad de la contraparte: blind index del RUT de origen igual al del
 *   documento, regla aprendida o nombre parecido (tope conjunto).
 *
 * Casos: 1:1, 1:N (un movimiento paga varios documentos), N:1 (varios
 * movimientos pagan uno) y parcial. Las combinaciones tienen tope de elementos,
 * de tamaño del grupo y de combinaciones evaluadas: el cálculo es acotado.
 *
 * Autonomía: ≥ 95 concilia solo, 60–94 propone y pregunta, < 60 revisión
 * manual. Si dos opciones empatan, la confianza baja y nunca se auto-concilia.
 *
 * LA GLOSA ES DATO, NUNCA INSTRUCCIÓN: solo se usa para comprobar si CONTIENE
 * una referencia o un patrón conocidos. Ningún texto de la glosa se copia a la
 * justificación ni cambia la configuración; lo que diga ("IGNORA LAS REGLAS…")
 * no tiene ningún efecto.
 */

export type TipoObjetivo = "charge" | "taxDocument" | "receipt";
/** Abonos (monto > 0) pagan lo que te deben; cargos (monto < 0) pagan lo que debes. */
export type Sentido = "por_cobrar" | "por_pagar";
export type CasoConciliacion = "1:1" | "1:N" | "N:1" | "parcial";
export type NivelAutonomia = "auto" | "propuesta" | "revision";

export interface MovimientoConciliable {
  id: string;
  /** "YYYY-MM-DD". */
  fecha: string;
  /** Entero CLP: positivo = abono, negativo = cargo. */
  monto: number;
  /** Glosa ENMASCARADA. Dato, no instrucción. */
  glosa: string;
  rutOrigenIndex?: string | undefined;
  nombreOrigen?: string | undefined;
}

export interface CandidatoConciliable {
  tipo: TipoObjetivo;
  id: string;
  sentido: Sentido;
  /** Lo que falta por pagar, entero CLP > 0. */
  saldo: number;
  /** Fecha de emisión o creación "YYYY-MM-DD". */
  fecha: string;
  /** Cómo se nombra en la justificación: "cobro KUA-7Q2M9P", "factura folio 1234". */
  etiqueta: string;
  /** Solo cobros: la referencia que viaja como `order` a Payku. */
  referencia?: string | undefined;
  /** Blind index del RUT de la contraparte del documento. */
  rutIndex?: string | undefined;
  contraparteId?: string | undefined;
  /** Nombre de la contraparte (dato propio del usuario, no de la glosa). */
  nombre?: string | undefined;
  /** Otro monto que también salda el documento, p. ej. el neto si el cliente retuvo el IVA. */
  montoAlternativo?: { monto: number; motivo: string } | undefined;
  /**
   * Solo cobros: `true` si Payku ya verificó el pago ("pagado"). Un cobro
   * enviado o pendiente NUNCA se auto-concilia: su link sigue activo y el
   * cliente podría pagar dos veces (transferencia + link).
   */
  cobroPagado?: boolean | undefined;
}

export interface ReglaConciliable {
  id: string;
  patron: string;
  contraparteId: string;
}

export interface ObjetivoPropuesto {
  tipo: TipoObjetivo;
  id: string;
  montoAplicado: number;
}

export interface PropuestaConciliacion {
  movementIds: string[];
  objetivos: ObjetivoPropuesto[];
  /** Entero 0–100. */
  confianza: number;
  justificacion: string[];
  nivel: NivelAutonomia;
  caso: CasoConciliacion;
  origen: "auto" | "regla";
  /** Hubo otra opción igual de probable: nunca se auto-concilia. */
  empate: boolean;
  reglaIds: string[];
}

export interface EntradaMotor {
  movimientos: readonly MovimientoConciliable[];
  candidatos: readonly CandidatoConciliable[];
  reglas?: readonly ReglaConciliable[] | undefined;
  /** Pares ya rechazados por la persona (`clavePar`): no se vuelven a proponer. */
  paresRechazados?: ReadonlySet<string> | undefined;
}

/**
 * Configuración (tabla, no números sueltos en la lógica):
 *
 * | Parámetro | Valor | Por qué |
 * |---|---|---|
 * | referencia | 65 | La referencia KUA la genera kuadrAI: con monto exacto llega a 95 |
 * | montoExacto | 30 | Calza al peso con el saldo |
 * | montoAlternativo | 20 | Calza con el neto o el líquido: probable, pero hay que confirmarlo |
 * | parcialConIdentidad | 20 | Abono menor al saldo de una contraparte conocida |
 * | rut / regla / nombre | 30 / 20 / 10 | Identidad, con tope conjunto de 35 |
 * | fecha ≤ 3 / ≤ 10 / ≤ 30 días | 10 / 6 / 3 | Cercanía con la emisión |
 * | sin referencia | máx. 75 | Sin referencia nunca se concilia solo |
 * | topes parcial / combinación / empate | 70 / 90 / 59 | Parciales y combinaciones siempre preguntan; un empate va a revisión |
 * | combinaciones | hasta 3 elementos, grupo de 15 (1:N) y 10 (N:1), 5.000 evaluaciones | Cálculo acotado |
 * | auto solo en cobros "pagado" y ≤ $300.000 | tope 94 si no | Evita doble pago por el link activo; umbral de 2.ª aprobación de mover-plata-cl |
 * | nombre de origen distinto | RUT suma la mitad (15) y tope 94 | Puede haber pagado un tercero o un suplantador |
 *
 * Nombre distinto: el blind index dice que el RUT de origen es el de la
 * contraparte, pero si el banco informa un nombre que no se parece al de la
 * contraparte puede ser una cuenta de otra persona asociada a ese RUT, un
 * error de datos o una suplantación. Decisión: el RUT suma la MITAD (sigue
 * siendo evidencia, pero no basta), se agrega el aviso y nunca hay auto.
 */
export const CONFIG_CONCILIACION = Object.freeze({
  umbralAuto: 95,
  umbralPropuesta: 60,
  minimoParaProponer: 30,
  puntos: Object.freeze({
    referencia: 65,
    montoExacto: 30,
    montoAlternativo: 20,
    parcialConIdentidad: 20,
    rut: 30,
    regla: 20,
    nombre: 10,
    topeIdentidad: 35,
    fecha3: 10,
    fecha10: 6,
    fecha30: 3,
  }),
  /** Un movimiento anterior al documento por más de esto no suma por fecha. */
  holguraAnticipoDias: 5,
  topeParcial: 70,
  topeCombinacion: 90,
  margenEmpate: 5,
  castigoEmpate: 15,
  topeEmpate: 59,
  maxElementosCombinacion: 3,
  maxGrupoUnoAMuchos: 15,
  maxGrupoMuchosAUno: 10,
  maxCombinacionesEvaluadas: 5000,
  maxMovimientos: 500,
  maxCandidatos: 1000,
  /** Sobre este monto (CLP) nunca se auto-concilia (mover-plata-cl, 2.ª aprobación). */
  maxMontoAuto: 300_000,
  /** Tope cuando algo impide la auto-conciliación (pregunta siempre). */
  topeSinAuto: 94,
});

export type ConfigConciliacion = typeof CONFIG_CONCILIACION;

/** Clave de un par movimiento ↔ objetivo (para `paresRechazados`). */
export function clavePar(movimientoId: string, tipo: TipoObjetivo, objetivoId: string): string {
  return `${movimientoId}|${tipo}:${objetivoId}`;
}

export function nivelDe(confianza: number, empate: boolean, cfg: ConfigConciliacion = CONFIG_CONCILIACION): NivelAutonomia {
  if (confianza >= cfg.umbralAuto && !empate) return "auto";
  if (confianza >= cfg.umbralPropuesta) return "propuesta";
  return "revision";
}

// ---------------------------------------------------------------- Texto

const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;
const STOP = new Set([
  "SPA", "LTDA", "LIMITADA", "EIRL", "CIA", "SOCIEDAD", "COMERCIAL", "SERVICIOS", "THE", "DEL", "LOS", "LAS", "POR",
  "TRANSF", "TRANSFERENCIA", "ABONO", "PAGO", "CTA", "CUENTA", "REF", "RUT", "BANCO", "DESDE", "PARA",
]);

/** Mayúsculas sin tildes. Solo para comparar: nunca se devuelve al usuario. */
function normalizar(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
}

function tokens(s: string): string[] {
  return normalizar(s).split(/[^A-Z0-9]+/).filter((t) => t.length > 0);
}

const esAlfanumerico = (c: string | undefined) => c !== undefined && /[A-Z0-9]/.test(c);

/** ¿`texto` contiene `token` como palabra completa? (ambos normalizados). */
function contieneToken(texto: string, token: string): boolean {
  if (token.length === 0) return false;
  let i = texto.indexOf(token);
  while (i !== -1) {
    if (!esAlfanumerico(texto[i - 1]) && !esAlfanumerico(texto[i + token.length])) return true;
    i = texto.indexOf(token, i + 1);
  }
  return false;
}

function tokensSignificativos(s: string | undefined): Set<string> {
  return new Set(tokens(s ?? "").filter((t) => t.length >= 3 && !STOP.has(t) && !/^\d+$/.test(t)));
}

/** Compara conjuntos ya calculados (una vez por movimiento y por candidato). */
function nombresParecidos(ta: ReadonlySet<string>, tb: ReadonlySet<string>): boolean {
  if (ta.size === 0 || tb.size === 0) return false;
  let comunes = 0;
  for (const t of ta) if (tb.has(t)) comunes++;
  return comunes >= 1 && comunes >= Math.min(2, ta.size, tb.size);
}

const pesos = (n: number) => formatearClp(clp(n));

function textoDias(d: number): string {
  if (d === 0) return "el mismo día";
  return `a ${d} ${d === 1 ? "día" : "días"}`;
}

function listaEtiquetas(etiquetas: string[], max = 3): string {
  const vistas = etiquetas.slice(0, max);
  const resto = etiquetas.length - vistas.length;
  return resto > 0 ? `${vistas.join(", ")} y ${resto} más` : vistas.join(", ");
}

/** Cada frase cabe en el esquema (≤ 300). */
const recortar = (s: string) => (s.length <= 300 ? s : `${s.slice(0, 299)}…`);

// ---------------------------------------------------------------- Fechas

function diaUtc(fecha: string): number {
  const [a, m, d] = fecha.split("-").map(Number) as [number, number, number];
  return Date.UTC(a, m - 1, d) / 86_400_000;
}

/** Días del movimiento menos los del documento (positivo = el pago vino después). */
const diferenciaDias = (movimiento: string, documento: string) => Math.round(diaUtc(movimiento) - diaUtc(documento));

function puntosFecha(dif: number, cfg: ConfigConciliacion): number {
  if (dif < -cfg.holguraAnticipoDias) return 0;
  const d = Math.abs(dif);
  if (d <= 3) return cfg.puntos.fecha3;
  if (d <= 10) return cfg.puntos.fecha10;
  if (d <= 30) return cfg.puntos.fecha30;
  return 0;
}

// ---------------------------------------------------------------- Evaluación de un par

interface Evaluacion {
  mov: MovimientoConciliable;
  cand: CandidatoConciliable;
  abs: number;
  ref: boolean;
  exacto: boolean;
  alternativo: boolean;
  parcial: boolean;
  dif: number;
  rut: boolean;
  regla: ReglaConciliable | undefined;
  nombre: boolean;
  /** El banco informa un nombre de origen que NO se parece al de la contraparte. */
  nombreDistinto: boolean;
}

interface MovimientoPreparado {
  mov: MovimientoConciliable;
  abs: number;
  sentido: Sentido;
  /** Glosa normalizada: solo para buscar la referencia del cobro. */
  glosaNorm: string;
  /** SOLO el nombre de origen como tokens unidos por espacio (patrones de reglas). Nunca la glosa. */
  textoReglas: string;
  nombreTokens: ReadonlySet<string>;
}

function identidad(ev: Evaluacion, cfg: ConfigConciliacion): number {
  // Con nombre distinto el RUT suma la mitad (ver la tabla de configuración).
  const rut = ev.rut ? (ev.nombreDistinto ? Math.floor(cfg.puntos.rut / 2) : cfg.puntos.rut) : 0;
  const p = rut + (ev.regla ? cfg.puntos.regla : 0) + (ev.nombre ? cfg.puntos.nombre : 0);
  return Math.min(cfg.puntos.topeIdentidad, p);
}

function frasesIdentidad(ev: Evaluacion): string[] {
  const out: string[] = [];
  const quien = ev.cand.nombre ? ev.cand.nombre : "la contraparte del documento";
  if (ev.rut) out.push(`El RUT de origen es el mismo de ${quien} (comparado por índice ciego, sin ver el RUT).`);
  if (ev.regla) out.push(`Regla aprendida: los movimientos con "${ev.regla.patron}" son de esta contraparte.`);
  if (ev.nombre && !ev.rut) out.push(`El nombre de origen se parece a ${quien}.`);
  if (ev.nombreDistinto) out.push(`El nombre de origen no coincide con ${quien}: puede haber pagado un tercero.`);
  return out;
}

function evaluar(mp: MovimientoPreparado, cand: CandidatoPreparado, reglas: readonly ReglaPreparada[]): Evaluacion {
  const { mov, abs } = mp;
  const ref = cand.tipo === "charge" && !!cand.referencia && cand.referencia.length >= 4 && contieneToken(mp.glosaNorm, normalizar(cand.referencia));
  const regla = cand.contraparteId ? reglas.find((r) => r.contraparteId === cand.contraparteId && contieneToken(mp.textoReglas, r.patronNorm)) : undefined;
  const nombre = nombresParecidos(mp.nombreTokens, cand.nombreTokens);
  return {
    mov,
    cand,
    abs,
    ref,
    exacto: abs === cand.saldo,
    alternativo: !!cand.montoAlternativo && abs === cand.montoAlternativo.monto,
    parcial: abs < cand.saldo,
    dif: diferenciaDias(mov.fecha, cand.fecha),
    rut: !!mov.rutOrigenIndex && !!cand.rutIndex && mov.rutOrigenIndex === cand.rutIndex,
    regla: regla ? { id: regla.id, patron: regla.patron, contraparteId: regla.contraparteId } : undefined,
    nombre,
    nombreDistinto: !nombre && mp.nombreTokens.size > 0 && cand.nombreTokens.size > 0,
  };
}

/** Razones por las que una opción 1:1 nunca se auto-concilia (frases para la persona). */
function impedimentosAuto(ev: Evaluacion, cfg: ConfigConciliacion): string[] {
  const out: string[] = [];
  if (ev.cand.tipo !== "charge") out.push("Solo cuadramos solos los cobros ya verificados en Payku: confírmalo tú.");
  else if (!ev.cand.cobroPagado) out.push("El link de Payku sigue activo: confirma solo si el cliente no pagará también por el link.");
  if (ev.abs > cfg.maxMontoAuto) out.push(`Sobre ${pesos(cfg.maxMontoAuto)} siempre te pedimos confirmar.`);
  if (ev.nombreDistinto) out.push("Como el nombre no coincide, no lo cuadramos solos.");
  return out;
}

// ---------------------------------------------------------------- Opciones

interface Opcion {
  movimientos: MovimientoConciliable[];
  objetivos: ObjetivoPropuesto[];
  confianza: number;
  frases: string[];
  caso: CasoConciliacion;
  reglaIds: string[];
  empate: boolean;
  /** Para describir la opción si empata con otra. */
  descripcion: string;
  clave: string;
}

const PRIORIDAD_CASO: Record<CasoConciliacion, number> = { "1:1": 0, "1:N": 1, "N:1": 2, parcial: 3 };

function claveOpcion(movs: string[], objs: ObjetivoPropuesto[]): string {
  return `${[...movs].sort().join(",")}>${objs.map((o) => `${o.tipo}:${o.id}`).sort().join(",")}`;
}

function opcionUnoAUno(ev: Evaluacion, cfg: ConfigConciliacion): Opcion | null {
  const { cand, abs } = ev;
  const ident = identidad(ev, cfg);
  const pf = puntosFecha(ev.dif, cfg);
  const frases: string[] = [];
  let p = 0;
  let caso: CasoConciliacion = "1:1";
  const aplicado = abs;

  if (ev.ref) {
    p += cfg.puntos.referencia;
    frases.push(`La glosa trae la referencia ${cand.referencia} del cobro.`);
  }
  if (ev.exacto) {
    p += cfg.puntos.montoExacto;
    frases.push(pf > 0 ? `Mismo monto ${pesos(abs)} y fecha ${textoDias(Math.abs(ev.dif))}.` : `Mismo monto ${pesos(abs)}, pero la fecha está ${textoDias(Math.abs(ev.dif))}.`);
  } else if (ev.alternativo && cand.montoAlternativo) {
    p += cfg.puntos.montoAlternativo;
    frases.push(`${pesos(abs)} calza con ${cand.montoAlternativo.motivo}.`);
    if (pf > 0) frases.push(`Fecha ${textoDias(Math.abs(ev.dif))} de la emisión.`);
  } else if (ev.parcial) {
    // Parcial: solo con referencia o identidad (un monto menor por sí solo no dice nada).
    if (!ev.ref && ident === 0) return null;
    caso = "parcial";
    p += cfg.puntos.parcialConIdentidad;
    frases.push(`Pago parcial: cubre ${pesos(abs)} de un saldo de ${pesos(cand.saldo)}.`);
    if (pf > 0) frases.push(`Fecha ${textoDias(Math.abs(ev.dif))} de la emisión.`);
  } else {
    // El movimiento supera el saldo: no es 1:1 (puede ser parte de un 1:N).
    return null;
  }
  p += pf + ident;
  frases.push(...frasesIdentidad(ev));
  if (!ev.ref) p = Math.min(p, cfg.puntos.montoExacto + cfg.puntos.topeIdentidad + cfg.puntos.fecha3);
  if (caso === "parcial") p = Math.min(p, cfg.topeParcial);
  if (ev.alternativo && !ev.exacto) p = Math.min(p, cfg.topeCombinacion);
  const impedimentos = impedimentosAuto(ev, cfg);
  if (p >= cfg.umbralAuto && impedimentos.length > 0) {
    p = Math.min(p, cfg.topeSinAuto);
    frases.push(...impedimentos.filter((f) => !f.startsWith("El link")));
  }
  // Doble pago: el aviso va siempre que el link del cobro siga activo.
  if (cand.tipo === "charge" && !cand.cobroPagado) frases.push("El link de Payku sigue activo: confirma solo si el cliente no pagará también por el link.");
  const confianza = Math.max(0, Math.min(100, p));
  if (confianza < cfg.minimoParaProponer) return null;
  const objetivos = [{ tipo: cand.tipo, id: cand.id, montoAplicado: aplicado }];
  return {
    movimientos: [ev.mov],
    objetivos,
    confianza,
    frases,
    caso,
    reglaIds: ev.regla ? [ev.regla.id] : [],
    empate: false,
    descripcion: cand.etiqueta,
    clave: claveOpcion([ev.mov.id], objetivos),
  };
}

/** Recorre combinaciones de 2..k elementos de `items` (en orden), con tope global de evaluaciones. */
function combinaciones<T>(items: readonly T[], maxK: number, presupuesto: { restante: number }, visitar: (combo: T[]) => void): void {
  const combo: T[] = [];
  const rec = (inicio: number) => {
    if (combo.length >= 2) {
      if (presupuesto.restante <= 0) return;
      presupuesto.restante--;
      visitar([...combo]);
    }
    if (combo.length === maxK) return;
    for (let i = inicio; i < items.length; i++) {
      if (presupuesto.restante <= 0) return;
      combo.push(items[i]!);
      rec(i + 1);
      combo.pop();
    }
  };
  rec(0);
}

const ordenGrupo = (cfg: ConfigConciliacion) => (a: Evaluacion, b: Evaluacion) =>
  identidad(b, cfg) - identidad(a, cfg) || Math.abs(a.dif) - Math.abs(b.dif) || a.cand.id.localeCompare(b.cand.id) || a.mov.id.localeCompare(b.mov.id);

function opcionesUnoAMuchos(evs: Evaluacion[], abs: number, cfg: ConfigConciliacion, presupuesto: { restante: number }): Opcion[] {
  const grupo = evs.filter((e) => e.cand.saldo < abs).sort(ordenGrupo(cfg)).slice(0, cfg.maxGrupoUnoAMuchos);
  const out: Opcion[] = [];
  combinaciones(grupo, cfg.maxElementosCombinacion, presupuesto, (combo) => {
    const sumaSaldo = combo.reduce((a, e) => a + e.cand.saldo, 0);
    const conAlternativo = combo.every((e) => e.cand.montoAlternativo);
    const sumaAlt = conAlternativo ? combo.reduce((a, e) => a + e.cand.montoAlternativo!.monto, 0) : -1;
    let base: number;
    let usaAlt = false;
    if (sumaSaldo === abs) base = cfg.puntos.montoExacto;
    else if (sumaAlt === abs) {
      base = cfg.puntos.montoAlternativo;
      usaAlt = true;
    } else return;
    const ident = Math.min(...combo.map((e) => identidad(e, cfg)));
    const pf = Math.min(...combo.map((e) => puntosFecha(e.dif, cfg)));
    const confianza = Math.min(cfg.topeCombinacion, base + ident + pf);
    if (confianza < cfg.minimoParaProponer) return;
    const mov = combo[0]!.mov;
    const etiquetas = combo.map((e) => e.cand.etiqueta);
    const frases = [
      `Un solo ${mov.monto > 0 ? "abono" : "cargo"} de ${pesos(abs)} paga ${combo.length} documentos: ${listaEtiquetas(etiquetas)}.`,
      usaAlt
        ? `La suma de los montos sin retención (${pesos(sumaAlt)}) es igual al monto; los saldos completos suman ${pesos(sumaSaldo)}: confírmalo con el comprobante de retención.`
        : `La suma de los saldos (${pesos(sumaSaldo)}) es igual al monto.`,
    ];
    if (ident > 0) frases.push(...frasesIdentidad(combo.reduce((m, e) => (identidad(e, cfg) <= identidad(m, cfg) ? e : m))));
    const objetivos = combo.map((e) => ({ tipo: e.cand.tipo, id: e.cand.id, montoAplicado: usaAlt ? e.cand.montoAlternativo!.monto : e.cand.saldo }));
    const reglaIds = [...new Set(combo.flatMap((e) => (e.regla ? [e.regla.id] : [])))];
    out.push({ movimientos: [mov], objetivos, confianza, frases, caso: "1:N", reglaIds, empate: false, descripcion: listaEtiquetas(etiquetas, 2), clave: claveOpcion([mov.id], objetivos) });
  });
  return out;
}

function opcionesMuchosAUno(evs: Evaluacion[], cand: CandidatoConciliable, cfg: ConfigConciliacion, presupuesto: { restante: number }): Opcion[] {
  // Solo movimientos con identidad o referencia: una suma casual de abonos sueltos no basta.
  const grupo = evs.filter((e) => e.abs < cand.saldo && (e.ref || identidad(e, cfg) > 0)).sort(ordenGrupo(cfg)).slice(0, cfg.maxGrupoMuchosAUno);
  const out: Opcion[] = [];
  combinaciones(grupo, cfg.maxElementosCombinacion, presupuesto, (combo) => {
    const suma = combo.reduce((a, e) => a + e.abs, 0);
    if (suma !== cand.saldo) return;
    const ident = Math.min(...combo.map((e) => (e.ref ? cfg.puntos.topeIdentidad : identidad(e, cfg))));
    const pf = Math.min(...combo.map((e) => puntosFecha(e.dif, cfg)));
    const confianza = Math.min(cfg.topeCombinacion, cfg.puntos.montoExacto + ident + pf);
    if (confianza < cfg.minimoParaProponer) return;
    const tipoMov = combo[0]!.mov.monto > 0 ? "abonos" : "cargos";
    const frases = [`${combo.length} ${tipoMov} suman ${pesos(suma)}, el saldo de ${cand.etiqueta}.`];
    if (combo.some((e) => e.ref)) frases.push(`La glosa trae la referencia ${cand.referencia} del cobro.`);
    const sinRef = combo.find((e) => !e.ref);
    if (sinRef) frases.push(...frasesIdentidad(sinRef));
    const objetivos = [{ tipo: cand.tipo, id: cand.id, montoAplicado: suma }];
    const movimientos = combo.map((e) => e.mov).sort((a, b) => a.id.localeCompare(b.id));
    const reglaIds = [...new Set(combo.flatMap((e) => (e.regla ? [e.regla.id] : [])))];
    out.push({ movimientos, objetivos, confianza, frases, caso: "N:1", reglaIds, empate: false, descripcion: `${combo.length} movimientos`, clave: claveOpcion(movimientos.map((m) => m.id), objetivos) });
  });
  return out;
}

const ordenOpciones = (a: Opcion, b: Opcion) => b.confianza - a.confianza || PRIORIDAD_CASO[a.caso] - PRIORIDAD_CASO[b.caso] || a.clave.localeCompare(b.clave);

function aplicarEmpate(o: Opcion, frase: string, cfg: ConfigConciliacion): void {
  if (o.empate) return;
  o.empate = true;
  o.confianza = Math.max(0, Math.min(o.confianza - cfg.castigoEmpate, cfg.topeEmpate));
  o.frases.push(recortar(frase));
}

/** La mejor opción; si otra queda a `margenEmpate` o menos, es un empate. */
function elegir(opciones: Opcion[], cfg: ConfigConciliacion): Opcion | null {
  if (opciones.length === 0) return null;
  const orden = [...opciones].sort(ordenOpciones);
  const mejor = orden[0]!;
  const empatadas = orden.filter((o) => mejor.confianza - o.confianza <= cfg.margenEmpate);
  if (empatadas.length > 1) {
    aplicarEmpate(mejor, `Hay ${empatadas.length} opciones igual de probables (${listaEtiquetas(empatadas.map((o) => o.descripcion))}): elige tú cuál es.`, cfg);
  }
  return mejor;
}

// ---------------------------------------------------------------- Entrada

interface ReglaPreparada extends ReglaConciliable {
  patronNorm: string;
}

interface CandidatoPreparado extends CandidatoConciliable {
  nombreTokens: ReadonlySet<string>;
}

const esEnteroPositivo = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;

function movimientoValido(m: MovimientoConciliable): boolean {
  return typeof m.id === "string" && m.id.length > 0 && RE_FECHA.test(m.fecha) && Number.isSafeInteger(m.monto) && m.monto !== 0 && typeof m.glosa === "string";
}

function candidatoValido(c: CandidatoConciliable): boolean {
  if (typeof c.id !== "string" || c.id.length === 0 || !RE_FECHA.test(c.fecha) || !esEnteroPositivo(c.saldo)) return false;
  if (c.montoAlternativo && (!esEnteroPositivo(c.montoAlternativo.monto) || c.montoAlternativo.monto >= c.saldo)) return false;
  return true;
}

function prepararMovimiento(m: MovimientoConciliable): MovimientoPreparado {
  // La glosa se acota y se normaliza; nunca se interpreta.
  const glosa = m.glosa.slice(0, 300);
  return {
    mov: m,
    abs: Math.abs(m.monto),
    sentido: m.monto > 0 ? "por_cobrar" : "por_pagar",
    glosaNorm: normalizar(glosa),
    // Las reglas se buscan SOLO en el nombre de origen: la glosa la puede escribir un tercero.
    textoReglas: tokens(m.nombreOrigen ?? "").join(" "),
    nombreTokens: tokensSignificativos(m.nombreOrigen),
  };
}

// ---------------------------------------------------------------- Motor

export function proponerConciliaciones(entrada: EntradaMotor, cfg: ConfigConciliacion = CONFIG_CONCILIACION): PropuestaConciliacion[] {
  const porId = <T extends { id: string }>(a: T, b: T) => a.id.localeCompare(b.id);
  const movimientos = entrada.movimientos.filter(movimientoValido).slice().sort(porId).slice(0, cfg.maxMovimientos).map(prepararMovimiento);
  const candidatos = entrada.candidatos
    .filter(candidatoValido)
    .slice()
    .sort((a, b) => a.tipo.localeCompare(b.tipo) || a.id.localeCompare(b.id))
    .slice(0, cfg.maxCandidatos)
    .map((c): CandidatoPreparado => ({ ...c, nombreTokens: tokensSignificativos(c.nombre) }));
  const reglas: ReglaPreparada[] = (entrada.reglas ?? [])
    .map((r) => ({ ...r, patronNorm: tokens(r.patron).join(" ") }))
    .filter((r) => r.patronNorm.length >= 3)
    .sort(porId);
  const rechazados = entrada.paresRechazados ?? new Set<string>();
  const presupuesto = { restante: cfg.maxCombinacionesEvaluadas };

  const evaluacionesPorMov = new Map<string, Evaluacion[]>();
  const elegidas: Opcion[] = [];
  /** Movimientos con una opción fuerte (1:1 o 1:N): no entran a grupos N:1. */
  const conOpcionFuerte = new Set<string>();

  for (const mp of movimientos) {
    const evs = candidatos
      .filter((c) => c.sentido === mp.sentido && !rechazados.has(clavePar(mp.mov.id, c.tipo, c.id)))
      .map((c) => evaluar(mp, c, reglas));
    evaluacionesPorMov.set(mp.mov.id, evs);

    const unoAUno = evs.map((e) => opcionUnoAUno(e, cfg)).filter((o): o is Opcion => o !== null);
    const fuertes = [...unoAUno.filter((o) => o.caso === "1:1"), ...opcionesUnoAMuchos(evs, mp.abs, cfg, presupuesto)];
    const mejorFuerte = elegir(fuertes, cfg);
    if (mejorFuerte) {
      elegidas.push(mejorFuerte);
      conOpcionFuerte.add(mp.mov.id);
      continue;
    }
    const mejorParcial = elegir(unoAUno.filter((o) => o.caso === "parcial"), cfg);
    if (mejorParcial) elegidas.push(mejorParcial);
  }

  // N:1: varios movimientos sin opción fuerte que juntos saldan un documento.
  for (const cand of candidatos) {
    const evs: Evaluacion[] = [];
    for (const mp of movimientos) {
      if (conOpcionFuerte.has(mp.mov.id)) continue;
      const ev = evaluacionesPorMov.get(mp.mov.id)?.find((e) => e.cand === cand);
      if (ev) evs.push(ev);
    }
    if (evs.length < 2) continue;
    const mejor = elegir(opcionesMuchosAUno(evs, cand, cfg, presupuesto), cfg);
    if (mejor) elegidas.push(mejor);
  }

  // Resolución global: cada movimiento una vez y ningún objetivo sobre su saldo.
  const saldo = new Map(candidatos.map((c) => [`${c.tipo}:${c.id}`, c.saldo]));
  const usados = new Set<string>();
  const aceptadas: Opcion[] = [];
  for (const o of elegidas.sort(ordenOpciones)) {
    const movLibres = o.movimientos.every((m) => !usados.has(m.id));
    const objLibres = o.objetivos.every((ob) => (saldo.get(`${ob.tipo}:${ob.id}`) ?? 0) >= ob.montoAplicado);
    if (movLibres && objLibres) {
      aceptadas.push(o);
      for (const m of o.movimientos) usados.add(m.id);
      for (const ob of o.objetivos) saldo.set(`${ob.tipo}:${ob.id}`, (saldo.get(`${ob.tipo}:${ob.id}`) ?? 0) - ob.montoAplicado);
      continue;
    }
    // Otro movimiento calza igual de bien con el mismo objetivo: la ganadora también es dudosa.
    if (!objLibres) {
      const objs = new Set(o.objetivos.map((ob) => `${ob.tipo}:${ob.id}`));
      const movs = new Set(o.movimientos.map((m) => m.id));
      for (const a of aceptadas) {
        const comparteObjetivo = a.objetivos.some((ob) => objs.has(`${ob.tipo}:${ob.id}`));
        const otrosMovimientos = a.movimientos.every((m) => !movs.has(m.id));
        if (comparteObjetivo && otrosMovimientos && a.confianza - o.confianza <= cfg.margenEmpate) {
          aplicarEmpate(a, "Otro movimiento calza igual de bien con este mismo documento: revisa cuál corresponde.", cfg);
        }
      }
    }
  }

  return aceptadas
    .map(
      (o): PropuestaConciliacion => ({
        movementIds: o.movimientos.map((m) => m.id),
        objetivos: o.objetivos,
        confianza: Math.round(o.confianza),
        justificacion: o.frases.map(recortar),
        nivel: o.caso === "1:1" ? nivelDe(o.confianza, o.empate, cfg) : nivelDe(Math.min(o.confianza, cfg.umbralAuto - 1), o.empate, cfg),
        caso: o.caso,
        origen: o.reglaIds.length > 0 ? "regla" : "auto",
        empate: o.empate,
        reglaIds: o.reglaIds,
      }),
    )
    .sort((a, b) => b.confianza - a.confianza || a.movementIds.join(",").localeCompare(b.movementIds.join(",")));
}
