import { Heading } from "@astryxdesign/core/Heading";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";

export default function Home() {
  return (
    <Stack as="main" gap={4} padding={8} hAlign="center" vAlign="center" minHeight="100dvh">
      <picture>
        <source srcSet="/brand/kuadrai-logo-concept1-horizontal-reversed.svg" media="(prefers-color-scheme: dark)" />
        <img src="/brand/kuadrai-logo-concept1-horizontal-full-color.svg" alt="kuadrAI" width={280} height={80} />
      </picture>
      <Heading level={1} justify="center">
        Tu plata, cuadrada al toque.
      </Heading>
      <Text color="secondary" justify="center">
        Cobros, boletas y conciliación para pymes y freelancers en Chile.
      </Text>
    </Stack>
  );
}
