import { formatearClp } from "@kuadrai/shared";
import { MetadataList, MetadataListItem } from "@astryxdesign/core/MetadataList";
import { Text } from "@astryxdesign/core/Text";
import { formatearCantidad, formatearTasa, type ResumenAcuerdo } from "@/lib/data/honorarios/reglas";

/** Resumen de un acuerdo: lo confirmado, lo pendiente y la plata (bruto, retención y líquido). */
export function ResumenMontos({ resumen }: { resumen: ResumenAcuerdo }) {
  const tasa = `${formatearTasa(resumen.tasaBp)} (${resumen.anioTasa})`;
  const etiquetaAvance = resumen.unidad === "proyecto" ? "Hitos" : resumen.unidad === "hora" ? "Horas" : "Días";
  return (
    <MetadataList columns="multi">
      <MetadataListItem label={`${etiquetaAvance} confirmados`}>
        <Text hasTabularNumbers>{formatearCantidad(resumen.unidad, resumen.confirmado)}</Text>
      </MetadataListItem>
      <MetadataListItem label="Por confirmar">
        <Text hasTabularNumbers>{formatearCantidad(resumen.unidad, resumen.porConfirmar)}</Text>
      </MetadataListItem>
      <MetadataListItem label={resumen.unidad === "proyecto" ? "Bruto pactado" : "Bruto estimado"}>
        <Text hasTabularNumbers>{formatearClp(resumen.brutoEstimado)}</Text>
      </MetadataListItem>
      {resumen.clienteRetiene ? (
        <>
          <MetadataListItem label={`Retiene el cliente · ${tasa}`}>
            <Text hasTabularNumbers>{formatearClp(resumen.retencion)}</Text>
          </MetadataListItem>
          <MetadataListItem label="Recibes (líquido)">
            <Text hasTabularNumbers>{formatearClp(resumen.liquido)}</Text>
          </MetadataListItem>
        </>
      ) : (
        <>
          <MetadataListItem label="Recibes (no te retienen)">
            <Text hasTabularNumbers>{formatearClp(resumen.liquido)}</Text>
          </MetadataListItem>
          <MetadataListItem label={`Aparta para impuestos · ${tasa}`}>
            <Text hasTabularNumbers>{formatearClp(resumen.montoAApartar)}</Text>
          </MetadataListItem>
        </>
      )}
    </MetadataList>
  );
}
