import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { Icon } from "@astryxdesign/core/Icon";
import { List, ListItem } from "@astryxdesign/core/List";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";

type Estado = "cuadrado" | "pendiente" | "riesgo" | "listo";

const ESTADOS: Record<Estado, { etiqueta: string; color: "green" | "yellow" | "red" | "teal"; icono: "success" | "clock" | "warning" | "check" }> = {
  cuadrado: { etiqueta: "Cuadrado", color: "green", icono: "success" },
  pendiente: { etiqueta: "Pendiente", color: "yellow", icono: "clock" },
  riesgo: { etiqueta: "En riesgo", color: "red", icono: "warning" },
  listo: { etiqueta: "Listo para pagar", color: "teal", icono: "check" },
};

/** Movimientos de ejemplo (100 % ficticios) para mostrar cómo se ve la app. */
const MOVIMIENTOS: Array<{ quien: string; detalle: string; nota?: string; estado: Estado }> = [
  { quien: "Transferencia de Constructora Sur", detalle: "$238.000 · Ref. KUA-7Q2M9P", estado: "cuadrado" },
  { quien: "Abono de M. Rojas", detalle: "$18.000 · sin referencia", nota: "¿Corresponde a la factura 1043?", estado: "pendiente" },
  { quien: "Comprobante recibido por WhatsApp", detalle: "$450.000", nota: "No aparece en tu cartola", estado: "riesgo" },
  { quien: "Boleta de honorarios de Diego", detalle: "$216.112 líquido · 3 días confirmados", estado: "listo" },
];

/**
 * La "mesa de cuadre": una vista de ejemplo de la app en el hero, en vez de una
 * ilustración genérica. Es decorativa e informativa a la vez: se lee como lista.
 */
export function MesaDeCuadre() {
  return (
    <Card padding={0} elevation="med" width="100%">
      <Stack direction="horizontal" hAlign="between" vAlign="center" gap={3} paddingInline={5} paddingBlock={4} wrap="wrap">
        <Stack gap={0.5}>
          <Text type="label">Mesa de cuadre</Text>
          <Text type="supporting">Movimientos de hoy · ejemplo</Text>
        </Stack>
        <Text className="k-num" type="supporting">
          [ 2 / 4 cuadrados ]
        </Text>
      </Stack>
      <Divider />
      <List hasDividers density="spacious" aria-label="Movimientos de ejemplo">
        {MOVIMIENTOS.map((m) => {
          const e = ESTADOS[m.estado];
          return (
            <ListItem
              key={m.quien}
              align="first-line"
              label={<Text weight="medium">{m.quien}</Text>}
              description={
                <Stack gap={0.5}>
                  <Text type="supporting" className="k-num" hasTabularNumbers>
                    {m.detalle}
                  </Text>
                  {m.nota ? <Text type="supporting">{m.nota}</Text> : null}
                </Stack>
              }
              endContent={<Token label={e.etiqueta} color={e.color} size="sm" icon={<Icon icon={e.icono} />} />}
            />
          );
        })}
      </List>
    </Card>
  );
}
