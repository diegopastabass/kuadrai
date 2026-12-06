import { Heading } from "@astryxdesign/core/Heading";
import { List, ListItem } from "@astryxdesign/core/List";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";

const PASOS = [
  {
    titulo: "Bloquea tu tarjeta o cuenta desde la app de tu banco",
    detalle: "La mayoría de los bancos permite bloquear la tarjeta en un paso desde su app o sitio oficial.",
  },
  {
    titulo: "O llama al número que aparece en el reverso de tu tarjeta",
    detalle: "Usa solo los canales oficiales de tu banco. No llames a números que te lleguen por mensaje o correo.",
  },
  {
    titulo: "Pide desconocer el cargo",
    detalle: "Tu banco te dirá cómo reclamar la compra que no reconoces y en qué plazo.",
  },
  {
    titulo: "Vuelve acá y confirma que ya hablaste con tu banco",
    detalle: "Así levantamos la retención y tus agentes vuelven a funcionar.",
  },
] as const;

/** Guía para bloquear la tarjeta con el banco. kuadrAI no bloquea nada en el banco ni pide claves. */
export function GuiaBloqueo({ destacada }: { destacada: boolean }) {
  return (
    <Stack gap={3}>
      <Heading level={2}>¿No reconoces una compra?</Heading>
      <Text>
        {destacada
          ? "Tienes una compra que no reconociste. Sigue estos pasos cuanto antes:"
          : "Si alguna vez ves una compra que no hiciste, sigue estos pasos:"}
      </Text>
      <List listStyle="decimal" density="compact">
        {PASOS.map((p) => (
          <ListItem key={p.titulo} label={p.titulo} description={<Text type="supporting">{p.detalle}</Text>} />
        ))}
      </List>
      <Text color="secondary">
        kuadrAI no puede bloquear tu tarjeta ni tu cuenta, y nunca te pedirá tu clave bancaria ni códigos de seguridad.
      </Text>
    </Stack>
  );
}
