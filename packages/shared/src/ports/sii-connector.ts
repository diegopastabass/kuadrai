import { z } from "zod";
import { FechaSchema } from "../schemas/common";
import { ObligationSchema, TaxDocumentSchema } from "../schemas/sii";

/**
 * Port del SII (§6.1). Seguro por defecto: NUNCA clave tributaria, certificado
 * ni scraping de sii.cl. Implementaciones:
 * - MockSiiAdapter (demo, por defecto): sintético y determinista, simula latencia y errores.
 * - RcvArchivoAdapter: el usuario sube el CSV del RCV / listado de boletas que descargó él.
 * - ProveedorAdapter: esqueleto con TODO(legal) (proveedor autorizado / Mandatario Digital).
 */
export interface SiiConnector {
  readonly nombre: "mock" | "rcv_archivo" | "proveedor";
  listarDocumentos(consulta: ConsultaSii): Promise<DocumentoSii[]>;
  listarObligaciones(consulta: ConsultaSii): Promise<ObligacionSii[]>;
}

export const ConsultaSiiSchema = z.object({
  /** uid del dueño: los documentos que devuelve el adapter son de este usuario. */
  uid: z.string().min(1).max(128),
  desde: FechaSchema,
  hasta: FechaSchema,
  direccion: z.enum(["emitido", "recibido", "todos"]).default("todos"),
});
export type ConsultaSii = z.infer<typeof ConsultaSiiSchema>;

/** Documento tal como lo entrega el adapter: sin campos de Firestore (los pone quien guarda). */
export const DocumentoSiiSchema = TaxDocumentSchema.omit({ id: true, ownerUid: true, creadoEn: true, actualizadoEn: true });
export type DocumentoSii = z.infer<typeof DocumentoSiiSchema>;

export const ObligacionSiiSchema = ObligationSchema.omit({ id: true, ownerUid: true, creadoEn: true, actualizadoEn: true });
export type ObligacionSii = z.infer<typeof ObligacionSiiSchema>;

/** Error tipado del conector (el mock lo simula). Nunca incluye datos del contribuyente. */
export class SiiNoDisponibleError extends Error {
  constructor(readonly codigo: "timeout" | "mantencion" | "formato_invalido") {
    super(`SII no disponible: ${codigo}`);
    this.name = "SiiNoDisponibleError";
  }
}
