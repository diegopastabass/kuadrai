/**
 * Reglas puras del consentimiento para traer datos del SII (testeable, sin
 * Next ni Firebase). Un consentimiento `sii_archivo` por origen:
 * - "mock": la demo del SII (institución "SII demo").
 * - "rcv_archivo": el archivo RCV que la persona sube (institución SII, archivo RCV).
 * Sin un consentimiento autorizado y vigente del dueño no se importa nada.
 * Diseño sin dark patterns (NCG 569 / Ley 21.719): alcance, finalidad y plazo
 * explícitos, plazo elegido por la persona (máx. 36 meses), nada premarcado.
 */
import { z } from "zod";
import type { Consent } from "@kuadrai/shared";

export const ORIGENES_SII = ["mock", "rcv_archivo"] as const;
export type OrigenSii = (typeof ORIGENES_SII)[number];

export const TIPO_CONSENTIMIENTO_SII = "sii_archivo" as const;

export const INSTITUCION_SII: Record<OrigenSii, string> = {
  mock: "SII demo",
  rcv_archivo: "Servicio de Impuestos Internos (archivo RCV)",
};

/** Alcance: qué datos se traen (códigos cortos, ≤ 60 caracteres cada uno). */
export const DATOS_CONSENTIMIENTO_SII = ["documentos_tributarios", "rut_contrapartes"] as const;

export const ALCANCE_TEXTO = "Tus documentos tributarios (facturas, boletas, notas) y el RUT de tus contrapartes, que guardamos cifrado.";
export const FINALIDAD_CONSENTIMIENTO_SII = "Ver tus cuentas, deudas y vencimientos tributarios en kuadrAI.";

export const MAX_MESES_CONSENTIMIENTO = 36;
/** Plazos que se ofrecen; ninguno viene preseleccionado. */
export const OPCIONES_MESES = [3, 6, 12, 24, 36] as const;

/** Suma meses a "YYYY-MM-DD"; si el día no existe en el mes destino, usa el último día. */
export function vigenteHastaDesde(hoy: string, meses: number): string {
  if (!Number.isInteger(meses) || meses < 1 || meses > MAX_MESES_CONSENTIMIENTO) throw new RangeError("Plazo fuera de rango");
  const [y, m, d] = hoy.split("-").map(Number) as [number, number, number];
  const ultimo = new Date(Date.UTC(y, m - 1 + meses + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + meses, Math.min(d, ultimo))).toISOString().slice(0, 10);
}

type ConsentLike = Pick<Consent, "tipo" | "institucion" | "estado" | "vigenteHasta"> & Partial<Pick<Consent, "creadoEn">>;

/** Autorizado, del tipo e institución del origen, y con vigencia hasta hoy incluido. */
export function esConsentimientoVigente(c: ConsentLike, origen: OrigenSii, hoy: string): boolean {
  return c.tipo === TIPO_CONSENTIMIENTO_SII && c.institucion === INSTITUCION_SII[origen] && c.estado === "autorizado" && c.vigenteHasta >= hoy;
}

/** El consentimiento vigente más reciente del origen, si hay. */
export function elegirVigente<T extends ConsentLike>(consentimientos: readonly T[], origen: OrigenSii, hoy: string): T | undefined {
  return consentimientos
    .filter((c) => esConsentimientoVigente(c, origen, hoy))
    .sort((a, b) => (b.creadoEn ?? 0) - (a.creadoEn ?? 0))[0];
}

/** Decisión del formulario. Sin plazo no se puede aceptar; rechazar no pide plazo. */
export const DecisionConsentimientoSchema = z.discriminatedUnion("decision", [
  z.object({
    decision: z.literal("aceptar"),
    origen: z.enum(ORIGENES_SII),
    meses: z.coerce.number().int().min(1).max(MAX_MESES_CONSENTIMIENTO),
  }),
  z.object({ decision: z.literal("rechazar"), origen: z.enum(ORIGENES_SII) }),
]);
export type DecisionConsentimiento = z.infer<typeof DecisionConsentimientoSchema>;

/** Prefijo de los ids que crea la importación (ver `idDocumentoSii`/`idObligacionSii`): solo eso se borra al revocar. */
export function prefijoImportado(origen: OrigenSii): { documentos: string; obligaciones: string } {
  return { documentos: `${origen}-`, obligaciones: `${origen}-obl-` };
}

/** Tamaño máximo de cada lote de borrado (una transacción). */
export const LOTE_BORRADO = 400;

export function enLotes<T>(items: readonly T[], tam = LOTE_BORRADO): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += tam) out.push(items.slice(i, i + tam));
  return out;
}
