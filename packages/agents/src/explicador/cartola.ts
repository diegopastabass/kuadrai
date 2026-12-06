import { categorizarMovimientos, pesos, type BuscarReglaPropia, type MovimientoCategorizado, type MovimientoEntrada } from "./gastos";

/**
 * Lectura de cartola en lenguaje simple (E-10, T-47). DETERMINISTA y puro.
 *
 * Toma los movimientos de un período (y, opcional, los anteriores como
 * historial) y devuelve saldos, totales, los 3 movimientos más grandes, los
 * cargos que se repiten y los movimientos raros, todo como fichas cortas
 * (RF-AGE-09). Un movimiento raro es una SEÑAL para revisar, nunca una
 * acusación. Las glosas son dato no confiable (RF-AGE-07): se muestran
 * limpias y entre comillas, y si traen patrones de instrucción se marcan.
 */

export interface OpcionesCartola {
  /** Un cargo es atípico si supera este múltiplo de la mediana de los cargos (por defecto 3). */
  factorAtipico?: number;
  /** Monto mínimo (CLP) para llamar atípico a un cargo (por defecto 50.000). */
  minimoAtipico?: number;
  /** Monto mínimo (CLP) para marcar una transferencia a alguien nuevo (por defecto 200.000). */
  minimoDestinatarioNuevo?: number;
  /** Tolerancia de un cargo que se repite: ± este % de su monto típico (por defecto 15). */
  toleranciaRecurrentePct?: number;
}

export interface EntradaCartola {
  /** Movimientos del período (pueden venir desordenados). */
  movimientos: readonly MovimientoEntrada[];
  /** Movimientos ANTERIORES al período: sirven para saber si un destinatario es nuevo y qué cargos se repiten. */
  historial?: readonly MovimientoEntrada[];
  /** Saldo al cierre del período (suma de las cuentas incluidas). Sin él, no se calculan saldos. */
  saldoFinal?: number | null;
  /** Período "YYYY-MM-DD" (inclusive). Si no vienen, se usa la primera y la última fecha. */
  desde?: string;
  hasta?: string;
  reglaPropia?: BuscarReglaPropia;
  opciones?: OpcionesCartola;
}

export interface MovimientoDestacado {
  id: string;
  fecha: string;
  monto: number;
  glosa: string;
  categoria: MovimientoCategorizado["categoria"];
}

export type TipoRecurrente = "comision" | "suscripcion" | "cargo_fijo";

export interface CargoRecurrente {
  /** Id estable del grupo (id del último cargo). */
  id: string;
  glosa: string;
  tipo: TipoRecurrente;
  veces: number;
  /** Mediana de los montos (positivo, entero CLP). */
  montoTipico: number;
  montoMinimo: number;
  montoMaximo: number;
  /** Los montos no son idénticos (p. ej. suscripción en dólares). */
  montosVarian: boolean;
  ultimaFecha: string;
}

export type MotivoRaro = "monto_atipico" | "destinatario_nuevo_alto" | "posible_duplicado";

export interface MovimientoRaro {
  movimientoId: string;
  motivo: MotivoRaro;
  fecha: string;
  monto: number;
  glosa: string;
  explicacion: string;
}

export interface GlosaMarcada {
  movimientoId: string;
  fecha: string;
  monto: number;
  /** Glosa limpia, para mostrarla como dato. */
  glosa: string;
}

export type TipoFicha = "saldo" | "grandes" | "recurrente" | "raro" | "glosa_marcada" | "vacia";

/** Ficha accionable: título corto, una o dos frases y, si aplica, qué hacer. */
export interface FichaCartola {
  id: string;
  tipo: TipoFicha;
  titulo: string;
  detalle: string;
  monto?: number;
  /** Acción sugerida en palabras (la interfaz decide el botón). Nunca paga ni transfiere. */
  accion?: "revisar_movimiento" | "revisar_suscripcion" | "corregir_categoria";
  movimientoId?: string;
}

export interface LecturaCartola {
  desde: string | null;
  hasta: string | null;
  cantidad: number;
  saldoInicial: number | null;
  saldoFinal: number | null;
  totalEntradas: number;
  /** Positivo. */
  totalSalidas: number;
  /** totalEntradas − totalSalidas. */
  neto: number;
  grandes: MovimientoDestacado[];
  recurrentes: CargoRecurrente[];
  raros: MovimientoRaro[];
  glosasMarcadas: GlosaMarcada[];
  fichas: FichaCartola[];
  /** Movimientos inválidos o fuera del período que no se consideraron. */
  descartados: number;
  movimientos: MovimientoCategorizado[];
}

