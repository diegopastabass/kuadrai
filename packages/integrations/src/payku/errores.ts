/**
 * Error genérico de cobros. El mensaje es un código estable y nunca incluye
 * tokens, URLs con credenciales, emails ni montos del pagador (logs sin PII).
 */
export type CodigoErrorPago =
  | "configuracion"
  | "produccion_bloqueada"
  | "entrada_invalida"
  | "id_invalido"
  | "timeout"
  | "red"
  | "http"
  | "rechazado_por_proveedor"
  | "respuesta_invalida"
  | "no_encontrado"
  | "duplicado";

export class ErrorPago extends Error {
  readonly codigo: CodigoErrorPago;
  constructor(codigo: CodigoErrorPago) {
    super(`Error del proveedor de cobros: ${codigo}`);
    this.name = "ErrorPago";
    this.codigo = codigo;
  }
}
