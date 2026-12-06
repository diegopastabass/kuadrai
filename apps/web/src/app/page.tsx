import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";

export default function Home() {
  return (
    <Stack as="main" gap={4} padding={8} hAlign="center" vAlign="center" minHeight="100dvh">
      {/* Logo animado "match" (variante auto: claro/oscuro y sin movimiento con prefers-reduced-motion). */}
      <img src="/brand/anim/kuadrai-anim-2-match.svg" alt="kuadrAI" width={280} height={87} />
      <Heading level={1} justify="center">
        Tu plata, cuadrada al toque.
      </Heading>
      <Text color="secondary" justify="center">
        Cobros, boletas y conciliación para pymes y freelancers en Chile.
      </Text>
    </Stack>
  );
}
