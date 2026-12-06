/**
 * "¿Quién me retiene?" (T-25): explicación corta según el tipo de cliente.
 * Fuente: art. 74 N°2 de la Ley sobre Impuesto a la Renta y SII
 * (docs/tributario-cl.md). Retienen las empresas (personas jurídicas), las
 * instituciones públicas (fiscales, semifiscales, municipalidades) y los
 * contribuyentes que llevan contabilidad. Si el cliente no retiene, el
 * prestador paga el mismo porcentaje como PPM en su F29.
 *
 * No es asesoría tributaria: cada caso cierra con "revísalo con tu contador".
 */

export type TipoCliente = "empresa" | "institucion_publica" | "con_contabilidad" | "persona_sin_contabilidad" | "no_se";

export type Retiene = "si" | "no" | "revisar";

export interface CasoRetencion {
  tipo: TipoCliente;
  /** Cómo lo dice la persona ("Una empresa"). */
  cliente: string;
  retiene: Retiene;
  explicacion: string;
  queHaces: string;
}

export const AVISO_CONTADOR = "Revísalo con tu contador.";
export const FUENTE_QUIEN_RETIENE = "Art. 74 N°2 Ley sobre Impuesto a la Renta · sii.cl";

export const CASOS_RETENCION: readonly CasoRetencion[] = [
  {
    tipo: "empresa",
    cliente: "Una empresa (SpA, Ltda., S.A., EIRL)",
    retiene: "si",
    explicacion: "Las personas jurídicas están obligadas a retener. Te pagan el líquido y ellas pagan la retención al SII en su F29 del mes siguiente.",
    queHaces: "Emite la boleta con retención. No tienes que pagar PPM por esa boleta.",
  },
  {
    tipo: "institucion_publica",
    cliente: "Un servicio público o una municipalidad",
    retiene: "si",
    explicacion: "Las instituciones fiscales, semifiscales y las municipalidades retienen igual que una empresa.",
    queHaces: "Emite la boleta con retención; te pagan el líquido.",
  },
  {
    tipo: "con_contabilidad",
    cliente: "Una persona con negocio que lleva contabilidad",
    retiene: "si",
    explicacion: "Los contribuyentes de primera categoría que llevan contabilidad también deben retener.",
    queHaces: "Pregúntale si lleva contabilidad. Si es así, boleta con retención.",
  },
  {
    tipo: "persona_sin_contabilidad",
    cliente: "Una persona natural (sin contabilidad)",
    retiene: "no",
    explicacion: "No está obligada a retener: te paga el bruto completo.",
    queHaces: "Emite la boleta sin retención y aparta el mismo porcentaje en tu bolsa de impuestos: lo pagas tú como PPM en tu F29 del mes siguiente.",
  },
  {
    tipo: "no_se",
    cliente: "No sé qué tipo de cliente es",
    retiene: "revisar",
    explicacion: "Si no sabes si tu cliente retiene, pregúntale antes de emitir. Si tiene RUT de persona jurídica (empresa), está obligada a retener.",
    queHaces: "Mientras tanto, aparta la retención en tu bolsa de impuestos por si acaso.",
  },
];

/** Si tú no tienes inicio de actividades, quien te contrata emite una BTE y retiene. */
export const NOTA_SIN_INICIO =
  "¿No tienes inicio de actividades? Entonces quien te contrata, si es empresa o lleva contabilidad, puede emitir una boleta de prestación de servicios de terceros (BTE) y te retiene. Si no puede, necesitas iniciar actividades para emitir tu boleta. Revísalo con tu contador.";

export function casoDe(tipo: TipoCliente): CasoRetencion {
  return CASOS_RETENCION.find((c) => c.tipo === tipo) ?? (CASOS_RETENCION[CASOS_RETENCION.length - 1] as CasoRetencion);
}
