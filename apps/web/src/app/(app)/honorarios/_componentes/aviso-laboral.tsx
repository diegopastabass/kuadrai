import { Card } from "@astryxdesign/core/Card";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";

/** Aviso discreto para la pyme (§6.3). kuadrAI no entrega asesoría legal. */
export function AvisoLaboral() {
  return (
    <Card variant="muted" padding={3}>
      <Stack as="aside" gap={1} aria-label="Aviso sobre relación laboral">
        <Text type="label">Ojo con la relación laboral</Text>
        <Text type="supporting">
          Si quien presta el servicio cumple horario, recibe órdenes directas y trabaja de forma continua, la relación podría ser laboral
          aunque se pague con boleta. kuadrAI no entrega asesoría legal: revísalo con un contador o abogado.
        </Text>
      </Stack>
    </Card>
  );
}
