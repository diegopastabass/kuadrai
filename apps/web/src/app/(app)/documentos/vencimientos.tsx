import { EmptyState } from "@astryxdesign/core/EmptyState";
import { List, ListItem } from "@astryxdesign/core/List";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import type { FilaObligacion } from "@/lib/data/documentos/presentacion";

interface VencimientosProps {
  vencidas: FilaObligacion[];
  proximas: FilaObligacion[];
  futuras: FilaObligacion[];
  pagadas: number;
}

/** Deudas tributarias: primero lo vencido, luego lo que vence en 7 días, luego el resto. */
export function Vencimientos({ vencidas, proximas, futuras, pagadas }: VencimientosProps) {
  const pendientes = vencidas.length + proximas.length + futuras.length;
  if (pendientes === 0) {
    return (
      <EmptyState
        title="Sin vencimientos pendientes"
        description={pagadas > 0 ? `Tienes ${pagadas} obligaciones ya pagadas.` : "Cuando sincronices, acá verás tus F29, retenciones y giros."}
        headingLevel={3}
        isCompact
      />
    );
  }
  return (
    <Stack gap={4}>
      <Grupo titulo="Vencidas" filas={vencidas} />
      <Grupo titulo="Vencen en los próximos 7 días" filas={proximas} />
      <Grupo titulo="Más adelante" filas={futuras} />
      {pagadas > 0 ? (
        <Text type="supporting" color="secondary">
          {pagadas === 1 ? "1 obligación ya pagada." : `${pagadas} obligaciones ya pagadas.`}
        </Text>
      ) : null}
      <Text type="supporting" color="secondary">
        Plazos según la tabla de configuración con fuente en sii.cl. No es asesoría tributaria: ante dudas, revísalo con tu contador.
      </Text>
    </Stack>
  );
}

function Grupo({ titulo, filas }: { titulo: string; filas: FilaObligacion[] }) {
  if (filas.length === 0) return null;
  return (
    <List
      hasDividers
      header={
        <Text type="label" weight="semibold">
          {`${titulo} (${filas.length})`}
        </Text>
      }
    >
      {filas.map((f) => (
        <ListItem
          key={f.id}
          label={`${f.tipo} · ${f.descripcion}`}
          description={`${f.plazo} · Fuente: ${f.fuente}`}
          startContent={<Token label={f.etiquetaClase} color={f.colorClase} size="sm" />}
          endContent={
            <Text weight="semibold" hasTabularNumbers className="k-num">
              {f.monto}
            </Text>
          }
        />
      ))}
    </List>
  );
}
