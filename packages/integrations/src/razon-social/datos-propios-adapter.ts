import { esRutValido, normalizarRut, ResultadoRazonSocialSchema, type RazonSocialProvider, type ResultadoRazonSocial } from "@kuadrai/shared";
import { combinarCandidatos, type CandidatoRazonSocial } from "./heuristicas";

/**
 * Lector inyectado de los datos propios del usuario (contrapartes, documentos
 * del RCV que él subió, documentos emitidos). Busca SOLO por blind index del
 * RUT y SOLO dentro de los datos de `ownerUid`. La app lo implementa con
 * Firestore; aquí no hay Firebase.
 */
export interface LectorDatosPropios {
  buscarPorRutIndex(ownerUid: string, rutIndex: string): Promise<CandidatoRazonSocial[]>;
}

/** Calcula el blind index de un RUT normalizado (HMAC + pepper, en el servidor). */
export type IndexadorRut = (rutNormalizado: string) => string;

/** RUT que no pasa el módulo 11 (o fuera del formato del contrato). No se consulta nada. */
export class RutInvalidoError extends Error {
  constructor() {
    super("RUT inválido: revisa el dígito verificador");
    this.name = "RutInvalidoError";
  }
}

const FORMATO_CONTRATO = /^\d{7,8}-[\dK]$/;

/** Valida con módulo 11 y normaliza a "12345678-K"; lanza `RutInvalidoError` si no sirve. */
export function validarRut(rut: string): string {
  const normalizado = esRutValido(rut) ? normalizarRut(rut) : null;
  if (!normalizado || !FORMATO_CONTRATO.test(normalizado)) throw new RutInvalidoError();
  return normalizado;
}

/**
 * Sugiere la razón social a partir de los datos que el usuario ya tiene en
 * kuadrAI. Sin scraping ni terceros. El resultado es una SUGERENCIA: el
 * usuario la confirma o corrige antes de usarla.
 */
export class DatosPropiosAdapter implements RazonSocialProvider {
  readonly nombre = "datos_propios" as const;

  constructor(
    private readonly lector: LectorDatosPropios,
    private readonly indexar: IndexadorRut,
  ) {}

  async buscar(ownerUid: string, rutNormalizado: string): Promise<ResultadoRazonSocial | null> {
    // Primero el módulo 11: un RUT inválido nunca llega al lector.
    const rut = validarRut(rutNormalizado);
    const candidatos = await this.lector.buscarPorRutIndex(ownerUid, this.indexar(rut));
    const sugerencia = combinarCandidatos(candidatos);
    return sugerencia ? ResultadoRazonSocialSchema.parse({ rut, ...sugerencia }) : null;
  }
}
