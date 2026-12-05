/**
 * Lógica pura del consentimiento de finanzas abiertas (NCG 569). Sin
 * `server-only`: la usan también los componentes de cliente (etiquetas) y los
 * tests. No lee nada del entorno ni de Firestore.
 */
import type { AlcanceOpenFinance, Consent, VigenciaConsentimiento } from "@kuadrai/shared";

/** Vigencia máxima permitida por la NCG 569. */
export const MESES_MAXIMOS = 36;

const FORMATO_FECHA_SANTIAGO = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Santiago",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** "Hoy" (YYYY-MM-DD) en hora de Santiago. */
export function hoySantiago(instante: Date = new Date()): string {
  return FORMATO_FECHA_SANTIAGO.format(instante);
}

function partes(fecha: string): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
  if (!m) throw new RangeError(`Fecha inválida: ${fecha}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function aTexto(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function sumarDias(fecha: string, dias: number): string {
  const [a, m, d] = partes(fecha);
  return aTexto(new Date(Date.UTC(a, m - 1, d + dias)));
}

/** Suma meses calendario; si el día no existe en el mes destino, usa el último (31-ene + 1 mes = 28/29-feb). */
export function sumarMeses(fecha: string, meses: number): string {
  const [a, m, d] = partes(fecha);
  const ultimoDia = new Date(Date.UTC(a, m - 1 + meses + 1, 0)).getUTCDate();
  return aTexto(new Date(Date.UTC(a, m - 1 + meses, Math.min(d, ultimoDia))));
}

const MESES_POR_VIGENCIA: Record<Exclude<VigenciaConsentimiento, "un_uso" | "7d">, number> = {
  "1m": 1,
  "3m": 3,
  "6m": 6,
  "12m": 12,
  "36m": 36,
};

/**
 * Último día (inclusive) en que vale el consentimiento. `un_uso` vale solo
 * `hoy`. Nunca pasa de 36 meses desde `hoy`.
 */
export function calcularVigenteHasta(vigencia: VigenciaConsentimiento, hoy: string): string {
  const tope = sumarMeses(hoy, MESES_MAXIMOS);
  let hasta: string;
  if (vigencia === "un_uso") hasta = hoy;
  else if (vigencia === "7d") hasta = sumarDias(hoy, 7);
  else hasta = sumarMeses(hoy, MESES_POR_VIGENCIA[vigencia]);
  return hasta > tope ? tope : hasta;
}

export type EstadoConsentimiento = Consent["estado"];

/** Estado que ve la persona: un "autorizado" cuya vigencia ya pasó es "expirado". */
export function estadoEfectivo(consent: Pick<Consent, "estado" | "vigenteHasta">, hoy: string): EstadoConsentimiento {
  if ((consent.estado === "autorizado" || consent.estado === "pendiente") && consent.vigenteHasta < hoy) return "expirado";
  return consent.estado;
}

/**
 * ¿Es un consentimiento de un solo uso? `ConsentSchema` no guarda la vigencia
 * elegida; `un_uso` es la única que vence el mismo día en que se otorgó
 * (la auditoría de `consentimiento.otorgar` además registra `vigencia=un_uso`).
 */
export function esUnUso(consent: Pick<Consent, "vigenteHasta" | "otorgadoEn">): boolean {
  return consent.otorgadoEn !== undefined && consent.vigenteHasta === hoySantiago(new Date(consent.otorgadoEn));
}

/** Categorías de datos de la NCG 569 (Tabla 3), en lenguaje simple. */
export const ETIQUETAS_ALCANCE: Record<AlcanceOpenFinance, { categoria: string; explicacion: string }> = {
  saldos: {
    categoria: "Productos vigentes y saldos",
    explicacion: "Qué cuentas tienes y cuánta plata hay en cada una.",
  },
  transacciones: {
    categoria: "Transacciones",
    explicacion: "Los movimientos de tus cuentas: abonos, cargos, fechas y glosas.",
  },
  titular: {
    categoria: "Identificación",
    explicacion: "El nombre del titular, para confirmar que la cuenta es tuya.",
  },
};

export function etiquetaAlcance(alcance: string): string {
  return alcance in ETIQUETAS_ALCANCE ? ETIQUETAS_ALCANCE[alcance as AlcanceOpenFinance].categoria : alcance;
}

/** Vigencias permitidas (NCG 569), en el orden en que se muestran. */
export const ETIQUETAS_VIGENCIA: Record<VigenciaConsentimiento, string> = {
  un_uso: "Un solo uso (vale solo hoy)",
  "7d": "7 días",
  "1m": "1 mes",
  "3m": "3 meses",
  "6m": "6 meses",
  "12m": "12 meses",
  "36m": "36 meses (el máximo permitido)",
};

export const ETIQUETAS_ESTADO: Record<EstadoConsentimiento, string> = {
  pendiente: "Pendiente",
  autorizado: "Autorizado",
  rechazado: "No autorizado",
  expirado: "Expirado",
  revocado: "Revocado",
};

/** dd-mm-aaaa para mostrar una fecha YYYY-MM-DD sin depender de la zona del navegador. */
export function formatearFecha(fecha: string): string {
  const [a, m, d] = partes(fecha);
  return `${String(d).padStart(2, "0")}-${String(m).padStart(2, "0")}-${a}`;
}
