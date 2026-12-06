import { tasaRetencionBp } from "@kuadrai/shared";
import { MetadataList, MetadataListItem } from "@astryxdesign/core/MetadataList";
import { Text } from "@astryxdesign/core/Text";
import { TEXTO_IMPUTACION_RENTA, textoTasa } from "@/lib/data/mis-cuentas/resumen";

/**
 * Una línea por término, sin jerga. Fuentes: docs/tributario-cl.md (Ley 21.133,
 * art. 74 N°2 LIR, plazos F29 y Operación Renta en sii.cl). Las tasas salen de
 * la tabla `RETENCION_HONORARIOS_BP`, nunca escritas a mano.
 */
export function glosario(anio: number): { termino: string; definicion: string }[] {
  const tasa = textoTasa(tasaRetencionBp(`${anio}-01-01`));
  const tasaSiguiente = textoTasa(tasaRetencionBp(`${anio + 1}-01-01`));
  const tasas = tasa === tasaSiguiente ? `${tasa} en ${anio}` : `${tasa} en ${anio}, ${tasaSiguiente} en ${anio + 1}`;
  return [
    { termino: "BHE", definicion: "Boleta de honorarios electrónica: la emites en sii.cl cuando te pagan un servicio." },
    { termino: "Retención", definicion: `Parte de tu boleta (${tasas}) que va al SII a cuenta de tus cotizaciones y tu impuesto anual. La paga tu cliente si es una empresa, institución pública o contribuyente con contabilidad; si no, la pagas tú como PPM.` },
    { termino: "PPM", definicion: "Pago provisional mensual: si tu cliente no retuvo, tú pagas ese mismo porcentaje en tu F29, a cuenta de tus cotizaciones y tu impuesto anual." },
    { termino: "F29", definicion: "Formulario mensual del SII para declarar y pagar el PPM. Si lo declaras y pagas por internet, vence el día 20 del mes siguiente (o el hábil siguiente); si no, el 12." },
    { termino: "Operación Renta", definicion: `Declaración anual de impuestos. ${TEXTO_IMPUTACION_RENTA}` },
  ];
}

export function Glosario({ anio }: { anio: number }) {
  return (
    <MetadataList label={{ position: "start", width: 160 }}>
      {glosario(anio).map((g) => (
        <MetadataListItem key={g.termino} label={g.termino}>
          <Text>{g.definicion}</Text>
        </MetadataListItem>
      ))}
    </MetadataList>
  );
}
