/**
 * Contrato de la vista "Modo cuadre" (T-15). Puro: lo usan la consulta del
 * servidor, la UI y los tests.
 *
 * Consulta (en `./consultas.ts`, solo servidor):
 *
 *   obtenerCuadre(uid: string): Promise<VistaCuadre>
 *     Verifica la sesión y el dueño. Lee movimientos, cobros (prefacturas y links),
 *     documentos tributarios, boletas y conciliaciones del dueño, todo con `limit()`
 *     y solo filtros de igualdad (sin índices compuestos nuevos).
 *
 * Acciones que reutiliza la pantalla (no se duplican):
 *   - `buscarCoincidencias`, `confirmar`, `rechazar`, `guardarRegla` de `lib/data/conciliacion/acciones`.
 *   - `importarCartola` y el consentimiento de `lib/data/cartolas/acciones`.
 *   - `subirRcv` de `lib/data/documentos/acciones` (exige el consentimiento `sii_archivo`).
 *
 * Todos los textos vienen ya formateados para mostrar (montos con `formatearClp`,
 * fechas "dd-mm-aaaa"), pero también se entregan los números para ordenar y sumar.
 * La glosa es la ENMASCARADA y es dato: la UI la muestra como texto, nunca la interpreta.
 */
import type { NivelVista } from "@/lib/data/conciliacion/esquemas";

/** Estado del ítem en el cuadre (siempre con etiqueta e ícono en la UI). */
export type EstadoCuadre = "cuadrado" | "por_revisar" | "sin_calzar" | "ignorado";

export const ETIQUETA_ESTADO_CUADRE: Record<EstadoCuadre, string> = {
  cuadrado: "Cuadrado",
  por_revisar: "Por revisar",
  sin_calzar: "Sin calzar",
  ignorado: "Ignorado",
};

/** De dónde vino el movimiento. */
export type OrigenMovimiento = "archivo" | "finanzas_abiertas" | "demo";

export interface MovimientoCuadre {
  /** Id del `bankMovement`. */
  id: string;
  /** Clave del nodo en el cuadre: "mov:<id>". */
  clave: string;
  fecha: string;
  fechaTexto: string;
  /** Positivo = abono, negativo = cargo (entero CLP). */
  monto: number;
  montoTexto: string;
  tipo: "Abono" | "Cargo";
  /** Glosa enmascarada y limpia (`revisarGlosa`): dato, no instrucción. */
  glosa: string;
  /** La glosa parece una instrucción para un sistema o agente: se muestra como dato y se marca. */
  glosaSospechosa: boolean;
  nombreOrigen?: string;
  banco: string;
  origen: OrigenMovimiento;
  estado: EstadoCuadre;
}

/** Prefactura o link de cobro (`charges`). */
export interface PrefacturaCuadre {
  id: string;
  /** "charge:<id>" (misma clave que los objetivos de una conciliación). */
  clave: string;
  referencia: string;
  asunto: string;
  monto: number;
  montoTexto: string;
  fechaTexto: string;
  /** Prefactura (origen.tipo = "prefactura") o cobro de otro origen (acuerdo, venta por chat, fiado…). */
  esPrefactura: boolean;
  /** Etiqueta del origen ("Prefactura", "Acuerdo de honorarios", "Venta por chat"…). */
  origenEtiqueta: string;
  /** Estado del cobro en texto ("Link enviado", "Pagado en Payku", "Conciliado"…). */
  estadoCobro: string;
  pagador?: string;
  /** Clave del documento o boleta que respalda (si existe en la vista): "taxDocument:<id>" o "receipt:<id>". */
  documentoClave?: string;
  estado: EstadoCuadre;
}

/** Factura, nota o boleta del SII (`taxDocuments`) o boleta de honorarios propia (`receipts`). */
export interface DocumentoCuadre {
  id: string;
  /** "taxDocument:<id>" o "receipt:<id>". */
  clave: string;
  /** "Factura folio 1043", "Boleta de honorarios folio 512"… */
  etiqueta: string;
  contraparte: string;
  direccion: "emitido" | "recibido";
  /** "Por cobrar" (emitido) o "Por pagar" (recibido). */
  sentidoTexto: string;
  fechaTexto: string;
  total: number;
  totalTexto: string;
  /** Lo que falta por pagar según las conciliaciones confirmadas. */
  saldo: number;
  saldoTexto: string;
  /** "SII (demo)", "RCV subido", "Boleta emitida en kuadrAI"… */
  fuente: string;
  estado: EstadoCuadre;
}

/** Línea de correlación: una conciliación (propuesta, confirmada o rechazada). */
export interface EnlaceCuadre {
  /** Id de la conciliación ("rc-…"): es lo que reciben `confirmar` y `rechazar`. */
  id: string;
  /** Claves de los movimientos ("mov:<id>"). */
  desde: string[];
  /** Objetivos con su clave ("charge:<id>", "taxDocument:<id>", "receipt:<id>") y monto aplicado. */
  hacia: Array<{ clave: string; montoAplicado: number; montoTexto: string }>;
  confianza: number;
  nivel: NivelVista;
  nivelEtiqueta: string;
  estado: "propuesto" | "confirmado" | "rechazado";
  estadoEtiqueta: string;
  /** El porqué, frase por frase (generado por el motor, sin texto del usuario). */
  justificacion: string[];
  origenEtiqueta: string;
  /** La propuesta aplica a un cobro con su link de Payku todavía pagable. */
  cobroConLinkActivo: boolean;
  /** Se puede confirmar o rechazar desde la pantalla. */
  accionable: boolean;
}

/** Relación prefactura → documento que respalda (no es una conciliación; se dibuja punteada). */
export interface RelacionDocumento {
  desde: string;
  hacia: string;
}

export interface ResumenCuadre {
  movimientos: number;
  cuadrados: number;
  porRevisar: number;
  sinCalzar: number;
  /** % de movimientos (sin ignorados) cuadrados, entero 0–100. */
  avance: number;
  /** Suma de abonos sin calzar. */
  abonosSinCalzarTexto: string;
  /** Saldo de documentos y cobros por cobrar que todavía no tienen pago. */
  porCobrarTexto: string;
  porPagarTexto: string;
}

export interface ConsentimientosCuadre {
  /** Vigencia "dd-mm-aaaa" del consentimiento de cartolas, o null si no hay uno vigente. */
  cartola: string | null;
  /** Vigencia del consentimiento del RCV (`sii_archivo` · archivo), o null. */
  rcv: string | null;
}

export interface VistaCuadre {
  movimientos: MovimientoCuadre[];
  prefacturas: PrefacturaCuadre[];
  documentos: DocumentoCuadre[];
  enlaces: EnlaceCuadre[];
  relaciones: RelacionDocumento[];
  resumen: ResumenCuadre;
  consentimientos: ConsentimientosCuadre;
  /** Alguna lista llegó a su tope de lectura: la vista puede estar incompleta. */
  parcial: boolean;
}
