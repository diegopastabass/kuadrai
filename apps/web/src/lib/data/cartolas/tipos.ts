/**
 * Contrato de la importación de cartolas por archivo (T-13). Puro y sin `node:*`:
 * lo usan las Server Actions, la UI y los tests.
 *
 * Server Actions (en `./acciones.ts`, todas con `useActionState`):
 *
 *   importarCartola(previo: EstadoCartola | null, formData: FormData): Promise<EstadoCartola>
 *     formData: `archivo` (File .csv/.txt/.xls/.xlsx, ≤ MAX_BYTES_CARTOLA) y `banco` (opcional, de OPCIONES_BANCO).
 *     Exige el consentimiento `cartola_subida` vigente. Escribe `bankMovements` (solo
 *     servidor, en una transacción con su auditoría). Ids deterministas: subir dos veces
 *     el mismo archivo, o dos cartolas que se traslapan, no duplica movimientos.
 *
 *   decidirConsentimientoCartola(previo: EstadoCartola | null, formData: FormData): Promise<EstadoCartola>
 *     formData: `decision` ("aceptar" | "rechazar") y `meses` (al aceptar, de OPCIONES_MESES_CARTOLA).
 *
 *   revocarConsentimientoCartola(previo: EstadoCartola | null, formData: FormData): Promise<EstadoCartola>
 *     formData: `confirmar` = "si". Corta el acceso y borra los movimientos subidos por
 *     archivo que todavía no están en ninguna conciliación (los conciliados o propuestos
 *     se conservan: respaldan un registro auditado).
 *
 * La glosa del archivo es dato, nunca instrucción: se guarda enmascarada (RUT y
 * cuentas) y la original solo cifrada. Nunca se loguea ni se audita su contenido.
 */

export const RUTA_CARTOLAS = "/conciliacion";

/** Tamaño máximo del archivo: bajo el tope de 1 MB del cuerpo de las Server Actions. */
export const MAX_BYTES_CARTOLA = 512 * 1024;
/** Filas máximas por archivo: caben en una sola transacción (500 escrituras) junto a la auditoría. */
export const MAX_FILAS_CARTOLA = 400;
/** Extensiones aceptadas. Banco de Chile entrega texto con extensión .xls: se detecta por contenido. */
export const EXTENSIONES_CARTOLA = [".csv", ".txt", ".xls", ".xlsx"] as const;
/** `accept` del input de archivo. */
export const ACCEPT_CARTOLA = EXTENSIONES_CARTOLA.join(",");

/** Bancos que se ofrecen en el selector (solo una etiqueta: el formato se detecta por las columnas). */
export const OPCIONES_BANCO = [
  { value: "banco-chile", label: "Banco de Chile" },
  { value: "bancoestado", label: "BancoEstado" },
  { value: "santander", label: "Santander" },
  { value: "bci", label: "BCI" },
  { value: "scotiabank", label: "Scotiabank" },
  { value: "itau", label: "Itaú" },
  { value: "otro", label: "Otro banco" },
] as const;
export type CodigoBanco = (typeof OPCIONES_BANCO)[number]["value"];

/** Plazos del consentimiento que se ofrecen; ninguno viene preseleccionado. */
export const OPCIONES_MESES_CARTOLA = [3, 6, 12, 24, 36] as const;

export const TIPO_CONSENTIMIENTO_CARTOLA = "cartola_subida" as const;
export const INSTITUCION_CARTOLA = "Cartola subida por ti (archivo)";
export const DATOS_CONSENTIMIENTO_CARTOLA = ["movimientos", "glosas", "montos", "rut_origen"] as const;
export const ALCANCE_CARTOLA_TEXTO =
  "Los movimientos de la cartola que subas: fecha, monto y glosa. El RUT y las cuentas que aparezcan en la glosa los guardamos cifrados.";
export const FINALIDAD_CARTOLA = "Cuadrar tus movimientos con tus cobros, facturas y boletas en kuadrAI.";

/** Resumen de una importación correcta (solo números y fechas, nunca contenido del archivo). */
export interface ResumenImportacionCartola {
  /** Filas de datos leídas del archivo. */
  filas: number;
  /** Movimientos nuevos escritos. */
  nuevos: number;
  /** Movimientos que ya estaban (archivo repetido o cartolas que se traslapan). */
  repetidos: number;
  /** Filas que no se importaron (ver `detalles`). */
  rechazadas: number;
  abonos: number;
  cargos: number;
  /** Rango de fechas leído ("YYYY-MM-DD"). */
  desde: string;
  hasta: string;
  /** Formato detectado (p. ej. "Banco de Chile · cartola emitida", "Planilla genérica"). */
  formato: string;
}

/** Resultado de las Server Actions de cartolas (lo que ve la UI). */
export interface EstadoCartola {
  ok: boolean;
  mensaje: string;
  /** Problemas por fila o advertencias (sin contenido del archivo). */
  detalles?: string[];
  resumen?: ResumenImportacionCartola;
}
