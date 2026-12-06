/**
 * Contrato de "Entender mi plata" (T-47) para el frontend. SEGURO PARA EL
 * CLIENTE: solo tipos, constantes y textos (sin `server-only`, sin SDK).
 *
 * Pantalla: `/entender` con tres pestañas (Gastos, Cartola, Deudas). Ver
 * `docs/entender-frontend.md`. Montos siempre en enteros CLP.
 */
import type {
  CargoRecurrente,
  CategoriaDelMes,
  Confianza,
  FichaCartola,
  GlosaMarcada,
  LoQueMasCrecio,
  MovimientoDestacado,
  MovimientoRaro,
} from "@kuadrai/agents";
import type { CategoriaMovimiento } from "@kuadrai/shared";

export type { CargoRecurrente, CategoriaDelMes, Confianza, FichaCartola, GlosaMarcada, LoQueMasCrecio, MovimientoDestacado, MovimientoRaro, CategoriaMovimiento };

export const RUTA_ENTENDER = "/entender";
/** Pantalla donde la persona da (o renueva) el consentimiento de finanzas abiertas. */
export const ENLACE_CONSENTIMIENTO = "/finanzas-abiertas";

// ---------------------------------------------------------------- Errores

/** Por qué no hay consentimiento usable para leer la cartola. */
export type MotivoSinConsentimiento =
  /** No hay un consentimiento autorizado de finanzas abiertas. */
  | "inexistente"
  | "expirado"
  | "revocado"
  /** Hay uno vigente, pero no incluye "transacciones". */
  | "alcance"
  /** Hay uno vigente, pero para otra finalidad (p. ej. conciliar): se pide uno para "explicar". */
  | "finalidad";

export type CodigoErrorEntender = "sin_consentimiento" | "entrada_invalida" | "limite" | "no_disponible";

export type ErrorEntender =
  | { ok: false; codigo: "sin_consentimiento"; motivo: MotivoSinConsentimiento; enlace: typeof ENLACE_CONSENTIMIENTO; mensaje: string }
  | { ok: false; codigo: "entrada_invalida" | "limite" | "no_disponible"; mensaje: string };

export const TEXTOS_SIN_CONSENTIMIENTO: Record<MotivoSinConsentimiento, string> = {
  inexistente: "Para explicarte tus gastos necesitamos tu permiso para leer los movimientos de tu cuenta.",
  expirado: "Tu permiso para leer tus movimientos venció. Puedes darlo de nuevo cuando quieras.",
  revocado: "Revocaste el permiso para leer tus movimientos. Si quieres usar esto, puedes darlo de nuevo.",
  alcance: "Tu permiso actual no incluye tus movimientos (transacciones). Da uno que los incluya.",
  finalidad: "Tu permiso actual es para otra cosa. Para explicarte tus gastos, da uno con la finalidad “Explicarte en qué se te va la plata”.",
};

export const TEXTOS_ERROR: Record<Exclude<CodigoErrorEntender, "sin_consentimiento">, string> = {
  entrada_invalida: "Revisa lo que elegiste e intenta de nuevo.",
  limite: "Hiciste muchas consultas seguidas. Espera un rato e intenta de nuevo.",
  no_disponible: "No pudimos leer tus movimientos ahora. Intenta de nuevo más tarde.",
};

// ---------------------------------------------------------------- Textos fijos

export const AVISO_NO_ASESORIA = "Esto ordena tus movimientos; no es asesoría financiera ni tributaria.";
export const AVISO_CONTADOR = "Revísalo con tu contador.";
export const AVISO_SENALES = "Son señales para revisar, no acusaciones. No es asesoría financiera.";
export const AVISO_DEMO = "Datos de demostración (banco mock): no hay conexión real con tu banco.";

export const ETIQUETAS_CONFIANZA: Record<Confianza, string> = {
  alta: "Seguro",
  media: "Probable",
  baja: "Por revisar",
};

/** Etiquetas de categoría (mismas que `ETIQUETAS_CATEGORIA` de `@kuadrai/agents`; un test lo verifica). */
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

/** Categorías que se ofrecen al corregir un CARGO (monto < 0). */
export const CATEGORIAS_PARA_CARGO: readonly CategoriaMovimiento[] = [
  "arriendo",
  "insumos",
  "transporte",
  "servicios_basicos",
  "suscripciones",
  "impuestos",
  "comisiones",
  "sueldos_honorarios",
  "transferencias_personas",
  "traspaso_propio",
  "otros",
];
/** Categorías que se ofrecen al corregir un ABONO (monto > 0). */
export const CATEGORIAS_PARA_ABONO: readonly CategoriaMovimiento[] = ["ingreso", "traspaso_propio"];

export const ETIQUETAS_PESTANA ={ gastos: "Gastos", cartola: "Cartola", deudas: "Deudas" } as const;
export type Pestana = keyof typeof ETIQUETAS_PESTANA;

// ---------------------------------------------------------------- Gastos

