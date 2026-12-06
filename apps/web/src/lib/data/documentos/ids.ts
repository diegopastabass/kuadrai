/**
 * Ids deterministas para que sincronizar o reimportar sea idempotente: el
 * mismo documento del mismo usuario siempre cae en el mismo id. El id es un
 * hash (no expone folio, RUT ni uid).
 */
import { createHash } from "node:crypto";
import type { DocumentoSii, ObligacionSii } from "@kuadrai/shared";
import { claveTipo } from "./filtros";

function hash(partes: readonly string[]): string {
  return createHash("sha256").update(partes.join("\u001f")).digest("hex").slice(0, 32);
}

/**
 * `discriminador`: para el RCV, el blind index del RUT de la contraparte
 * (dos proveedores distintos pueden repetir un folio).
 */
export function idDocumentoSii(uid: string, doc: Pick<DocumentoSii, "origen" | "tipo" | "direccion" | "folio">, discriminador = ""): string {
  return `${doc.origen}-${hash(["doc", uid, doc.origen, claveTipo(doc.tipo), doc.direccion, doc.folio, discriminador])}`;
}

export function idObligacionSii(uid: string, origen: string, o: Pick<ObligacionSii, "tipo" | "periodo" | "vencimiento">): string {
  return `${origen}-obl-${hash(["obl", uid, origen, o.tipo, o.periodo ?? "", o.vencimiento])}`;
}

/**
 * Boleta de honorarios creada desde una fuente SII (T-46): `<origen>-rcpt-<hash>`.
 * El prefijo permite borrar solo lo importado al revocar el consentimiento.
 */
export function idBoletaSii(uid: string, origen: string, tipo: "BHE" | "BTE", folio: string): string {
  return `${origen}-rcpt-${hash(["rcpt", uid, origen, tipo, folio])}`;
}
