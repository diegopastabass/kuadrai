/**
 * Tipos y textos compartidos entre las Server Actions de razón social y el
 * buscador (cliente). Sin datos de otras contrapartes: solo el RUT consultado.
 */
import type { ResultadoRazonSocial } from "@kuadrai/shared";

export type ResultadoBuscarRazonSocial =
  | { ok: true; encontrado: true; resultado: ResultadoRazonSocial }
  | { ok: true; encontrado: false; rut: string }
  | { ok: false; mensaje: string; campo?: "rut" };

export type ResultadoConfirmarRazonSocial =
  | { ok: true; mensaje: string; contraparteId: string; razonSocial: string }
  | { ok: false; mensaje: string; campo?: "rut" | "razonSocial" };

export const MENSAJES_RAZON_SOCIAL = {
  rutInvalido: "El RUT no es válido: revisa el dígito verificador.",
  razonSocialInvalida: "Escribe la razón social tal como aparece en el SII (entre 2 y 120 caracteres).",
  entradaInvalida: "Revisa los datos e inténtalo de nuevo.",
  errorBuscar: "No pudimos buscar la razón social. Inténtalo de nuevo en un momento.",
  errorGuardar: "No pudimos guardar la razón social. Inténtalo de nuevo en un momento.",
  confirmada: "Listo: guardamos la razón social de esta contraparte.",
} as const;

export const ETIQUETA_FUENTE: Record<ResultadoRazonSocial["fuente"], string> = {
  contraparte: "Tus contrapartes",
  documento_rcv: "Tu RCV importado (SII)",
  documento_emitido: "Documentos que emitiste",
  fuente_oficial: "Fuente oficial",
  usuario: "Escrita por ti",
};
