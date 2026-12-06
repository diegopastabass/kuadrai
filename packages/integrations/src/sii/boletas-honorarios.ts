import { esRutValido, normalizarRut, type ConsultaSii, type DocumentoSii } from "@kuadrai/shared";

/**
 * Boletas de honorarios (BHE) emitidas, tal como las informa una fuente del SII,
 * con el RUT del EMISOR aparte del documento (T-46). Quien guarda la boleta en
 * `receipts` calcula con ese RUT el blind index `emisorRutIndex` (mismo
 * `blindIndexRut` y pepper que la cuenta de cobro); el RUT en claro vive solo en
 * memoria y nunca se guarda ni se loguea.
 *
 * Reglas:
 * - El RUT del emisor sale de la FUENTE del documento (SII mock o proveedor), nunca
 *   de un formulario que controle quien cobra.
 * - `emisorVerificado` es `true` solo si la fuente es confiable para identificar al
 *   emisor y el RUT pasa el módulo 11. El RCV (columnas `[NO VERIFICADO]`) nunca lo
 *   marca: sin verificación el índice queda ausente y el PayOut falla cerrado.
 * - Solo BHE emitidas: en la BTE el emisor es quien retiene (la pyme), no quien
 *   cobra, así que no sirve para verificar al titular de la cuenta de cobro.
 */
export interface BoletaHonorariosSii {
  /** Documento SII (clase honorarios, BHE, dirección emitido). Sin RUT. */
  documento: DocumentoSii;
  /** RUT del emisor normalizado ("12345678-5") o null si la fuente no lo conoce o es inválido. Solo en memoria. */
  rutEmisor: string | null;
  /** La fuente identifica al emisor con un RUT válido. Sin esto NO se escribe `emisorRutIndex`. */
  emisorVerificado: boolean;
  /** El cliente retuvo el impuesto (persona jurídica o con contabilidad); si no, la persona paga PPM. */
  conRetencion: boolean;
}

/** Identidad del contribuyente con que la fuente atiende la consulta (en el SII real, quien inició sesión). */
export interface ContribuyenteSii {
  /** RUT del contribuyente (cualquier formato) o null si no se conoce. */
  rut: string | null;
}

/**
 * Capacidad opcional de un `SiiConnector`: listar las BHE emitidas por el contribuyente.
 *
 * TODO(legal) ADR-0008: el mock devuelve como emisor el RUT recibido en
 * `contribuyente` (aceptable en la demo). Un adaptador real NO debe hacerlo: debe
 * tomar el emisor de la respuesta de la fuente; si no, el chequeo de titular
 * del wallet sería circular.
 */
export interface FuenteBoletasHonorarios {
  listarBoletasEmitidas(consulta: ConsultaSii, contribuyente: ContribuyenteSii): Promise<BoletaHonorariosSii[]>;
}

export function tieneBoletasHonorarios(conector: unknown): conector is FuenteBoletasHonorarios {
  return typeof conector === "object" && conector !== null && typeof (conector as Partial<FuenteBoletasHonorarios>).listarBoletasEmitidas === "function";
}

/**
 * El formato de columnas del RCV no está verificado contra un archivo real
 * (docs/tributario-cl.md §Formatos). Mientras sea `false`, nada importado del
 * RCV puede escribir `emisorRutIndex`.
 */
export const RCV_COLUMNAS_VERIFICADAS = false as const;

/**
 * RUT normalizado si pasa el módulo 11; si no, null. Acepta puntos, guion y K
 * minúscula. Rechaza el cuerpo 0 (`esRutValido` ya lo rechaza desde T-46; el
 * chequeo extra queda como defensa en profundidad).
 */
export function rutEmisorNormalizado(rut: string | null | undefined): string | null {
  if (typeof rut !== "string") return null;
  const r = rut.trim();
  if (r === "" || !esRutValido(r)) return null;
  const n = normalizarRut(r);
  return n && !n.startsWith("0-") ? n : null;
}