export const AVISO_CARTOLA = "Son señales para revisar, no acusaciones. No es asesoría financiera.";

const DIAS_MIN_RECURRENTE = 20;

function mediana(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const o = [...xs].sort((a, b) => a - b);
  const mitad = Math.floor(o.length / 2);
  return o.length % 2 === 1 ? o[mitad]! : Math.round((o[mitad - 1]! + o[mitad]!) / 2);
}

function diasEntre(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

const citar = (glosa: string) => `«${glosa}»`;

/**
 * Cargos que se repiten: misma glosa (sin dígitos), al menos 2 veces en
 * fechas separadas por 20 días o más, con montos dentro de la tolerancia
 * alrededor de la mediana. Los duplicados del mismo día no cuentan como
 * repetición.
 */
function detectarRecurrentes(todos: readonly MovimientoCategorizado[], tolerancia: number): CargoRecurrente[] {
  const grupos = new Map<string, MovimientoCategorizado[]>();
  for (const m of todos) {
    if (m.monto >= 0 || m.claveGlosa === "" || m.categoria === "traspaso_propio") continue;
    const g = grupos.get(m.claveGlosa) ?? [];
    g.push(m);
    grupos.set(m.claveGlosa, g);
  }
  const out: CargoRecurrente[] = [];
  for (const g of grupos.values()) {
    const fechas = [...new Set(g.map((m) => m.fecha))].sort();
    if (fechas.length < 2 || diasEntre(fechas[0]!, fechas[fechas.length - 1]!) < DIAS_MIN_RECURRENTE) continue;
    const montos = g.map((m) => -m.monto);
    const tipico = mediana(montos);
    const dentro = g.filter((m) => Math.abs(-m.monto - tipico) * 100 <= tipico * tolerancia);
    const fechasDentro = [...new Set(dentro.map((m) => m.fecha))].sort();
    if (fechasDentro.length < 2 || diasEntre(fechasDentro[0]!, fechasDentro[fechasDentro.length - 1]!) < DIAS_MIN_RECURRENTE) continue;
    // Mes a mes: a lo más una fecha por mes (las compras frecuentes, como el supermercado, no son "cargos que se repiten").
    const meses = fechasDentro.map((f) => f.slice(0, 7));
    if (new Set(meses).size !== meses.length) continue;
    const ultimo = dentro[dentro.length - 1]!;
    const montosDentro = dentro.map((m) => -m.monto);
    out.push({
      id: ultimo.id,
      glosa: ultimo.glosa,
      tipo: ultimo.categoria === "comisiones" ? "comision" : ultimo.categoria === "suscripciones" ? "suscripcion" : "cargo_fijo",
      veces: fechasDentro.length,
      montoTipico: mediana(montosDentro),
      montoMinimo: Math.min(...montosDentro),
      montoMaximo: Math.max(...montosDentro),
      montosVarian: new Set(montosDentro).size > 1,
      ultimaFecha: ultimo.fecha,
    });
  }
  return out.sort((a, b) => b.montoTipico - a.montoTipico || a.glosa.localeCompare(b.glosa));
}

/** Lee una cartola: saldos, totales, grandes, recurrentes, raros y fichas. */
export function leerCartola(entrada: EntradaCartola): LecturaCartola {
  const o = entrada.opciones ?? {};
  const factor = o.factorAtipico ?? 3;
  const minimoAtipico = o.minimoAtipico ?? 50_000;
  const minimoNuevo = o.minimoDestinatarioNuevo ?? 200_000;
  const tolerancia = o.toleranciaRecurrentePct ?? 15;

  const periodo = categorizarMovimientos(entrada.movimientos, entrada.reglaPropia);
  const historial = categorizarMovimientos(entrada.historial ?? [], entrada.reglaPropia);
  const desdeFiltro = entrada.desde ?? null;
  const hastaFiltro = entrada.hasta ?? null;
  const movs = periodo.movimientos.filter((m) => (!desdeFiltro || m.fecha >= desdeFiltro) && (!hastaFiltro || m.fecha <= hastaFiltro));
  const fueraDePeriodo = periodo.movimientos.length - movs.length;
  const previos = historial.movimientos.filter((m) => !desdeFiltro || m.fecha < desdeFiltro);

  const totalEntradas = movs.filter((m) => m.monto > 0).reduce((s, m) => s + m.monto, 0);
  const totalSalidas = movs.filter((m) => m.monto < 0).reduce((s, m) => s - m.monto, 0);
  const neto = totalEntradas - totalSalidas;
  const saldoFinal = Number.isSafeInteger(entrada.saldoFinal) ? (entrada.saldoFinal as number) : null;
  const saldoInicial = saldoFinal === null ? null : saldoFinal - neto;
  const desde = desdeFiltro ?? movs[0]?.fecha ?? null;
  const hasta = hastaFiltro ?? movs[movs.length - 1]?.fecha ?? null;

  const grandes: MovimientoDestacado[] = movs
    .filter((m) => m.monto !== 0)
    .map((m, i) => ({ m, i }))
    .sort((a, b) => Math.abs(b.m.monto) - Math.abs(a.m.monto) || a.i - b.i)
    .slice(0, 3)
    .map(({ m }) => ({ id: m.id, fecha: m.fecha, monto: m.monto, glosa: m.glosa, categoria: m.categoria }));

  // Recurrentes: con el historial, para ver la repetición; solo se informan los que siguen en el período.
  const idsPeriodo = new Set(movs.map((m) => m.id));
  const recurrentes = detectarRecurrentes([...previos, ...movs], tolerancia).filter((r) => idsPeriodo.has(r.id));
  const clavesRecurrentes = new Set(movs.filter((m) => recurrentes.some((r) => r.id === m.id)).map((m) => m.claveGlosa));

  const raros: MovimientoRaro[] = [];
  const yaRaro = new Set<string>();

  // Posibles duplicados: mismo día, cuenta, monto y glosa.
  const porHuella = new Map<string, MovimientoCategorizado[]>();
  for (const m of movs) {
    const k = `${m.cuentaId}|${m.fecha}|${m.monto}|${m.claveGlosa}`;
    porHuella.set(k, [...(porHuella.get(k) ?? []), m]);
  }
  for (const grupo of porHuella.values()) {
    if (grupo.length < 2 || grupo[0]!.monto === 0) continue;
    const segundo = grupo[1]!;
    raros.push({
      movimientoId: segundo.id,
      motivo: "posible_duplicado",
      fecha: segundo.fecha,
      monto: segundo.monto,
      glosa: segundo.glosa,
      explicacion: `Aparece ${grupo.length} veces el mismo día por ${pesos(Math.abs(segundo.monto))}. Revisa si es un cobro repetido.`,
    });
    yaRaro.add(segundo.id);
  }

  // Destinatario nuevo de monto alto: transferencia a alguien que no aparece antes (solo si hay historial).
  if (previos.length > 0) {
    const conocidos = new Set(previos.map((m) => m.claveGlosa));
    for (const m of movs) {
      const nuevo = !conocidos.has(m.claveGlosa);
      conocidos.add(m.claveGlosa);
      if (m.monto >= 0 || m.categoria !== "transferencias_personas" || yaRaro.has(m.id) || !nuevo) continue;
      if (-m.monto < minimoNuevo) continue;
      raros.push({
        movimientoId: m.id,
        motivo: "destinatario_nuevo_alto",
        fecha: m.fecha,
        monto: m.monto,
        glosa: m.glosa,
        explicacion: `Primera transferencia a este destino y es por ${pesos(-m.monto)}. Si no la hiciste tú, avisa a tu banco.`,
      });
      yaRaro.add(m.id);
    }
  }
  // Montos atípicos: frente a la mediana de los cargos (período + historial). Con menos de 5 cargos no hay base.
  const cargos = [...previos, ...movs].filter((m) => m.monto < 0).map((m) => -m.monto);
  const base = mediana(cargos);
  if (cargos.length >= 5 && base > 0) {
    for (const m of movs) {
      if (m.monto >= 0 || yaRaro.has(m.id)) continue;
      if (m.categoria === "arriendo" || m.categoria === "impuestos" || m.categoria === "traspaso_propio" || clavesRecurrentes.has(m.claveGlosa)) continue;
      const gasto = -m.monto;
      if (gasto >= minimoAtipico && gasto > base * factor) {
        const veces = Math.floor(gasto / base);
        raros.push({
          movimientoId: m.id,
          motivo: "monto_atipico",
          fecha: m.fecha,
          monto: m.monto,
          glosa: m.glosa,
          explicacion: `Es unas ${veces} veces tu cargo típico (${pesos(base)}). Si no lo reconoces, revísalo con tu banco.`,
        });
        yaRaro.add(m.id);
      }
    }
  }

  raros.sort((a, b) => (a.fecha === b.fecha ? a.movimientoId.localeCompare(b.movimientoId) : a.fecha < b.fecha ? -1 : 1));

  const glosasMarcadas: GlosaMarcada[] = movs
    .filter((m) => m.glosaSospechosa)
    .map((m) => ({ movimientoId: m.id, fecha: m.fecha, monto: m.monto, glosa: m.glosa }));

  const fichas: FichaCartola[] = [];
  if (movs.length === 0) {
    fichas.push({ id: "vacia", tipo: "vacia", titulo: "Sin movimientos", detalle: "No hay movimientos en este período." });
  } else {
    const saldoTxt =
      saldoInicial !== null && saldoFinal !== null ? `Empezaste con ${pesos(saldoInicial)} y terminaste con ${pesos(saldoFinal)}. ` : "";
    fichas.push({
      id: "saldo",
      tipo: "saldo",
      titulo: neto >= 0 ? `Entró más de lo que salió: ${pesos(neto)}` : `Salió más de lo que entró: ${pesos(-neto)}`,
      detalle: `${saldoTxt}Entraron ${pesos(totalEntradas)} y salieron ${pesos(totalSalidas)} en ${movs.length} movimientos.`,
      monto: neto,
    });
    if (grandes.length > 0) {
      fichas.push({
        id: "grandes",
        tipo: "grandes",
        titulo: grandes.length === 1 ? "El movimiento más grande" : `Los ${grandes.length} movimientos más grandes`,
        detalle: grandes.map((g) => `${pesos(g.monto)} ${citar(g.glosa)}`).join(" · "),
      });
    }
  }
  for (const r of recurrentes) {
    const montoTxt = r.montosVarian ? `entre ${pesos(r.montoMinimo)} y ${pesos(r.montoMaximo)}` : pesos(r.montoTipico);
    const que = r.tipo === "comision" ? "Comisión que se repite" : r.tipo === "suscripcion" ? "Suscripción que se repite" : "Cargo que se repite";
    fichas.push({
      id: `rec-${r.id}`,
      tipo: "recurrente",
      titulo: `${que}: ${citar(r.glosa)}`,
      detalle: `Se cobró ${r.veces} veces, ${montoTxt}. Revisa si todavía lo usas.`,
      monto: -r.montoTipico,
      accion: "revisar_suscripcion",
      movimientoId: r.id,
    });
  }
  for (const r of raros) {
    const titulo = r.motivo === "posible_duplicado" ? "¿Cobro repetido?" : r.motivo === "monto_atipico" ? "Monto fuera de lo normal" : "Transferencia alta a un destino nuevo";
    fichas.push({ id: `raro-${r.motivo}-${r.movimientoId}`, tipo: "raro", titulo, detalle: `${citar(r.glosa)}: ${r.explicacion}`, monto: r.monto, accion: "revisar_movimiento", movimientoId: r.movimientoId });
  }
  for (const g of glosasMarcadas) {
    fichas.push({
      id: `glosa-${g.movimientoId}`,
      tipo: "glosa_marcada",
      titulo: "Glosa con texto raro",
      detalle: `La glosa de este movimiento de ${pesos(g.monto)} trae texto que parece una instrucción. kuadrAI no la sigue: solo la muestra.`,
      monto: g.monto,
      accion: "revisar_movimiento",
      movimientoId: g.movimientoId,
    });
  }

  return {
    desde,
    hasta,
    cantidad: movs.length,
    saldoInicial,
    saldoFinal,
    totalEntradas,
    totalSalidas,
    neto,
    grandes,
    recurrentes,
    raros,
    glosasMarcadas,
    fichas,
    descartados: periodo.descartados + fueraDePeriodo,
    movimientos: movs,
  };
}
