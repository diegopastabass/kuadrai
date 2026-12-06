/**
 * Bancos chilenos para la cuenta de cobro (PayOut de Payku en sandbox, ADR-0008).
 * Código de 4 dígitos (código SBIF/CMF) que Payku pide en `accountbank_sbif`.
 *
 * TODO(payku): reemplazar esta lista estática por `GET /api/banks?currency=clp`
 * del sandbox (docs/payku-payout-cl.md §7), con caché en el servidor. Hasta
 * confirmar en el sandbox, solo se incluyen códigos conocidos; si Payku usa
 * otros, el payout de T-44c fallará con 400 y no saldrá plata.
 *
 * Sin `server-only`: el formulario del cliente la usa para el selector. El
 * servidor vuelve a validar que el código esté en esta lista.
 */
export interface Banco {
  codigo: string;
  nombre: string;
}

export const BANCOS: readonly Banco[] = [
  { codigo: "0001", nombre: "Banco de Chile" },
  { codigo: "0009", nombre: "Banco Internacional" },
  { codigo: "0012", nombre: "BancoEstado" },
  { codigo: "0014", nombre: "Scotiabank" },
  { codigo: "0016", nombre: "Banco BCI" },
  { codigo: "0028", nombre: "Banco BICE" },
  { codigo: "0031", nombre: "HSBC Bank" },
  { codigo: "0037", nombre: "Banco Santander" },
  { codigo: "0039", nombre: "Banco Itaú" },
  { codigo: "0049", nombre: "Banco Security" },
  { codigo: "0051", nombre: "Banco Falabella" },
  { codigo: "0053", nombre: "Banco Ripley" },
  { codigo: "0055", nombre: "Banco Consorcio" },
  { codigo: "0672", nombre: "Coopeuch" },
] as const;

/** BancoEstado: Payku limita el número de cuenta a 12 caracteres. */
export const CODIGO_BANCO_ESTADO = "0012";

export function bancoPorCodigo(codigo: string): Banco | undefined {
  return BANCOS.find((b) => b.codigo === codigo);
}
