import type { DocumentoSii, ObligacionSii, SiiConnector } from "@kuadrai/shared";

/**
 * ProveedorAdapter (§6.1): esqueleto para producción. NO está configurado y
 * toda llamada falla.
 *
 * TODO(legal): conectar solo mediante un proveedor autorizado con contrato
 * (DTE/RCV vía API) o como Mandatario Digital del SII, con mandato vigente del
 * contribuyente. NUNCA pedir, guardar ni usar la clave tributaria ni el
 * certificado digital, y nunca hacer scraping de sii.cl. Antes de apuntar a
 * producción (palena.sii.cl o equivalente) se requiere aprobación explícita del
 * líder y revisión de `cumplimiento-cl`.
 */
export class ProveedorNoConfiguradoError extends Error {
  constructor() {
    super("ProveedorAdapter no configurado: requiere proveedor autorizado o Mandatario Digital (TODO legal)");
    this.name = "ProveedorNoConfiguradoError";
  }
}

export class ProveedorAdapter implements SiiConnector {
  readonly nombre = "proveedor" as const;

  async listarDocumentos(): Promise<DocumentoSii[]> {
    throw new ProveedorNoConfiguradoError();
  }

  async listarObligaciones(): Promise<ObligacionSii[]> {
    throw new ProveedorNoConfiguradoError();
  }
}
