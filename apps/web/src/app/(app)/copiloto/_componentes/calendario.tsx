import { formatearClp } from "@kuadrai/shared";
import { List, ListItem } from "@astryxdesign/core/List";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import type { Hito, TipoHito } from "@/lib/data/copiloto/calendario";
import { diasHasta, formatearFecha } from "@/lib/data/documentos/vencimientos";

const ETIQUETA: Record<TipoHito, string> = {
  ppm: "PPM · F29",
  f29: "F29",
  fin_mes: "Fin de mes",
  renta: "Renta",
  cambio_tasa: "Nueva tasa",
  obligacion: "Obligación",
};

function cuando(fecha: string, hoy: string): string {
  const dias = diasHasta(hoy, fecha);
  const f = formatearFecha(fecha);
  if (dias === 0) return `Hoy, ${f}`;
  if (dias === 1) return `Mañana, ${f}`;
  return `${f} (en ${dias} días)`;
}

/** Próximos hitos tributarios, cada uno con su fuente. */
export function Calendario({ hitos, hoy }: { hitos: Hito[]; hoy: string }) {
  return (
    <List hasDividers>
      {hitos.map((h) => (
        <ListItem
          key={h.id}
          align="first-line"
          startContent={<Token label={ETIQUETA[h.tipo]} color={h.tipo === "ppm" ? "orange" : "default"} size="sm" />}
          label={
            <Text as="h3" weight="semibold">
              {h.titulo}
            </Text>
          }
          description={
            <Stack gap={1}>
              <Text type="supporting" hasTabularNumbers className="k-num">
                {cuando(h.fecha, hoy)}
              </Text>
              <Text type="supporting">{h.detalle}</Text>
              <Text type="supporting" color="secondary">{`Fuente: ${h.fuente}`}</Text>
            </Stack>
          }
          endContent={
            h.monto !== undefined ? (
              <Text weight="semibold" hasTabularNumbers className="k-num">
                {formatearClp(h.monto)}
              </Text>
            ) : undefined
          }
        />
      ))}
    </List>
  );
}
