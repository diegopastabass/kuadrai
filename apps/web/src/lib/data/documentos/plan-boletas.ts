/**
 * Plan puro (sin Firestore) de las boletas de honorarios (`receipts`) que nacen
 * de una fuente SII (T-46). `guardar.ts` lo ejecuta dentro de la transacción.
 *
 * - Solo BHE emitidas, no anuladas, con bruto > 0.
 * - `emisorRutIndex` = `blindIndexRut(rutEmisor, pepper)`: la MISMA función y el
 *   MISMO pepper que `titularRutIndex` de la cuenta de cobro, así el PayOut puede
 *   exigir que calcen (ADR-0008 §4). Se escribe solo si la fuente verificó al
 *   emisor; nunca desde el RCV (columnas `[NO VERIFICADO]`). Si falta, el PayOut
 *   falla cerrado (`boleta_sin_emisor`).
 * - No duplica: si el dueño ya tiene una boleta del mismo tipo y folio (p. ej. del
 *   seed, con otro id), o el lote trae la misma dos veces, queda la primera.
 * - No migra: una boleta ya guardada no se reescribe (conserva cruce, acuerdo y
 *   `actualizadoEn`, del que depende el pago preparado).
 */
import { blindIndexRut } from "@kuadrai/crypto";
import { RCV_COLUMNAS_VERIFICADAS, rutEmisorNormalizado, type BoletaHonorariosSii } from "@kuadrai/integrations/sii";
import { calcularRetencion, ReceiptSchema, tasaRetencionBp, type Receipt } from "@kuadrai/shared";
import { idBoletaSii } from "./ids";

/** Boleta ya guardada del dueño (solo lo necesario para no duplicar). */
export interface BoletaExistente {
  id: string;
  tipo: unknown;
  folio: unknown;
}

export interface PlanBoletas {
  boletas: Receipt[];
  /** Boletas creadas sin `emisorRutIndex` (emisor no verificado). Solo un conteo, sin datos. */
  sinEmisor: number;
  /** Omitidas por duplicadas (mismo tipo y folio). */
  duplicadas: number;
}

/** El pepper se pide de forma perezosa: solo si hay un emisor verificado que indexar. */
export type PepperPerezoso = () => string | Uint8Array;

/** Blind index del emisor, o undefined si no se puede escribir (falla cerrado). */
export function indiceEmisor(boleta: Pick<BoletaHonorariosSii, "rutEmisor" | "emisorVerificado" | "documento">, pepper: PepperPerezoso): string | undefined {
  if (!boleta.emisorVerificado) return undefined;
  if (boleta.documento.origen === "rcv_archivo" && !RCV_COLUMNAS_VERIFICADAS) return undefined;
  const rut = rutEmisorNormalizado(boleta.rutEmisor);
  return rut ? blindIndexRut(rut, pepper()) : undefined;
}

export function planificarBoletas(
  uid: string,
  boletas: readonly BoletaHonorariosSii[],
  pepper: PepperPerezoso,
  existentes: readonly BoletaExistente[],
  ahora: number,
): PlanBoletas {
  const clave = (tipo: unknown, folio: unknown) => `${String(tipo)}|${String(folio)}`;
  const vistas = new Map<string, string>();
  for (const e of existentes) vistas.set(clave(e.tipo, e.folio), e.id);
  const out: Receipt[] = [];
  let sinEmisor = 0;
  let duplicadas = 0;

  for (const b of boletas) {
    const d = b.documento;
    if (d.tipo.clase !== "honorarios" || d.tipo.codigo !== "BHE" || d.direccion !== "emitido" || d.estadoPago === "anulado") continue;
    if (d.origen !== "mock" && d.origen !== "rcv_archivo") continue;
    const bruto = d.neto;
    if (!Number.isSafeInteger(bruto) || bruto <= 0) continue;

    const id = idBoletaSii(uid, d.origen, "BHE", d.folio);
    const previa = vistas.get(clave("BHE", d.folio));
    if (previa !== undefined) {
      if (previa !== id) duplicadas += 1;
      // Mismo id: ya existe (o viene repetida en el lote); no se reescribe.
      else if (out.some((r) => r.id === id)) duplicadas += 1;
      continue;
    }
    vistas.set(clave("BHE", d.folio), id);

    const tasaBp = tasaRetencionBp(d.fechaEmision);
    const r = calcularRetencion(bruto, tasaBp);
    const emisorRutIndex = indiceEmisor(b, pepper);
    if (!emisorRutIndex) sinEmisor += 1;
    out.push(
      ReceiptSchema.parse({
        id,
        ownerUid: uid,
        creadoEn: ahora,
        actualizadoEn: ahora,
        tipo: "BHE",
        folio: d.folio,
        fechaEmision: d.fechaEmision,
        bruto: r.bruto,
        retencion: r.retencion,
        liquido: r.liquido,
        tasaBp,
        conRetencion: b.conRetencion,
        origen: d.origen,
        ...(emisorRutIndex ? { emisorRutIndex } : {}),
      }),
    );
  }
  return { boletas: out, sinEmisor, duplicadas };
}
