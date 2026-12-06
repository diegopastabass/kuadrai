/**
 * Datos de prueba para los tests de documentos (no se usa en producción):
 * un consentimiento `sii_archivo` listo para sembrar en Firestore en memoria.
 */
import { INSTITUCION_SII, type OrigenSii } from "./consentimiento";

export function consentimientoSiiPrueba(uid: string, origen: OrigenSii, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const id = `cons-${uid}-${origen}`;
  return {
    id,
    ownerUid: uid,
    creadoEn: 1,
    actualizadoEn: 1,
    tipo: "sii_archivo",
    institucion: INSTITUCION_SII[origen],
    finalidad: "Ver tus cuentas, deudas y vencimientos tributarios en kuadrAI.",
    datos: ["documentos_tributarios", "rut_contrapartes"],
    vigenteHasta: "2030-12-31",
    estado: "autorizado",
    otorgadoEn: 1,
    ...extra,
  };
}

/** Siembra el consentimiento con su id por defecto. */
export function sembrarConsentimiento(
  fs: { sembrar(col: string, id: string, datos: Record<string, unknown>): void },
  uid: string,
  origen: OrigenSii,
  extra: Record<string, unknown> = {},
): string {
  const datos = consentimientoSiiPrueba(uid, origen, extra);
  fs.sembrar("consents", datos.id as string, datos);
  return datos.id as string;
}
