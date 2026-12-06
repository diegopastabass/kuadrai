import type { RazonSocialProvider, ResultadoRazonSocial } from "@kuadrai/shared";

/**
 * FuenteOficialAdapter: esqueleto. NO está configurado y toda llamada falla.
 *
 * TODO(legal): la razón social por RUT solo puede venir de una fuente oficial
 * o autorizada, con contrato o convenio que permita ese uso (p. ej. un
 * proveedor de facturación certificado o un servicio que el SII habilite para
 * terceros). NO se hace scraping de sii.cl (la consulta pública tiene captcha:
 * automatizarla excede lo autorizado, Ley 21.459) ni se usan terceros que lo
 * hagan. Tampoco se pide la clave tributaria. Activarlo requiere aprobación
 * del líder y revisión de `cumplimiento-cl`; si cuesta, primero la alternativa
 * más barata (ADR-0007).
 */
export class FuenteNoConfiguradaError extends Error {
  constructor() {
    super("FuenteOficialAdapter no configurado: requiere una fuente oficial o autorizada (TODO legal)");
    this.name = "FuenteNoConfiguradaError";
  }
}

export class FuenteOficialAdapter implements RazonSocialProvider {
  readonly nombre = "fuente_oficial" as const;

  async buscar(ownerUid: string, rutNormalizado: string): Promise<ResultadoRazonSocial | null> {
    void ownerUid;
    void rutNormalizado;
    throw new FuenteNoConfiguradaError();
  }
}
