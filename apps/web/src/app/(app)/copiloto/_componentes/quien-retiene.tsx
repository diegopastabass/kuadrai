import { List, ListItem } from "@astryxdesign/core/List";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { AVISO_CONTADOR, CASOS_RETENCION, FUENTE_QUIEN_RETIENE, NOTA_SIN_INICIO, type Retiene } from "@/lib/data/copiloto/quien-retiene";

/** Estado siempre con símbolo + texto (nunca solo color). */
const ETIQUETA: Record<Retiene, { label: string; color: "green" | "orange" | "gray" }> = {
  si: { label: "✓ Te retiene", color: "green" },
  no: { label: "● No retiene: pagas tú", color: "orange" },
  revisar: { label: "? Pregunta", color: "gray" },
};

/** "¿Quién me retiene?" según el tipo de cliente (art. 74 N°2 LIR). */
export function QuienRetiene() {
  return (
    <Stack gap={3}>
      <List hasDividers>
        {CASOS_RETENCION.map((c) => (
          <ListItem
            key={c.tipo}
            align="first-line"
            label={
              <Text as="h3" weight="semibold">
                {c.cliente}
              </Text>
            }
            description={
              <Stack gap={1}>
                <Token label={ETIQUETA[c.retiene].label} color={ETIQUETA[c.retiene].color} size="sm" />
                <Text type="supporting">{c.explicacion}</Text>
                <Text type="supporting">{`Qué haces: ${c.queHaces}`}</Text>
              </Stack>
            }
          />
        ))}
      </List>
      <Text type="supporting">{NOTA_SIN_INICIO}</Text>
      <Text type="supporting" color="secondary">{`Fuente: ${FUENTE_QUIEN_RETIENE}. ${AVISO_CONTADOR}`}</Text>
    </Stack>
  );
}