export interface MovimientoVista {
  id: string;
  fecha: string;
  /** + entra, − sale (entero CLP). */
  monto: number;
  /** Glosa limpia (sin HTML ni invisibles). Mostrar como texto, nunca como HTML. */
  glosa: string;
  categoria: CategoriaMovimiento;
  etiquetaCategoria: string;
  /** Código de la regla que asignó la categoría ("propia" = la corrigió la persona). */
  regla: string;
  confianza: Confianza;
  /** Quedó en "otros": mostrar "Elegir categoría". */
  esOtros: boolean;
  /** La glosa trae algo que parece una instrucción: mostrar el aviso "texto raro". */
  glosaSospechosa: boolean;
  /** Id opaco para `corregirCategoria` (huella de la glosa; no contiene la glosa). */
  claveRegla: string;
}

export interface FuenteFinanzasAbiertas {
  institucion: string;
  /** Último día de vigencia del permiso usado (YYYY-MM-DD). */
  vigenteHasta: string;
  /** El permiso era de un solo uso y quedó consumido con esta lectura. */
  consumido: boolean;
  demo: boolean;
}

export interface VistaGastos {
  ok: true;
  /** "YYYY-MM" que se resume y el anterior con que se compara. */
  mes: string;
  mesAnterior: string;
  /** Meses que se pueden elegir, del más reciente al más antiguo. */
  mesesDisponibles: string[];
  /** El mes elegido es el mes en curso (todavía no termina). */
  mesEnCurso: boolean;
  totalGastos: number;
  totalGastosMesAnterior: number;
  totalEntradas: number;
  categorias: CategoriaDelMes[];
  masCrecio: LoQueMasCrecio | null;
  sinMesAnterior: boolean;
  /** Frase simple con cifras para el encabezado. */
  frase: string;
  otros: { total: number; cantidad: number };
  avisos: string[];
  /** Movimientos del mes elegido (más nuevos primero). */
  movimientos: MovimientoVista[];
  fuente: FuenteFinanzasAbiertas;
}

export type ResultadoGastos = VistaGastos | ErrorEntender;

// ---------------------------------------------------------------- Cartola

export interface VistaCartola {
  ok: true;
  mes: string;
  mesesDisponibles: string[];
  desde: string;
  hasta: string;
  cantidad: number;
  /** `null` si el permiso no incluye "saldos". */
  saldoInicial: number | null;
  saldoFinal: number | null;
  totalEntradas: number;
  totalSalidas: number;
  neto: number;
  grandes: MovimientoDestacado[];
  recurrentes: CargoRecurrente[];
  raros: MovimientoRaro[];
  glosasMarcadas: GlosaMarcada[];
  /** Fichas accionables en el orden en que se muestran (RF-AGE-09). */
  fichas: FichaCartola[];
  aviso: string;
  fuente: FuenteFinanzasAbiertas;
}

export type ResultadoCartola = VistaCartola | ErrorEntender;

// ---------------------------------------------------------------- Deudas

export type DireccionDeuda = "me_deben" | "debo";

export type TipoDeuda =
  /** Fiado: el cliente me debe. */
  | "fiado"
  /** Fiado con saldo a favor del cliente: yo le debo (devolver o descontar). */
  | "fiado_a_favor"
  /** Link de cobro enviado y no pagado. */
  | "cobro_pendiente"
  /** F29, giro, renta, etc. registrados en tus obligaciones. */
  | "obligacion_tributaria"
  /** PPM calculado por el copiloto (boletas sin retención). */
  | "ppm"
  /** Operación Renta: fecha conocida, monto por confirmar. */
  | "renta"
  /** Factura o boleta recibida y no pagada (proveedores). */
  | "documento_por_pagar";

export type FuenteDeuda = "fiado" | "cobros" | "obligaciones" | "copiloto" | "documentos";

export interface ItemDeuda {
  id: string;
  direccion: DireccionDeuda;
  tipo: TipoDeuda;
  titulo: string;
  detalle: string;
  /** Entero CLP; `null` si no se sabe todavía (p. ej. renta). */
  monto: number | null;
  /** YYYY-MM-DD; `null` si no tiene fecha (fiado, cobros). */
  vencimiento: string | null;
  /** La fecha es estimada (p. ej. 30 días desde la emisión de una factura). */
  vencimientoEstimado: boolean;
  estado: "vencida" | "por_vencer" | "sin_fecha";
  fuente: { tipo: FuenteDeuda; etiqueta: string; ruta: string };
  /** Viene de datos de demostración. */
  demo: boolean;
}

export interface GrupoDeudas {
  items: ItemDeuda[];
  /** Suma de los montos conocidos (entero CLP). */
  total: number;
  /** Ítems sin monto (no suman en `total`). */
  sinMonto: number;
}

export interface VistaDeudas {
  ok: true;
  hoy: string;
  meDeben: GrupoDeudas;
  debo: GrupoDeudas;
  /** Alguna lectura llegó al tope: puede faltar algo. */
  truncado: boolean;
  avisos: string[];
}

// ---------------------------------------------------------------- Corregir categoría

export interface EntradaCorregirCategoria {
  claveRegla: string;
  categoria: CategoriaMovimiento;
}

export type ResultadoCorregirCategoria = { ok: true; mensaje: string } | ErrorEntender;
