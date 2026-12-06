import { z } from "zod";

/**
 * Busca la RAZÓN SOCIAL (no el nombre de fantasía) de una empresa a partir de su
 * RUT, para ayudar al emitir una boleta (feedback del evento).
 *
 * Reglas (AGENTS.md, cumplimiento-cl):
 * - Sin scraping del SII ni de terceros que lo hagan. La consulta pública del SII
 *   tiene captcha: no se automatiza.
 * - El RUT se valida con módulo 11 antes de buscar.
 * - Fuentes permitidas hoy: datos propios del usuario (contrapartes, documentos
 *   del RCV que él subió, boletas anteriores). Una fuente oficial o autorizada
 *   queda como adaptador con TODO(legal).
 * - El resultado es una SUGERENCIA: el usuario la confirma o corrige antes de
 *   emitir. Nunca se emite con un nombre no confirmado.
 */
export const FuenteRazonSocialSchema = z.enum([
  /** Contraparte ya registrada por el usuario. */
  "contraparte",
  /** Documento tributario del RCV que el usuario importó. */
  "documento_rcv",
  /** Boleta o factura anterior emitida por el usuario a ese RUT. */
  "documento_emitido",
  /** Fuente oficial o autorizada (no implementada: TODO(legal)). */
  "fuente_oficial",
  /** Escrita y confirmada por el usuario. */
  "usuario",
]);

export const ResultadoRazonSocialSchema = z.object({
  /** RUT normalizado "12345678-K". */
  rut: z.string().regex(/^\d{7,8}-[\dK]$/),
  razonSocial: z.string().min(1).max(120),
  fuente: FuenteRazonSocialSchema,
  /** Confianza 0–100: coincidencias entre fuentes la suben; nombres que parecen de fantasía la bajan. */
  confianza: z.number().int().min(0).max(100),
  /** Avisos para el usuario ("parece nombre de fantasía", "dos razones sociales distintas para el mismo RUT"). */
  avisos: z.array(z.string().max(200)).max(5),
});
export type ResultadoRazonSocial = z.infer<typeof ResultadoRazonSocialSchema>;

export interface RazonSocialProvider {
  readonly nombre: string;
  /** null si la fuente no conoce ese RUT. Lanza solo por errores de infraestructura. */
  buscar(ownerUid: string, rutNormalizado: string): Promise<ResultadoRazonSocial | null>;
}
